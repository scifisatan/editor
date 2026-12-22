import type { MediaAsset, MediaAssetMetadata } from "../model/types";
import { secondsToUs, usToSeconds } from "../model/defaults";
import { MediaEngine, isImageFile } from "../../media/MediaEngine";
import { MediaError } from "../../media/errors";
import { mediaRepository } from "../persistence/ProjectRepository";
import { SPEECH_SAMPLE_RATE } from "../ai/transcribeProtocol";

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
    await MediaEngine.createSession(asset.id, file);
    this.files.set(asset.id, file);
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
  /** Rejects when the browser refuses the write (quota, usually). The caller
   *  must surface it: the project saves fine without its footage. */
  async persist(asset: MediaAsset): Promise<void> { const file = this.files.get(asset.id); if (file) await mediaRepository.putMedia({ asset, file }); }

  /**
   * Assets whose file can't be read stay in the project and are listed in
   * `missingIds`. Dropping them let the next autosave erase the reference for
   * good, even when the read failed only this once. → INV-PERSIST-002
   */
  async restoreAssets(savedAssets: MediaAsset[]): Promise<{ assets: MediaAsset[]; missingIds: string[]; filmstrips: Record<string, string[]>; waveforms: Record<string, Float32Array> }> {
    const assets: MediaAsset[] = [];
    const missingIds: string[] = [];
    const missing = (asset: MediaAsset) => { assets.push(asset); missingIds.push(asset.id); };
    const filmstrips: Record<string, string[]> = {};
    const waveforms: Record<string, Float32Array> = {};
    for (const asset of savedAssets) {
      const stored = await mediaRepository.getMedia(asset.id).catch(() => null);
      if (!stored) { missing(asset); continue; }
      const file = new File([stored.file], asset.name, { type: asset.mimeType });
      try { await MediaEngine.createSession(asset.id, file); } catch { missing(asset); continue; }
      this.files.set(asset.id, file);
      let restoredAsset = stored.asset;
      if (restoredAsset.type === "video") {
        // Older saves stored raw codedWidth/codedHeight instead of oriented
        // display dimensions; refresh from the opened track so gizmos and
        // metadata badges match upright decoded frames immediately (INV-DECODE-004).
        const dims = await MediaEngine.getVideoDisplayDimensions(asset.id).catch(() => null);
        if (
          dims &&
          (restoredAsset.metadata.width !== dims.width ||
            restoredAsset.metadata.height !== dims.height ||
            restoredAsset.metadata.rotation !== dims.rotation)
        ) {
          restoredAsset = {
            ...restoredAsset,
            metadata: {
              ...restoredAsset.metadata,
              width: dims.width,
              height: dims.height,
              rotation: dims.rotation,
            },
          };
        }
      }
      assets.push(restoredAsset);
      const { filmstrip, waveform } = await this.enrich(restoredAsset);
      if (filmstrip) filmstrips[asset.id] = filmstrip;
      if (restoredAsset.type !== "image") waveforms[asset.id] = waveform;
    }
    return { assets, missingIds, filmstrips, waveforms };
  }

  /** A clip's sound as Whisper wants it: 16 kHz mono, sample 0 at `sourceStartUs`. */
  async extractSpeechPcm(assetId: string, sourceStartUs: number, durationUs: number, signal?: AbortSignal): Promise<Float32Array | null> {
    const s = MediaEngine.getSession(assetId);
    if (!s.audioBufferSink || durationUs <= 0) return null;
    const startS = sourceStartUs / 1e6, durationS = durationUs / 1e6;
    let mono: Float32Array | null = null, sampleRate = 0;
    for await (const { buffer, timestamp } of s.audioBufferSink.buffers(startS, startS + durationS)) {
      signal?.throwIfAborted();
      sampleRate ||= buffer.sampleRate;
      mono ??= new Float32Array(Math.ceil(durationS * sampleRate));
      // Placed by timestamp, not appended: the first buffer usually begins before
      // the clip does, and a gap in the source must stay a gap in the timing.
      const at = Math.round((timestamp - startS) * sampleRate);
      const from = Math.max(0, -at), to = Math.min(buffer.length, mono.length - at);
      for (let c = 0; c < buffer.numberOfChannels; c++) {
        const channel = buffer.getChannelData(c);
        for (let i = from; i < to; i++) mono[at + i] += channel[i] / buffer.numberOfChannels;
      }
    }
    if (!mono) return null;
    if (sampleRate === SPEECH_SAMPLE_RATE) return mono;
    const ctx = new OfflineAudioContext(1, Math.max(1, Math.ceil(durationS * SPEECH_SAMPLE_RATE)), SPEECH_SAMPLE_RATE);
    const source = ctx.createBufferSource();
    source.buffer = ctx.createBuffer(1, mono.length, sampleRate);
    source.buffer.getChannelData(0).set(mono);
    source.connect(ctx.destination);
    source.start();
    return (await ctx.startRendering()).getChannelData(0);
  }
}

export { secondsToUs, usToSeconds };
export const mediaLibrary = new MediaLibraryService();
