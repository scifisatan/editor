  /**
 * MediaEngine — main-thread media service.
 *
 * Owns per-asset demux sessions (mediabunny Inputs over WebCodecs), provides:
 *  - probing/importing media files
 *  - filmstrip thumbnails
 *  - waveform extraction
 *  - on-demand frame decoding with a sequential reader + LRU bitmap cache
 *
 * UI components never touch files or decoders directly; they ask this engine.
 */
import type {
  AudioBufferSink,
  Input,
  InputAudioTrack,
  InputVideoTrack,
  VideoSampleSink,
} from "mediabunny";

let mediabunnyPromise: Promise<typeof import("mediabunny")> | null = null;
const loadMediabunny = () => (mediabunnyPromise ??= import("mediabunny"));
import type { MediaAsset, MediaAssetMetadata } from "../editor/model/types";
import { secondsToUs, usToSeconds, uid, DEFAULT_IMAGE_DURATION_US } from "../editor/model/defaults";
import { MediaError } from "./errors";
import { LruCache } from "./FrameCache";
import {
  SequentialFrameReader,
  computeResizeDimensions,
  videoSampleToBitmap,
} from "./SequentialFrameReader";
import { DecodeWorkerPool, type DecodePoolStats } from "./DecodeWorkerPool";

interface AssetSession {
  input: Input;
  videoTrack: InputVideoTrack | null;
  audioTrack: InputAudioTrack | null;
  videoSink: VideoSampleSink | null;
  audioBufferSink: AudioBufferSink | null;
  /** Frame duration in µs, resolved lazily or from worker open. */
  frameStepUs: number | null;
}

/**
 * 192 MiB decoded RGBA bitmap budget across all cached preview frames.
 * Bounding by pixel bytes instead of raw entry count prevents 4K footage from
 * exhausting GPU/RAM while allowing 200+ preview-sized frames across multiple
 * layers to stay hot in memory.
 */
const FRAME_CACHE_MAX_BYTES = 192 * 1024 * 1024;
/** Default ceiling for still-image overlays in preview (export reads raw File). */
const PREVIEW_IMAGE_MAX_DIM = 1920;
const DEFAULT_FRAME_STEP_US = 33_333;

function estimateBitmapBytes(bmp: ImageBitmap): number {
  return Math.max(1, (bmp.width || 1) * (bmp.height || 1) * 4);
}

export interface MediaEnginePerfStats {
  cacheHits: number;
  cacheMisses: number;
  cacheEntries: number;
  cacheBytes: number;
  pool: DecodePoolStats;
}

export interface RequestFrameOptions {
  /** Upper bound on decoded bitmap's longest edge (px) for preview speed. */
  maxDimension?: number;
}

/** Decodes frames sequentially from one asset's video track. */

class MediaEngineImpl {
  private sessions = new Map<string, AssetSession>();
  private frameCache = new LruCache<ImageBitmap>(
    FRAME_CACHE_MAX_BYTES,
    (bmp) => bmp.close(),
    estimateBitmapBytes,
  );
  private readers = new Map<string, SequentialFrameReader>();
  private workerPool = new DecodeWorkerPool();
  /** Coalesces concurrent requests for the exact same quantized frame key. */
  private inFlight = new Map<string, Promise<ImageBitmap | null>>();
  /** Decoded still images (one bitmap per image asset; time-independent). */
  private images = new Map<string, ImageBitmap>();
  private cacheHits = 0;
  private cacheMisses = 0;

  // -------------------------------------------------------------------------
  // Session management
  // -------------------------------------------------------------------------

