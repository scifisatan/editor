/**
 * MediaLibraryService — owns the media file registry and all media
 * orchestration (import, enrichment, restoration, cleanup).
 *
 * Extracted from the Zustand store. Files are NOT part of the persisted
 * project JSON; this service maps assetId → File and mediates all access.
 */
import type { MediaAsset, MediaAssetMetadata } from "../model/types";
import { secondsToUs, usToSeconds } from "../model/defaults";
import { MediaEngine, isImageFile } from "../../media/MediaEngine";
import { MediaError } from "../../media/errors";
import { mediaRepository } from "../persistence/ProjectRepository";

export interface EnrichmentResult {
  filmstrip?: string[];
  waveform: Float32Array;
}

export class MediaLibraryService {
  private files = new Map<string, File>();

  getFile(assetId: string): File | undefined {
    return this.files.get(assetId);
  }

  hasFile(assetId: string): boolean {
    return this.files.has(assetId);
  }

  /** Every asset id with a registered file. Used to sweep for media no
   *  reachable history state references any more. → INV-RES-004 */
  registeredAssetIds(): string[] {
    return [...this.files.keys()];
  }

  /** Probes + registers a file. Throws MediaError for unsupported input. */
  async importFile(file: File): Promise<MediaAsset> {
    const isVideo =
      file.type.startsWith("video/") || /\.(mp4|webm|mov|m4v)$/i.test(file.name);
    const isAudio =
      file.type.startsWith("audio/") || /\.(mp3|wav|m4a|aac|ogg)$/i.test(file.name);
    const isImage = isImageFile(file);
    if (!isVideo && !isAudio && !isImage)
      throw new MediaError("UNSUPPORTED_CONTAINER");

    const { metadata } = await this.probe(file);
    const asset: MediaAsset = {
      id: `asset-${Math.random().toString(36).slice(2, 12)}`,
      name: file.name,
      type: isImage ? "image" : isVideo ? "video" : "audio",
      mimeType: file.type || "application/octet-stream",
      sizeBytes: file.size,
      metadata,
    };
    this.files.set(asset.id, file);
    await MediaEngine.createSession(asset.id, file);
    return asset;
  }

  async probe(file: File): Promise<{ metadata: MediaAssetMetadata }> {
    return MediaEngine.probe(file);
  }

  /** Generates filmstrip + waveform for the timeline UI. */
  async enrich(asset: MediaAsset): Promise<EnrichmentResult> {
    if (asset.type === "image") {
      return {
        // One still thumbnail rides the filmstrip slot; waveform stays silent.
        filmstrip: [MediaEngine.generateImageThumbnail(asset.id) ?? ""].filter(Boolean),
        waveform: new Float32Array(0),
      };
    }
    const result: EnrichmentResult = {
      waveform: await MediaEngine.computeWaveform(asset.id, 600),
    };
    if (asset.type === "video") {
      result.filmstrip = await MediaEngine.generateFilmstrip(asset.id, 8);
    }
    return result;
  }

  /** Decodes an asset's audio into a Web Audio AudioBuffer (preview playback). */
  async decodeAudio(assetId: string, ctx: BaseAudioContext): Promise<AudioBuffer> {
    const file = this.files.get(assetId);
    if (!file) throw new MediaError("DECODE_FAILED", `no file for ${assetId}`);
    return await ctx.decodeAudioData(await file.arrayBuffer());
  }

  remove(assetId: string): void {
    this.files.delete(assetId);
    MediaEngine.destroySession(assetId);
  }

  /** Persists an asset's file so sessions survive page reloads. */
  async persist(asset: MediaAsset): Promise<void> {
    const file = this.files.get(asset.id);
    if (!file) return;
    await mediaRepository.putMedia({ asset, file }).catch(() => {});
  }

  /**
   * Restores media from IndexedDB after a page reload: re-registers files,
   * recreates decode sessions, regenerates filmstrips/waveforms.
   */
  async restoreAssets(savedAssets: MediaAsset[]): Promise<{
    assets: MediaAsset[];
    filmstrips: Record<string, string[]>;
    waveforms: Record<string, Float32Array>;
  }> {
    const assets: MediaAsset[] = [];
    const filmstrips: Record<string, string[]> = {};
    const waveforms: Record<string, Float32Array> = {};

    for (const asset of savedAssets) {
      const stored = await mediaRepository.getMedia(asset.id).catch(() => null);
      if (!stored) continue;
      const file = new File([stored.file], asset.name, { type: asset.mimeType });
      this.files.set(asset.id, file);
      try {
        await MediaEngine.createSession(asset.id, file);
      } catch {
        continue; // skip undecodable restored assets
      }
      assets.push(stored.asset);
      if (asset.type === "video") {
        filmstrips[asset.id] = await MediaEngine.generateFilmstrip(asset.id, 8);
      } else if (asset.type === "image") {
        filmstrips[asset.id] = [MediaEngine.generateImageThumbnail(asset.id) ?? ""].filter(Boolean);
      }
      if (asset.type !== "image") {
        waveforms[asset.id] = await MediaEngine.computeWaveform(asset.id, 600);
      }
    }
    return { assets, filmstrips, waveforms };
  }

  /**
   * Extracts a timeline range of an asset's audio as a WAV blob — used to
   * send real audio to transcription providers.
   */
  async extractWavBlob(
    assetId: string,
    sourceStartUs: number,
    durationUs: number,
  ): Promise<{ blob: Blob; fileName: string } | null> {
    
    const s = MediaEngine.getSession(assetId);
    if (!s.audioBufferSink) return null;

    const startSec = sourceStartUs / 1e6;
    const endSec = startSec + durationUs / 1e6;
    const chunks: AudioBuffer[] = [];
    let sampleRate = 48_000;
    let channels = 1;
    for await (const wrapped of s.audioBufferSink.buffers(startSec, endSec)) {
      sampleRate = wrapped.buffer.sampleRate;
      channels = wrapped.buffer.numberOfChannels;
      chunks.push(wrapped.buffer);
    }
    if (chunks.length === 0) return null;

    const totalFrames = chunks.reduce((n, b) => n + b.length, 0);
    const pcm = new Float32Array(totalFrames * channels);
    let offset = 0;
    for (const buf of chunks) {
      for (let c = 0; c < channels; c++) {
        const src = buf.getChannelData(Math.min(c, buf.numberOfChannels - 1));
        for (let i = 0; i < buf.length; i++) {
          pcm[(offset + i) * channels + c] = src[i];
        }
      }
      offset += buf.length;
    }
    return { blob: encodeWav(pcm, sampleRate, channels), fileName: "timeline-audio.wav" };
  }
}

/** 16-bit PCM WAV encoder. */
export function encodeWav(
  samples: Float32Array,
  sampleRate: number,
  channels: number,
): Blob {
  const bytesPerSample = 2;
  const dataSize = samples.length * bytesPerSample;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);
  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
  };
  writeStr(0, "RIFF");
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, "WAVE");
  writeStr(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, channels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * channels * bytesPerSample, true);
  view.setUint16(32, channels * bytesPerSample, true);
  view.setUint16(34, 16, true);
  writeStr(36, "data");
  view.setUint32(40, dataSize, true);
  let ptr = 44;
  for (let i = 0; i < samples.length; i++, ptr += 2) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(ptr, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return new Blob([buffer], { type: "audio/wav" });
}

// Re-exported for boundary conversions used by callers of this service.
export { secondsToUs, usToSeconds };

/** Singleton used by the store. */
export const mediaLibrary = new MediaLibraryService();
