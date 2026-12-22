import { playbackEnded, playbackStarted, scrubEnded, scrubStarted } from "../../telemetry";

export interface PlaybackHost {
  getPlayheadUs(): number;
  setPlayheadUs(us: number): void;
  getDurationUs(): number;
  onPlaybackFrame(timeUs: number): void;
  setIsPlaying(playing: boolean): void;
  onSeek?(us: number): void;
  getAudioClockUs?(): number | null;
  getFps?(): number;
  getLoop?(): boolean;
}

export class PlaybackController {
  private rafId: number | null = null;
  private lastTs = 0;
  private playing = false;
  private anchorPlayheadUs = 0;
  private anchorAudioUs: number | null = null;
  private loop = false;
  private scrubResume = false;

  constructor(private host: PlaybackHost) {}

  setLoop(loop: boolean): void { this.loop = loop; }
  get loops(): boolean { return this.loop; }
  get isPlaying(): boolean { return this.playing; }

  beginScrub(): void {
    scrubStarted();
    if (this.playing) { this.scrubResume = true; this.stop(); }
  }

  endScrub(): void {
    scrubEnded();
    const resume = this.scrubResume && !this.playing;
    this.scrubResume = false;
    if (resume) this.play();
  }

  play(): void {
    if (this.playing) return;
    if (this.host.getPlayheadUs() >= this.host.getDurationUs()) this.host.setPlayheadUs(0);
    this.playing = true;
    this.lastTs = performance.now();
    playbackStarted();
    this.anchorPlayheadUs = this.host.getPlayheadUs();
    this.anchorAudioUs = this.host.getAudioClockUs?.() ?? null;
    this.host.setIsPlaying(true);

    const tick = (tsMs: number) => {
      if (!this.playing) return;
      const dtMs = tsMs - this.lastTs;
      this.lastTs = tsMs;
      const audioNow = this.host.getAudioClockUs?.() ?? null;
      if (audioNow !== null && this.anchorAudioUs === null) {
        this.anchorPlayheadUs = this.host.getPlayheadUs();
        this.anchorAudioUs = audioNow;
      }
      const next = this.anchorAudioUs !== null && audioNow !== null
        ? this.anchorPlayheadUs + (audioNow - this.anchorAudioUs)
        : this.host.getPlayheadUs() + Math.round(dtMs * 1000);
      const duration = this.host.getDurationUs();
      if (next >= duration) {
        if (this.loop && duration > 0) {
          this.host.setPlayheadUs(0);
          this.anchorPlayheadUs = 0;
          const wrapAudio = this.host.getAudioClockUs?.() ?? null;
          if (wrapAudio !== null) this.anchorAudioUs = wrapAudio;
          // Sources are scheduled once per pass; without this only the first
          // pass had sound. → INV-AUDIO-004
          this.host.onSeek?.(0);
          this.rafId = requestAnimationFrame(tick);
          return;
        }
        this.host.setPlayheadUs(duration);
        this.pause();
        return;
      }
      this.host.setPlayheadUs(next);
      this.host.onPlaybackFrame(next);
      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  pause(): void { this.scrubResume = false; this.stop(); }
  toggle(): void { if (this.playing) this.pause(); else this.play(); }

  seekTo(us: number): void {
    const t = Math.max(0, us);
    this.host.setPlayheadUs(t);
    this.host.onPlaybackFrame(t);
    this.host.onSeek?.(t);
  }

  stepFrames(n: number): void {
    this.pause();
    const stepUs = Math.round(1_000_000 / (this.host.getFps?.() ?? 30));
    this.seekTo(Math.min(this.host.getDurationUs(), Math.max(0, this.host.getPlayheadUs() + n * stepUs)));
  }

  restart(): void { this.pause(); this.seekTo(0); }
  dispose(): void { this.pause(); }

  private stop(): void {
    if (this.playing) playbackEnded();
    this.playing = false;
    if (this.rafId !== null) { cancelAnimationFrame(this.rafId); this.rafId = null; }
    this.host.setIsPlaying(false);
  }
}
