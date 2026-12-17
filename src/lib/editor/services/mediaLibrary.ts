import type { MediaAsset, MediaAssetMetadata } from "../model/types";
import { secondsToUs, usToSeconds } from "../model/defaults";
import { MediaEngine, isImageFile } from "../../media/MediaEngine";
import { MediaError } from "../../media/errors";
import { mediaRepository } from "../persistence/ProjectRepository";

export interface EnrichmentResult { filmstrip?: string[]; waveform: Float32Array }

export class MediaLibraryService {
  private files = new Map<string, File>();
  getFile = (id: string) => this.files.get(id);
  hasFile = (id: string) => this.files.has(id);
  registeredAssetIds = () => [...this.files.keys()];
  probe = (file: File): Promise<{ metadata: MediaAssetMetadata }> => MediaEngine.probe(file);

  async importFile(file: File): Promise<MediaAsset> {
    const isVideo = file.type.startsWith("video/") || /\.(mp4|webm|mov|m4v)$/i.test(file.name);
    const isAudio = file.type.startsWith("audio/") || /\.(mp3|wav|m4a|aac|ogg)$/i.test(file.name);
    const isImage = isImageFile(file);
    if (!isVideo && !isAudio && !isImage) throw new MediaError("UNSUPPORTED_CONTAINER");
    const { metadata } = await this.probe(file);
    const asset: MediaAsset = {
      id: `asset-${Math.random().toString(36).slice(2, 12)}`, name: file.name,
      type: isImage ? "image" : isVideo ? "video" : "audio",
      mimeType: file.type || "application/octet-stream", sizeBytes: file.size, metadata,
    };
    this.files.set(asset.id, file);
    await MediaEngine.createSession(asset.id, file);
    return asset;
  }

  async enrich(asset: MediaAsset): Promise<EnrichmentResult> {
    if (asset.type === "image") return { filmstrip: [MediaEngine.generateImageThumbnail(asset.id) ?? ""].filter(Boolean), waveform: new Float32Array(0) };
    return {
      waveform: await MediaEngine.computeWaveform(asset.id, 600),
      ...(asset.type === "video" ? { filmstrip: await MediaEngine.generateFilmstrip(asset.id, 8) } : {}),
    };
  }

  async decodeAudio(assetId: string, ctx: BaseAudioContext): Promise<AudioBuffer> {
    const file = this.files.get(assetId);
    if (!file) throw new MediaError("DECODE_FAILED", `no file for ${assetId}`);
    return ctx.decodeAudioData(await file.arrayBuffer());
  }

  remove(assetId: string): void { this.files.delete(assetId); MediaEngine.destroySession(assetId); }
  async persist(asset: MediaAsset): Promise<void> { const file = this.files.get(asset.id); if (file) await mediaRepository.putMedia({ asset, file }).catch(() => {}); }

  async restoreAssets(savedAssets: MediaAsset[]): Promise<{ assets: MediaAsset[]; filmstrips: Record<string, string[]>; waveforms: Record<string, Float32Array> }> {
    const assets: MediaAsset[] = [];
    const filmstrips: Record<string, string[]> = {};
    const waveforms: Record<string, Float32Array> = {};
    for (const asset of savedAssets) {
      const stored = await mediaRepository.getMedia(asset.id).catch(() => null);
      if (!stored) continue;
      const file = new File([stored.file], asset.name, { type: asset.mimeType });
      this.files.set(asset.id, file);
      try { await MediaEngine.createSession(asset.id, file); } catch { continue; }
      assets.push(stored.asset);
      const { filmstrip, waveform } = await this.enrich(asset);
      if (filmstrip) filmstrips[asset.id] = filmstrip;
      if (asset.type !== "image") waveforms[asset.id] = waveform;
    }
    return { assets, filmstrips, waveforms };
  }

  async extractWavBlob(assetId: string, sourceStartUs: number, durationUs: number): Promise<{ blob: Blob; fileName: string } | null> {
    const s = MediaEngine.getSession(assetId);
    if (!s.audioBufferSink) return null;
    const chunks: AudioBuffer[] = [];
    let sampleRate = 48_000, channels = 1;
    for await (const w of s.audioBufferSink.buffers(sourceStartUs / 1e6, (sourceStartUs + durationUs) / 1e6)) {
      sampleRate = w.buffer.sampleRate; channels = w.buffer.numberOfChannels; chunks.push(w.buffer);
    }
    if (!chunks.length) return null;
    const pcm = new Float32Array(chunks.reduce((n, b) => n + b.length, 0) * channels);
    let offset = 0;
    for (const buf of chunks) {
      for (let c = 0; c < channels; c++) {
        const src = buf.getChannelData(Math.min(c, buf.numberOfChannels - 1));
        for (let i = 0; i < buf.length; i++) pcm[(offset + i) * channels + c] = src[i];
      }
      offset += buf.length;
    }
    return { blob: encodeWav(pcm, sampleRate, channels), fileName: "timeline-audio.wav" };
  }
}

export function encodeWav(samples: Float32Array, sampleRate: number, channels: number): Blob {
  const dataSize = samples.length * 2;
  const buf = new ArrayBuffer(44 + dataSize);
  const v = new DataView(buf);
  const str = (off: number, s: string) => { for (let i = 0; i < s.length; i++) v.setUint8(off + i, s.charCodeAt(i)); };
  str(0, "RIFF"); v.setUint32(4, 36 + dataSize, true); str(8, "WAVE"); str(12, "fmt ");
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, channels, true);
  v.setUint32(24, sampleRate, true); v.setUint32(28, sampleRate * channels * 2, true);
  v.setUint16(32, channels * 2, true); v.setUint16(34, 16, true); str(36, "data"); v.setUint32(40, dataSize, true);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    v.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return new Blob([buf], { type: "audio/wav" });
}

export { secondsToUs, usToSeconds };
export const mediaLibrary = new MediaLibraryService();