  async createSession(
    assetId: string,
    file: File,
    options?: { enableWorker?: boolean; previewMaxDimension?: number },
  ): Promise<void> {
    if (this.sessions.has(assetId) || this.images.has(assetId)) return;
    if (isImageFile(file)) {
      // Still images skip the demuxer entirely: decode once (bounded for
      // preview so 12MP photos don't stall every composite pass), keep forever.
      const raw = await createImageBitmap(file);
      const resize = computeResizeDimensions(
        raw.width,
        raw.height,
        PREVIEW_IMAGE_MAX_DIM,
      );
      if (resize) {
        try {
          const scaled = await createImageBitmap(raw, {
            resizeWidth: resize.resizeWidth,
            resizeHeight: resize.resizeHeight,
            resizeQuality: "high",
          });
          raw.close();
          this.images.set(assetId, scaled);
        } catch {
          this.images.set(assetId, raw);
        }
      } else {
        this.images.set(assetId, raw);
      }
      return;
    }
    const { ALL_FORMATS, AudioBufferSink, BlobSource, Input, VideoSampleSink } = await loadMediabunny();
    const input = new Input({ formats: ALL_FORMATS, source: new BlobSource(file) });
    if (!(await input.canRead())) {
      throw new MediaError("UNSUPPORTED_CONTAINER");
    }
    let videoTrack: InputVideoTrack | null = null;
    try {
      videoTrack = await input.getPrimaryVideoTrack();
    } catch {
      videoTrack = null;
    }
    if (videoTrack && !(await videoTrack.canDecode())) {
      throw new MediaError("UNSUPPORTED_VIDEO_CODEC", `codec=${await videoTrack.getCodec()}`);
    }
    let audioTrack: InputAudioTrack | null = null;
    try {
      audioTrack = await input.getPrimaryAudioTrack();
    } catch {
      audioTrack = null;
    }

    const session: AssetSession = {
      input,
      videoTrack,
      audioTrack,
      videoSink: videoTrack ? new VideoSampleSink(videoTrack) : null,
      audioBufferSink: audioTrack ? new AudioBufferSink(audioTrack) : null,
      frameStepUs: null,
    };
    this.sessions.set(assetId, session);

    // Boot off-main-thread decode worker asynchronously for real video sessions
    // (skip for ephemeral probe sessions).
    if (videoTrack && options?.enableWorker !== false && this.workerPool.isAvailable) {
      void this.workerPool
        .openAsset(assetId, file, options?.previewMaxDimension)
        .then((res) => {
          if (res && session.frameStepUs === null) {
            session.frameStepUs = res.frameStepUs;
          }
        });
    }
  }

  destroySession(assetId: string): void {
    const image = this.images.get(assetId);
    if (image) {
      image.close();
      this.images.delete(assetId);
      return;
    }
    const session = this.sessions.get(assetId);
    if (!session) return;
    this.workerPool.closeAsset(assetId);
    this.readers.get(assetId)?.close();
    this.readers.delete(assetId);
    this.sessions.delete(assetId);
    // Evict ONLY this asset's cached frames so probing or removing one asset
    // never wipes warm frames belonging to every other layer.
    const prefix = `${assetId}:`;
    this.frameCache.deleteByPrefix(prefix);
    for (const key of [...this.inFlight.keys()]) {
      if (key.startsWith(prefix)) this.inFlight.delete(key);
    }
  }

  getSession(assetId: string): AssetSession {
    const s = this.sessions.get(assetId);
    if (!s) throw new MediaError("DEMUX_FAILED", `no session for ${assetId}`);
    return s;
  }

  hasSession(assetId: string): boolean {
    return this.sessions.has(assetId) || this.images.has(assetId);
  }

  isImageAsset(assetId: string): boolean {
    return this.images.has(assetId);
  }

  /** Oriented display dimensions and container rotation for an opened video session. */
  async getVideoDisplayDimensions(
    assetId: string,
  ): Promise<{ width: number; height: number; rotation: number } | null> {
    const s = this.sessions.get(assetId);
    if (!s?.videoTrack) return null;
    const width = (await s.videoTrack.getDisplayWidth()) || s.videoTrack.codedWidth || 0;
    const height = (await s.videoTrack.getDisplayHeight()) || s.videoTrack.codedHeight || 0;
    if (width <= 0 || height <= 0) return null;
    const rotation = await s.videoTrack.getRotation();
    return { width, height, rotation };
  }

  /** Known frame duration (µs) for an asset, or a 30fps default before stats resolve. */
  getFrameStepUs(assetId: string): number {
    const s = this.sessions.get(assetId);
    return s?.frameStepUs ?? DEFAULT_FRAME_STEP_US;
  }

  /** Synchronous cache lookup — returns a bitmap only if already decoded & cached. */
  getCachedFrame(assetId: string, sourceTimeUs: number): ImageBitmap | null {
    const image = this.images.get(assetId);
    if (image) return image;
    const s = this.sessions.get(assetId);
    if (!s || !s.videoSink) return null;
    const key = this.cacheKeyFor(assetId, sourceTimeUs, s.frameStepUs ?? DEFAULT_FRAME_STEP_US);
    return this.frameCache.get(key) ?? null;
  }

