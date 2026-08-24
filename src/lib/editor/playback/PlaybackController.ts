/**
 * PlaybackController — drives preview playback with requestAnimationFrame.
 * The Zustand store is the single source of truth for playhead position;
 * this controller only advances time and requests frame rendering.
 */


export interface PlaybackHost {
  getPlayheadUs(): number;
  setPlayheadUs(us: number): void;
  getDurationUs(): number;
  onPlaybackFrame(timeUs: number): void;
  setIsPlaying(playing: boolean): void;
  /** Called on explicit seeks (scrub, frame-step) — used to re-sync audio. */
  onSeek?(us: number): void;
  /** AudioContext hardware clock (µs) while running; null = no audio clock. */
  getAudioClockUs?(): number | null;
  /** Project frame rate, for frame stepping. */
  getFps?(): number;
}

export class PlaybackController {
  private host: PlaybackHost;
  private rafId: number | null = null;
  private lastTimestampMs = 0;
  private playing = false;

  constructor(host: PlaybackHost) {
    this.host = host;
  }

  private anchorPlayheadUs = 0;
  private anchorAudioUs: number | null = null;

  play(): void {
    if (this.playing) return;
    // Restart from beginning when at end.
    if (this.host.getPlayheadUs() >= this.host.getDurationUs()) {
      this.host.setPlayheadUs(0);
    }
    this.playing = true;
    this.lastTimestampMs = performance.now();
    // C2: anchor the playhead to the AudioContext hardware clock when one is
    // available, so preview timing matches the audible audio and the export.
    this.anchorPlayheadUs = this.host.getPlayheadUs();
    this.anchorAudioUs = this.host.getAudioClockUs?.() ?? null;
    this.host.setIsPlaying(true);
    const tick = (tsMs: number) => {
      if (!this.playing) return;
      const dtMs = tsMs - this.lastTimestampMs;
      this.lastTimestampMs = tsMs;
      let next: number;
      const audioNow = this.host.getAudioClockUs?.() ?? null;
      if (audioNow !== null && this.anchorAudioUs === null) {
        // Audio clock became available mid-playback (first play resumes the
        // context asynchronously) — adopt it from the current position.
        this.anchorPlayheadUs = this.host.getPlayheadUs();
        this.anchorAudioUs = audioNow;
      }
      if (this.anchorAudioUs !== null && audioNow !== null) {
        next = this.anchorPlayheadUs + (audioNow - this.anchorAudioUs);
      } else {
        next = this.host.getPlayheadUs() + Math.round(dtMs * 1000);
      }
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
    const target = Math.max(0, us);
    this.host.setPlayheadUs(target);
    this.host.onPlaybackFrame(target);
    this.host.onSeek?.(target);
  }

  stepFrames(n: number): void {
    this.pause();
    const fps = this.host.getFps?.() ?? 30;
    const stepUs = Math.round(1_000_000 / fps);    const next = this.host.getPlayheadUs() + n * stepUs;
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
