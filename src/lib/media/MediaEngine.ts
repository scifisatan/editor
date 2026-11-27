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
import {
  ALL_FORMATS,
  AudioBufferSink,
  BlobSource,
  Input,
  VideoSampleSink,
} from "mediabunny";
import type { InputAudioTrack, InputVideoTrack } from "mediabunny";
import type { MediaAsset, MediaAssetMetadata } from "../editor/model/types";
import { secondsToUs, usToSeconds, uid, DEFAULT_IMAGE_DURATION_US } from "../editor/model/defaults";
import { MediaError } from "./errors";
import { LruCache } from "./FrameCache";
import { SequentialFrameReader } from "./SequentialFrameReader";

interface AssetSession {
  input: Input;
  videoTrack: InputVideoTrack | null;
  audioTrack: InputAudioTrack | null;
  videoSink: VideoSampleSink | null;
  audioBufferSink: AudioBufferSink | null;
  /** Frame duration in µs, resolved lazily from packet stats (M1). */
  frameStepUs: number | null;
}

const FRAME_CACHE_CAPACITY = 120;

/** Decodes frames sequentially from one asset's video track. */

class MediaEngineImpl {
  private sessions = new Map<string, AssetSession>();
  private frameCache = new LruCache<ImageBitmap>(FRAME_CACHE_CAPACITY, (bmp) => bmp.close());
  private readers = new Map<string, SequentialFrameReader>();
  /** Decoded still images (one bitmap per image asset; time-independent). */
  private images = new Map<string, ImageBitmap>();

  // -------------------------------------------------------------------------
  // Session management
  // -------------------------------------------------------------------------

  async createSession(assetId: string, file: File): Promise<void> {
    if (this.sessions.has(assetId) || this.images.has(assetId)) return;
    if (isImageFile(file)) {
      // Still images skip the demuxer entirely: decode once, keep forever.
      this.images.set(assetId, await createImageBitmap(file));
      return;
    }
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

    this.sessions.set(assetId, {
      input,
      videoTrack,
      audioTrack,
      videoSink: videoTrack ? new VideoSampleSink(videoTrack) : null,
      audioBufferSink: audioTrack ? new AudioBufferSink(audioTrack) : null,
      frameStepUs: null,
    });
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
    this.readers.get(assetId)?.close();
    this.readers.delete(assetId);
    this.sessions.delete(assetId);
    this.frameCache.clear();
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
    await this.createSession(tmpId, file);
    try {
      const s = this.getSession(tmpId);
      const durationSec = await s.input.computeDuration();
      const meta: MediaAssetMetadata = {
        durationUs: secondsToUs(durationSec),
        hasAudio: !!s.audioTrack,
      };
      if (s.videoTrack) {
        meta.width = s.videoTrack.codedWidth || undefined;
        meta.height = s.videoTrack.codedHeight || undefined;
        meta.codec = (await s.videoTrack.getCodec()) ?? undefined;
        try {
          const stats = await s.videoTrack.computePacketStats(60);
          meta.fps = Math.round(stats.averagePacketRate * 100) / 100 || undefined;
        } catch {
          meta.fps = undefined;
        }
        meta.rotation = s.videoTrack.rotation;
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

  async requestFrame(assetId: string, sourceTimeUs: number): Promise<ImageBitmap | null> {
    // Still images are time-independent: always hand back the SAME cached
    // bitmap. Preview hosts never close resolved frames (the cache owns its
    // bitmaps), so sharing is safe — and cloning per frame would leak.
    const image = this.images.get(assetId);
    if (image) return image;
    const s = this.getSession(assetId);
    if (!s.videoSink) return null;

    // M1: quantize the requested time to the asset's frame grid. Playhead
    // times from rAF accumulation are effectively unique floats — without
    // quantization, cache lookups almost never hit and the LRU fills with
    // entries nothing will ever read again.
    if (s.frameStepUs === null) {
      try {
        const stats = await s.videoTrack!.computePacketStats(30);
        s.frameStepUs = stats.averagePacketRate > 0
          ? Math.round(1e6 / stats.averagePacketRate)
          : 33_333;
      } catch {
        s.frameStepUs = 33_333;
      }
    }
    const bucket = Math.max(1, s.frameStepUs);
    const quantizedUs = Math.round(sourceTimeUs / bucket) * bucket;
    const cacheKey = `${assetId}:${quantizedUs}`;
    const cached = this.frameCache.get(cacheKey);
    if (cached) return cached;

    let reader = this.readers.get(assetId);
    if (!reader) {
      reader = new SequentialFrameReader(s.videoSink);
      this.readers.set(assetId, reader);
    }

    // Never overwrite a cached key. The clone served for a time and the
    // buffered frame later evicted for it routinely share a key, and two
    // clips on one asset race for the same one. Replacing would orphan a
    // bitmap the cache can no longer close (INV-RES-003), and closing the old
    // entry instead could pull a frame out from under a render mid-paint.
    // Whichever bitmap arrives second is unshared, so close that one.
    const bitmap = await reader.readAt(
      sourceTimeUs,
      (tsUs, bmp) => {
        const key = `${assetId}:${tsUs}`;
        if (this.frameCache.has(key)) bmp.close();
        else this.frameCache.set(key, bmp);
      },
      (t) => this.decodeExactFrame(assetId, t),
    );
    if (!bitmap) return null;
    const raced = this.frameCache.get(cacheKey);
    if (raced) {
      bitmap.close();
      return raced;
    }
    this.frameCache.set(cacheKey, bitmap);
    return bitmap;
  }

  /** Decode a single frame via keyframe seek. */
  async decodeExactFrame(assetId: string, sourceTimeUs: number): Promise<ImageBitmap | null> {
    const s = this.getSession(assetId);
    if (!s.videoSink) return null;
    const sample = await s.videoSink.getSample(usToSeconds(sourceTimeUs));
    if (!sample) return null;
    try {
      return await videoSampleToBitmap(sample);
    } catch {
      return null;
    } finally {
      sample.close();
    }
  }
}

async function videoSampleToBitmap(
  sample: import("mediabunny").VideoSample,
): Promise<ImageBitmap> {
  const source = sample.toCanvasImageSource();
  try {
    return await createImageBitmap(source as ImageBitmapSource);
  } finally {
    if (typeof VideoFrame !== "undefined" && source instanceof VideoFrame) {
      source.close();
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