  getPerfStats(): MediaEnginePerfStats {
    return {
      cacheHits: this.cacheHits,
      cacheMisses: this.cacheMisses,
      cacheEntries: this.frameCache.size,
      cacheBytes: this.frameCache.weight,
      pool: this.workerPool.getStats(),
    };
  }

  resetPerfStats(): void {
    this.cacheHits = 0;
    this.cacheMisses = 0;
  }

  // -------------------------------------------------------------------------
  // Probe / import
  // -------------------------------------------------------------------------

  async probe(file: File): Promise<{ metadata: MediaAssetMetadata }> {
    if (isImageFile(file)) {
      const bitmap = await createImageBitmap(file);
      try {
        return {
          metadata: {
            durationUs: DEFAULT_IMAGE_DURATION_US,
            width: bitmap.width,
            height: bitmap.height,
            hasAudio: false,
          },
        };
      } finally {
        bitmap.close();
      }
    }
    const tmpId = uid("probe-");
    await this.createSession(tmpId, file, { enableWorker: false });
    try {
      const s = this.getSession(tmpId);
      const durationSec = await s.input.computeDuration();
      const meta: MediaAssetMetadata = {
        durationUs: secondsToUs(durationSec),
        hasAudio: !!s.audioTrack,
      };
      if (s.videoTrack) {
        // Record oriented display dimensions (after rotation + pixel aspect
        // ratio), not raw coded sensor dimensions, so TransformGizmo bounds
        // and UI badges match decoded upright frames (INV-DECODE-004).
        meta.width = (await s.videoTrack.getDisplayWidth()) || s.videoTrack.codedWidth || undefined;
        meta.height = (await s.videoTrack.getDisplayHeight()) || s.videoTrack.codedHeight || undefined;
        meta.codec = (await s.videoTrack.getCodec()) ?? undefined;
        try {
          const stats = await s.videoTrack.computePacketStats(60);
          meta.fps = Math.round(stats.averagePacketRate * 100) / 100 || undefined;
        } catch {
          meta.fps = undefined;
        }
        meta.rotation = await s.videoTrack.getRotation();
      }
      if (s.audioTrack) {
        meta.audioCodec = (await s.audioTrack.getCodec()) ?? undefined;
        if (!meta.durationUs || meta.durationUs <= 0) {
          meta.durationUs = secondsToUs(await s.audioTrack.computeDuration());
        }
      }
      return { metadata: meta };
    } finally {
      this.destroySession(tmpId);
    }
  }

  async importFile(file: File): Promise<MediaAsset> {
    const isVideo = file.type.startsWith("video") || /\.(mp4|webm|mov|m4v)$/i.test(file.name);
    const isAudio = file.type.startsWith("audio") || /\.(mp3|wav|m4a|aac|ogg)$/i.test(file.name);
    const isImage = isImageFile(file);
    if (!isVideo && !isAudio && !isImage) throw new MediaError("UNSUPPORTED_CONTAINER");

    const { metadata } = await this.probe(file);
    const asset: MediaAsset = {
      id: uid("asset-"),
      name: file.name,
      type: isVideo ? "video" : isAudio ? "audio" : "image",
      mimeType: file.type || "application/octet-stream",
      sizeBytes: file.size,
      metadata,
    };
    await this.createSession(asset.id, file);
    return asset;
  }

  // -------------------------------------------------------------------------
  // Thumbnails
  // -------------------------------------------------------------------------

  /** Single data-URL thumbnail for a still-image asset. */
  generateImageThumbnail(assetId: string, maxWidth = 256): string | null {
    const bitmap = this.images.get(assetId);
    if (!bitmap) return null;
    const scale = Math.min(1, maxWidth / bitmap.width);
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const ctx = canvas.getContext("2d")!;
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/jpeg", 0.8);
  }

  async generateFilmstrip(assetId: string, count = 8, maxWidth = 128): Promise<string[]> {
    const s = this.getSession(assetId);
    if (!s.videoSink) return [];
    const durationSec = usToSeconds((await s.input.computeDuration()) || 1);
    const thumbs: string[] = [];
    for (let i = 0; i < count; i++) {
      const t = ((i + 0.5) / count) * durationSec;
      try {
        const sample = await s.videoSink.getSample(t);
        if (!sample) continue;
        thumbs.push(videoSampleToDataUrl(sample, maxWidth));
        sample.close();
      } catch {
        // skip missing frames
      }
    }
    return thumbs;
  }

