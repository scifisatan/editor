import type { EditorProject } from "../model/types";
import { collectAudioEvents } from "../../media/audioMix";
import { projectDurationUs } from "../timeline/TimelineEngine";
import { mediaLibrary } from "./mediaLibrary";

export class PreviewAudioController {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private buffers = new Map<string, AudioBuffer>();
  private activeSources: AudioBufferSourceNode[] = [];
  private decodeFailures = new Set<string>();
  private pendingDecodes = new Map<string, Promise<void>>();

  private ensureContext(): AudioContext {
    if (!this.ctx) {
      this.ctx = new AudioContext();
      this.masterGain = this.ctx.createGain();
      this.masterGain.connect(this.ctx.destination);
    }
    return this.ctx;
  }

  isReady = (assetId: string) => this.buffers.has(assetId);

  async decodeAsset(assetId: string): Promise<void> {
    if (this.buffers.has(assetId) || this.decodeFailures.has(assetId)) return;
    const existing = this.pendingDecodes.get(assetId);
    if (existing) return existing;
    const p = mediaLibrary.decodeAudio(assetId, this.ensureContext())
      .then((buf) => { this.buffers.set(assetId, buf); })
      .catch((err) => { console.warn("[preview-audio] decode failed", assetId, err); this.decodeFailures.add(assetId); })
      .finally(() => { this.pendingDecodes.delete(assetId); });
    this.pendingDecodes.set(assetId, p);
    return p;
  }

  sync(project: EditorProject, playheadUs: number): void {
    this.stop();
    if (this.decodeFailures.size > 0 && this.buffers.size === 0) return;
    const ctx = this.ensureContext();
    void ctx.resume();
    // The playhead is anchored to this same clock at this same moment, so any
    // lead added here is audio lag. → INV-AUDIO-001
    const t0 = ctx.currentTime;
    const durationUs = Math.max(projectDurationUs(project), 1);
    const events = collectAudioEvents(project, (id) => project.mediaAssets.find((a) => a.id === id)?.metadata.hasAudio ?? true);

    for (const e of events) {
      const buf = this.buffers.get(e.assetId);
      const end = e.startUs + e.durationUs;
      if (!buf || end <= playheadUs || e.startUs >= durationUs) continue;
      const from = Math.max(playheadUs, e.startUs);
      const durSec = (end - from) / 1e6;
      if (durSec <= 0) continue;
      const src = ctx.createBufferSource();
      src.buffer = buf;
      const g = ctx.createGain();
      g.gain.value = e.gain;
      src.connect(g).connect(this.masterGain!);
      src.start(t0 + Math.max(0, (e.startUs - playheadUs) / 1e6), (e.sourceStartUs + (from - e.startUs)) / 1e6, durSec);
      this.activeSources.push(src);
    }
  }

  stop(): void {
    for (const s of this.activeSources) { try { s.stop(); s.disconnect(); } catch { /* stopped */ } }
    this.activeSources = [];
  }

  nowUs = (): number | null => (this.ctx?.state === "running" ? Math.round(this.ctx.currentTime * 1e6) : null);
  forgetAsset(assetId: string): void { this.buffers.delete(assetId); this.decodeFailures.delete(assetId); }
  dispose(): void { this.stop(); void this.ctx?.close(); this.ctx = null; this.masterGain = null; }
}

export const previewAudio = new PreviewAudioController();
