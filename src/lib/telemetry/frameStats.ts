/**
 * Frame-time sampling and aggregation for performance telemetry.
 *
 * Design rule (see project telemetry notes): never emit per-frame events.
 * Raw rAF deltas are aggregated locally into a single summary per gesture
 * (scrub, playback segment) and only that summary is captured.
 *
 * The rAF loop measures the delta between successive animation frames while
 * a gesture is active. Long gaps between frames are jank the user actually
 * sees, which makes rAF deltas a robust proxy for frame time regardless of
 * which render path (compositor, decoder, React) is the bottleneck.
 */

/** Classification thresholds on p95 frame time, in milliseconds. */
export const SMOOTH_P95_MS = 20;
export const POOR_P95_MS = 40;

export type Smoothness = "smooth" | "degraded" | "poor";

export interface FrameStats {
  /** Wall-clock span of the sampled gesture, in ms. */
  duration_ms: number;
  /** Number of observed frame intervals. */
  frames: number;
  /** Intervals longer than 1.5× the expected frame time. */
  dropped_frames: number;
  avg_frame_time_ms: number;
  p50_frame_time_ms: number;
  p95_frame_time_ms: number;
  max_frame_time_ms: number;
}

/** p95-based smoothness bucket: <20ms smooth, 20–40ms degraded, >40ms poor. */
export function classifySmoothness(p95Ms: number): Smoothness {
  if (p95Ms < SMOOTH_P95_MS) return "smooth";
  if (p95Ms <= POOR_P95_MS) return "degraded";
  return "poor";
}

function percentile(sorted: number[], fraction: number): number {
  if (sorted.length === 0) return 0;
  const index = Math.min(sorted.length - 1, Math.floor(sorted.length * fraction));
  return sorted[index]!;
}

function median(sorted: number[]): number {
  if (sorted.length === 0) return 0;
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[mid]!
    : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/**
 * Aggregates raw frame-interval deltas into the telemetry summary.
 *
 * `expectedMs` is the display's frame budget (1000 / refresh rate). When
 * unknown, the median of the observed deltas is used as the reference —
 * robust in headless/throttled environments where the true refresh rate
 * isn't measurable.
 */
export function summarizeFrameTimes(
  deltas: number[],
  expectedMs: number | null,
): FrameStats {
  if (deltas.length === 0) {
    return {
      duration_ms: 0,
      frames: 0,
      dropped_frames: 0,
      avg_frame_time_ms: 0,
      p50_frame_time_ms: 0,
      p95_frame_time_ms: 0,
      max_frame_time_ms: 0,
    };
  }
  const sorted = [...deltas].sort((a, b) => a - b);
  const sum = sorted.reduce((total, value) => total + value, 0);
  const expected = expectedMs && expectedMs > 0 ? expectedMs : median(sorted);
  const droppedThreshold = expected * 1.5;
  return {
    duration_ms: Math.round(sum),
    frames: sorted.length,
    dropped_frames: sorted.filter((d) => d > droppedThreshold).length,
    avg_frame_time_ms: round1(sum / sorted.length),
    p50_frame_time_ms: round1(percentile(sorted, 0.5)),
    p95_frame_time_ms: round1(percentile(sorted, 0.95)),
    max_frame_time_ms: round1(sorted[sorted.length - 1]!),
  };
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

/**
 * Collects frame-interval samples for one gesture.
 *
 * `begin()` starts a rAF sampling loop (browser only — safe to call in
 * non-browser environments, it just becomes a manual sampler). `end()`
 * returns the aggregated summary, or null when nothing was sampled.
 */
export class FrameTimeSampler {
  private deltas: number[] = [];
  private lastTimestamp: number | null = null;
  private rafId: number | null = null;
  private active = false;

  /** Soft cap so a runaway gesture can't grow memory unbounded. */
  private static readonly MAX_SAMPLES = 6000;

  begin(): void {
    if (this.active) return;
    this.active = true;
    this.deltas = [];
    this.lastTimestamp = null;
    // Only run the rAF loop in a real browser. Guarding on `window` (not on
    // rAF availability) matters: test harnesses stub globalThis rAF, and a
    // sampler tick there would steal frames from the code under test.
    if (typeof window === "undefined" || typeof requestAnimationFrame !== "function") {
      return;
    }
    const tick = (ts: number) => {
      if (!this.active) return;
      if (this.lastTimestamp !== null) this.push(ts - this.lastTimestamp);
      this.lastTimestamp = ts;
      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  /** Manual sample — used where rAF doesn't run (tests) or to augment it. */
  recordFrame(deltaMs: number): void {
    if (this.active && Number.isFinite(deltaMs) && deltaMs >= 0) {
      this.push(deltaMs);
    }
  }

  /** Whether a sampling session is currently running. */
  isActive(): boolean {
    return this.active;
  }

  private push(deltaMs: number): void {
    if (this.deltas.length >= FrameTimeSampler.MAX_SAMPLES) return;
    this.deltas.push(deltaMs);
  }

  /** Stops sampling and returns the summary; null when nothing was sampled. */
  end(): FrameStats | null {
    if (!this.active) return null;
    this.active = false;
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    if (this.deltas.length === 0) return null;
    return summarizeFrameTimes(this.deltas, null);
  }
}
