/**
 * PreviewAudioController — plays timeline audio (embedded video audio +
 * standalone audio clips) in sync with the playhead during preview.
 *
 * Strategy: on play/seek, stop all scheduled sources and (re)schedule every
 * audio clip that intersects [playhead, duration] on the AudioContext clock.
 * Clip gain is honored; overlaps mix naturally via the audio graph.
 */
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

  /** True once the asset's audio has been decoded (or decode is in flight). */
  isReady(assetId: string): boolean {
    return this.buffers.has(assetId);
  }

  /** Decodes an asset's audio track for preview. Failures are remembered. */
  async decodeAsset(assetId: string): Promise<void> {
    if (this.buffers.has(assetId) || this.decodeFailures.has(assetId)) return;
    const inFlight = this.pendingDecodes.get(assetId);
    if (inFlight) return inFlight;

    const promise = (async () => {
      try {
        const ctx = this.ensureContext();
        const buffer = await mediaLibrary.decodeAudio(assetId, ctx);
        this.buffers.set(assetId, buffer);
      } catch (err) {
        console.warn("[preview-audio] decode failed", assetId, err);
        this.decodeFailures.add(assetId);
      } finally {
        this.pendingDecodes.delete(assetId);
      }
    })();
    this.pendingDecodes.set(assetId, promise);
    return promise;
  }

  /**
   * (Re)schedules preview audio for the current playhead. Call on play and
   * on seek-while-playing.
   */
  sync(project: EditorProject, playheadUs: number): void {
    this.stopSources();
    if (this.decodeFailures.size > 0 && this.buffers.size === 0) return;

    const ctx = this.ensureContext();
    void ctx.resume(); // may be suspended until a user gesture
    const t0 = ctx.currentTime + 0.05;
    const durationUs = Math.max(projectDurationUs(project), 1);

    const hasAudio = (assetId: string) => {
      const asset = project.mediaAssets.find((a) => a.id === assetId);
      return asset?.metadata.hasAudio ?? true; // audio assets default true
    };
    const events = collectAudioEvents(project, hasAudio);

    for (const event of events) {
      const buffer = this.buffers.get(event.assetId);
      if (!buffer) continue;

      const clipStart = event.startUs;
      const clipEnd = event.startUs + event.durationUs;
      if (clipEnd <= playheadUs || clipStart >= durationUs) continue;

      const audibleFrom = Math.max(playheadUs, clipStart);
      const when = t0 + Math.max(0, (clipStart - playheadUs) / 1e6);
      const offsetSec = (event.sourceStartUs + (audibleFrom - clipStart)) / 1e6;
      const durationSec = (clipEnd - audibleFrom) / 1e6;
      if (durationSec <= 0) continue;

      const source = ctx.createBufferSource();
      source.buffer = buffer;
      const gain = ctx.createGain();
      gain.gain.value = event.gain;
      source.connect(gain).connect(this.masterGain!);
      source.start(when, offsetSec, durationSec);
      this.activeSources.push(source);
    }
  }

  /** Stops all scheduled preview audio. */
  stop(): void {
    this.stopSources();
  }

  /**
   * The AudioContext hardware clock in microseconds, while running. This —
   * not accumulated rAF deltas — is the authoritative playback clock (C2):
   * preview timing then matches the audio the user hears and the exported
   * result, even under load.
   */
  nowUs(): number | null {
    if (!this.ctx || this.ctx.state !== "running") return null;
    return Math.round(this.ctx.currentTime * 1e6);
  }

  /** Drops decoded buffers (e.g. asset removed). */
  forgetAsset(assetId: string): void {
    this.buffers.delete(assetId);
    this.decodeFailures.delete(assetId);
  }

  dispose(): void {
    this.stop();
    void this.ctx?.close();
    this.ctx = null;
    this.masterGain = null;
  }

  private stopSources(): void {
    for (const source of this.activeSources) {
      try {
        source.stop();
        source.disconnect();
      } catch {
        // already stopped
      }
    }
    this.activeSources = [];
  }
}

/** Singleton used by the store / playback controller host. */
export const previewAudio = new PreviewAudioController();
