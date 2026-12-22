import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  PlaybackController,
  type PlaybackHost,
} from "../../src/lib/editor/playback/PlaybackController";

/**
 * Deterministic rAF harness: play() registers a tick; tests invoke it with
 * explicit timestamps instead of waiting on real frames.
 */
let rafCallbacks: Map<number, (ts: number) => void>;
let rafNext: number;

function pumpFrame(tsMs: number): void {
  for (const [, cb] of [...rafCallbacks]) {
    rafCallbacks.delete([...rafCallbacks.keys()][0]);
    cb(tsMs);
    break; // one tick per pump, matching real rAF semantics
  }
}

function makeHost(
  overrides: Partial<PlaybackHost> = {},
): PlaybackHost & { playhead: number; duration: number; playing: boolean } {
  const host = {
    playhead: 0,
    duration: 10_000_000,
    playing: false,
    getPlayheadUs() {
      return this.playhead;
    },
    setPlayheadUs(us: number) {
      this.playhead = us;
    },
    getDurationUs() {
      return this.duration;
    },
    onPlaybackFrame() {},
    setIsPlaying(playing: boolean) {
      this.playing = playing;
    },
    ...overrides,
  };
  return host as PlaybackHost & {
    playhead: number;
    duration: number;
    playing: boolean;
  };
}

describe("PlaybackController", () => {
  beforeEach(() => {
    rafCallbacks = new Map();
    rafNext = 0;
    vi.stubGlobal("requestAnimationFrame", (cb: (ts: number) => void) => {
      rafNext += 1;
      rafCallbacks.set(rafNext, cb);
      return rafNext;
    });
    vi.stubGlobal("cancelAnimationFrame", (id: number) => {
      rafCallbacks.delete(id);
    });
    // Deterministic clock: play() anchors at t=0, ticks use the pumped ts.
    vi.stubGlobal("performance", { now: () => 0 });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  describe("scrub semantics", () => {
    it("beginScrub pauses playback and endScrub resumes it", () => {
      const host = makeHost();
      const c = new PlaybackController(host);
      c.play();
      expect(host.playing).toBe(true);

      c.beginScrub();
      expect(host.playing).toBe(false);

      c.endScrub();
      expect(host.playing).toBe(true);
    });

    it("beginScrub while paused does not resume on endScrub", () => {
      const host = makeHost();
      const c = new PlaybackController(host);
      c.beginScrub();
      c.endScrub();
      expect(host.playing).toBe(false);
    });

    it("an explicit pause during a scrub cancels the resume", () => {
      const host = makeHost();
      const c = new PlaybackController(host);
      c.play();
      c.beginScrub();
      c.pause(); // user pressed Space mid-scrub
      c.endScrub();
      expect(host.playing).toBe(false);
    });
  });

  describe("loop playback", () => {
    it("wraps to 0 at the end of the timeline instead of stopping", () => {
      const host = makeHost();
      host.playhead = 9_500_000;
      const c = new PlaybackController(host);
      c.setLoop(true);
      c.play();
      expect(host.playing).toBe(true);

      // One tick of 1s: 9.5s + 1s >= 10s → wrap.
      pumpFrame(1000);
      expect(host.playhead).toBe(0);
      expect(host.playing).toBe(true);
      // A follow-up tick keeps advancing from the wrapped position.
      pumpFrame(2166);
      expect(host.playhead).toBeGreaterThan(0);
      expect(host.playhead).toBeLessThan(host.duration);
    });

    it("reschedules audio on every wrap, so the second pass is not silent", () => {
      const host = makeHost();
      const seeks: number[] = [];
      host.onSeek = (us) => void seeks.push(us);
      host.playhead = 9_500_000;
      const c = new PlaybackController(host);
      c.setLoop(true);
      c.play();
      pumpFrame(1000);
      expect(seeks).toEqual([0]);
    });

    it("stops at the end when loop is off", () => {
      const host = makeHost();
      host.playhead = 9_500_000;
      const c = new PlaybackController(host);
      c.play();
      pumpFrame(1000);
      expect(host.playhead).toBe(host.duration);
      expect(host.playing).toBe(false);
    });
  });

  it("advances the playhead by the frame delta without an audio clock", () => {
    const host = makeHost();
    const c = new PlaybackController(host);
    c.play();
    pumpFrame(16);
    expect(host.playhead).toBe(16_000);
    // Delta accumulation: each tick adds the INTER-FRAME delta (50-16=34ms).
    pumpFrame(50);
    expect(host.playhead).toBe(50_000);
  });
});