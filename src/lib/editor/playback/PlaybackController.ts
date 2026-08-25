/**
 * PlaybackController — drives preview playback with requestAnimationFrame.
 * The Zustand store is the single source of truth for playhead position;
 * this controller only advances time and requests frame rendering.
 */


export interface PlaybackHost {
  getPlayheadUs(): number;
  setPlayheadUs(us: number): void;
  getDurationUs(): number;
  /** Timeline frame rate, used for frame-accurate stepping. */
  getFps(): number;
  onPlaybackFrame(timeUs: number): void;
  setIsPlaying(playing: boolean): void;
}

export class PlaybackController {
  private host: PlaybackHost;
  private rafId: number | null = null;
  private lastTimestampMs = 0;
  private playing = false;

  constructor(host: PlaybackHost) {
    this.host = host;
  }

  play(): void {
    if (this.playing) return;
    // Restart from beginning when at end.
    if (this.host.getPlayheadUs() >= this.host.getDurationUs()) {
      this.host.setPlayheadUs(0);
    }
    this.playing = true;
    this.lastTimestampMs = performance.now();
    this.host.setIsPlaying(true);
    const tick = (tsMs: number) => {
      if (!this.playing) return;
      const dtMs = tsMs - this.lastTimestampMs;
      this.lastTimestampMs = tsMs;
      const next = this.host.getPlayheadUs() + Math.round(dtMs * 1000);
      const duration = this.host.getDurationUs();
      if (next >= duration) {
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

  pause(): void {
    this.playing = false;
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.host.setIsPlaying(false);
  }

  toggle(): void {
    if (this.playing) this.pause();
    else this.play();
  }

  seekTo(us: number): void {
    this.host.setPlayheadUs(Math.max(0, us));
    this.host.onPlaybackFrame(Math.max(0, us));
  }

  stepFrames(n: number): void {
    this.pause();
    const fps = this.host.getFps() || 30;
    const stepUs = Math.round(1_000_000 / fps);
    const next = this.host.getPlayheadUs() + n * stepUs;
    this.seekTo(Math.min(this.host.getDurationUs(), Math.max(0, next)));
  }

  restart(): void {
    this.pause();
    this.seekTo(0);
  }

  get isPlaying(): boolean {
    return this.playing;
  }

  dispose(): void {
    this.pause();
  }
}