  // -------------------------------------------------------------------------
  // Waveform
  // -------------------------------------------------------------------------

  async computeWaveform(
    assetId: string,
    bins = 800,
    onProgress?: (p: number) => void,
  ): Promise<Float32Array> {
    if (this.images.has(assetId)) return new Float32Array(bins); // stills are silent
    const s = this.getSession(assetId);
    const peaks = new Float32Array(bins);
    if (!s.audioBufferSink) return peaks;

    const durationSec = usToSeconds((await s.input.computeDuration()) || 1);
    if (durationSec <= 0) return peaks;
    let maxPeak = 0.0001;
    let count = 0;
    for await (const wrapped of s.audioBufferSink.buffers()) {
      const buffer = wrapped.buffer;
      const startBin = Math.floor((wrapped.timestamp / durationSec) * bins);
      const endBin = Math.ceil(((wrapped.timestamp + wrapped.duration) / durationSec) * bins);
      const channel = buffer.getChannelData(0);
      let peak = 0;
      const step = Math.max(1, Math.floor(channel.length / 64));
      for (let i = 0; i < channel.length; i += step) {
        const v = Math.abs(channel[i]);
        if (v > peak) peak = v;
      }
      for (let b = startBin; b < endBin && b < bins; b++) {
        peaks[b] = Math.max(peaks[b], peak);
      }
      if (peak > maxPeak) maxPeak = peak;
      if (++count % 50 === 0) {
        onProgress?.(Math.min(1, startBin / bins));
        await new Promise((r) => setTimeout(r));
      }
    }
    for (let i = 0; i < bins; i++) peaks[i] /= maxPeak;
    return peaks;
  }

  // -------------------------------------------------------------------------
  // Frame access (preview playback + scrubbing)
  // -------------------------------------------------------------------------

  private cacheKeyFor(assetId: string, sourceTimeUs: number, frameStepUs: number): string {
    const bucket = Math.max(1, frameStepUs);
    const quantizedUs = Math.round(sourceTimeUs / bucket) * bucket;
    return `${assetId}:${quantizedUs}`;
  }

  private async ensureFrameStepUs(s: AssetSession): Promise<number> {
    if (s.frameStepUs !== null) return s.frameStepUs;
    try {
      const stats = await s.videoTrack!.computePacketStats(30);
      s.frameStepUs =
        stats.averagePacketRate > 0
          ? Math.round(1e6 / stats.averagePacketRate)
          : DEFAULT_FRAME_STEP_US;
    } catch {
      s.frameStepUs = DEFAULT_FRAME_STEP_US;
    }
    return s.frameStepUs;
  }

  private decodeAndCache(
    assetId: string,
    s: AssetSession,
    sourceTimeUs: number,
    cacheKey: string,
    bucket: number,
    priority: "render" | "prefetch",
    maxDimension?: number,
  ): Promise<ImageBitmap | null> {
    const run = (async (): Promise<ImageBitmap | null> => {
      let bitmap: ImageBitmap | null = null;

      if (this.workerPool.hasAsset(assetId)) {
        bitmap = await this.workerPool.readFrame(assetId, sourceTimeUs, {
          maxDimension,
          priority,
        });
      }

      // Fallback to main-thread SequentialFrameReader if workers are disabled
      // or if the worker failed to open/decode this asset.
      if (!bitmap && priority === "render" && !this.workerPool.hasAsset(assetId)) {
        if (!this.sessions.has(assetId) || !s.videoSink) return null;
        let reader = this.readers.get(assetId);
        if (!reader) {
          reader = new SequentialFrameReader(s.videoSink, { maxDimension });
          this.readers.set(assetId, reader);
        } else if (maxDimension !== undefined) {
          reader.setMaxDimension(maxDimension);
        }

        // Never overwrite a cached key (INV-RES-003). Quantize evicted
        // timestamps with the exact same bucket as lookups so buffered frames
        // actually produce cache hits instead of unreachable zombie entries.
        bitmap = await reader.readAt(
          sourceTimeUs,
          (tsUs, bmp) => {
            const key = this.cacheKeyFor(assetId, tsUs, bucket);
            if (!this.sessions.has(assetId) || this.frameCache.has(key)) {
              bmp.close();
            } else {
              this.frameCache.set(key, bmp);
            }
          },
          (t) => this.decodeExactFrame(assetId, t, maxDimension),
        );
      }

      if (!bitmap) return null;
      if (!this.sessions.has(assetId)) {
        bitmap.close();
        return null;
      }
      const raced = this.frameCache.get(cacheKey);
      if (raced) {
        bitmap.close();
        return raced;
      }
      this.frameCache.set(cacheKey, bitmap);
      return bitmap;
    })();

    this.inFlight.set(cacheKey, run);
    void run.finally(() => {
      if (this.inFlight.get(cacheKey) === run) {
        this.inFlight.delete(cacheKey);
      }
    });
    return run;
  }

