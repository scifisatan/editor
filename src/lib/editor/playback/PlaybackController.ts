/**
 * PlaybackController — drives preview playback with requestAnimationFrame.
 * The Zustand store is the single source of truth for playhead position;
 * this controller only advances time and requests frame rendering.
 *
 * Scrub and playback gestures are also the sampling boundaries for
 * performance telemetry: frame times are aggregated locally and emitted as
 * ONE summary event per gesture (never per frame).
 */
import { playbackEnded, playbackStarted, scrubEnded, scrubStarted } from "../../telemetry";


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
   /** Whether playback should loop back to 0 at the end of the timeline. */
   getLoop?(): boolean;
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
  private loop = false;
  /** Set when beginScrub() paused an ongoing playback; endScrub() resumes. */
  private scrubResume = false;

  /** Loop playback: at end of timeline, wrap to 0 instead of stopping. */
  setLoop(loop: boolean): void {
    this.loop = loop;
  }

  get loops(): boolean {
    return this.loop;
  }

  /**
   * Marks the start of a scrub gesture (ruler drag, playhead handle, …).
   * If playback is running it pauses and remembers to resume on endScrub(),
   * so dragging never fights the rAF loop for the playhead position.
   */
  beginScrub(): void {
    // Frame-time sampling starts here; scrubEnded() flushes ONE aggregated
    // stats event when the gesture ends. No-op without a telemetry sink.
    scrubStarted();
    if (this.playing) {
      this.scrubResume = true;
      // Internal stop — public pause() would cancel the resume flag below.
      this.stop();
    }
  }

  /** Ends a scrub gesture; resumes playback if beginScrub() paused it. */
  endScrub(): void {
    scrubEnded();
    if (this.scrubResume && !this.playing) {
      this.scrubResume = false;
      this.play();
    } else {
      this.scrubResume = false;
    }
  }

  play(): void {
    if (this.playing) return;
    // Restart from beginning when at end.
    if (this.host.getPlayheadUs() >= this.host.getDurationUs()) {
      this.host.setPlayheadUs(0);
    }
    this.playing = true;
    this.lastTimestampMs = performance.now();
    playbackStarted();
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
        if (this.loop && duration > 0) {
          // Wrap to the start and keep the audio clock anchored so the next
          // lap stays in sync rather than drifting from stale anchors.
          this.host.setPlayheadUs(0);
          this.anchorPlayheadUs = 0;
          const wrapAudioNow = this.host.getAudioClockUs?.() ?? null;
          if (wrapAudioNow !== null) this.anchorAudioUs = wrapAudioNow;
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

  pause(): void {
    // An explicit pause always cancels a pending scrub-resume: the user
    // pressed Space mid-scrub, so releasing the pointer must not restart.
    this.scrubResume = false;
    this.stop();
  }

  private stop(): void {
    if (this.playing) playbackEnded();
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