  async requestFrame(
    assetId: string,
    sourceTimeUs: number,
    options?: RequestFrameOptions,
  ): Promise<ImageBitmap | null> {
    // Still images are time-independent: always hand back the SAME cached
    // bitmap. Preview hosts never close resolved frames (the cache owns its
    // bitmaps), so sharing is safe — and cloning per frame would leak.
    const image = this.images.get(assetId);
    if (image) {
      this.cacheHits++;
      return image;
    }
    const s = this.getSession(assetId);
    if (!s.videoSink) return null;

    // M1: quantize the requested time to the asset's frame grid. Playhead
    // times from rAF accumulation are effectively unique floats — without
    // quantization, cache lookups almost never hit and the LRU fills with
    // entries nothing will ever read again.
    const bucket = await this.ensureFrameStepUs(s);
    const cacheKey = this.cacheKeyFor(assetId, sourceTimeUs, bucket);
    const cached = this.frameCache.get(cacheKey);
    if (cached) {
      this.cacheHits++;
      return cached;
    }

    const pending = this.inFlight.get(cacheKey);
    if (pending) {
      this.cacheHits++;
      return pending;
    }

    this.cacheMisses++;
    return this.decodeAndCache(
      assetId,
      s,
      sourceTimeUs,
      cacheKey,
      bucket,
      "render",
      options?.maxDimension,
    );
  }

  /**
   * Speculatively warms a future video frame on a background decode worker so
   * upcoming playback frames (and newly entering overlay clips) become
   * synchronous cache hits when the playhead reaches them.
   */
  prefetchFrame(
    assetId: string,
    sourceTimeUs: number,
    options?: RequestFrameOptions,
  ): void {
    if (this.images.has(assetId) || !this.workerPool.hasAsset(assetId)) return;
    const s = this.sessions.get(assetId);
    if (!s || !s.videoSink) return;
    const bucket = s.frameStepUs ?? DEFAULT_FRAME_STEP_US;
    const cacheKey = this.cacheKeyFor(assetId, sourceTimeUs, bucket);
    if (this.frameCache.has(cacheKey) || this.inFlight.has(cacheKey)) return;
    void this.decodeAndCache(
      assetId,
      s,
      sourceTimeUs,
      cacheKey,
      bucket,
      "prefetch",
      options?.maxDimension,
    );
  }

  /** Cancels queued speculative prefetches (call on pause or scrub seek). */
  cancelPrefetch(assetId?: string): void {
    this.workerPool.cancelPrefetch(assetId);
  }

  /** Decode a single frame via keyframe seek. */
  async decodeExactFrame(
    assetId: string,
    sourceTimeUs: number,
    maxDimension?: number,
  ): Promise<ImageBitmap | null> {
    const s = this.getSession(assetId);
    if (!s.videoSink) return null;
    const sample = await s.videoSink.getSample(usToSeconds(sourceTimeUs));
    if (!sample) return null;
    try {
      return await videoSampleToBitmap(sample, maxDimension, "medium");
    } catch {
      return null;
    } finally {
      sample.close();
    }
  }
}

function videoSampleToDataUrl(
  sample: import("mediabunny").VideoSample,
  maxWidth: number,
): string {
  const scale = Math.min(1, maxWidth / (sample.displayWidth || maxWidth));
  const w = Math.max(1, Math.round((sample.displayWidth || 160) * scale));
  const h = Math.max(1, Math.round((sample.displayHeight || 90) * scale));
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#000";
  ctx.fillRect(0, 0, w, h);
  sample.draw(ctx, 0, 0, w, h);
  return canvas.toDataURL("image/jpeg", 0.6);
}

/** Singleton accessor */
export const MediaEngine = new MediaEngineImpl();

const IMAGE_EXT_RE = /\.(jpe?g|png|webp|gif|avif|bmp)$/i;

export function isImageFile(file: File): boolean {
  return file.type.startsWith("image/") || IMAGE_EXT_RE.test(file.name);
}
