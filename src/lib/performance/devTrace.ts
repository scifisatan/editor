import { MediaEngine, type MediaEnginePerfStats } from "../media/MediaEngine";

export type PerformanceMetric =
  | "react-commit"
  | "scrub-visual"
  | "preview-render"
  | "preview-paint"
  | "preview-latency"
  | "long-task";

type Sample = { durationMs: number; at: number };
type Counters = {
  framesPainted: number;
  framesSkipped: number;
  lastRenderScale: number;
};
type Report = Record<PerformanceMetric, Summary> & {
  preview: Counters;
  media: MediaEnginePerfStats;
};

type Summary = {
  count: number;
  minMs: number;
  maxMs: number;
  averageMs: number;
  p50Ms: number;
  p95Ms: number;
};

const MAX_SAMPLES = 300;
const samples = new Map<PerformanceMetric, Sample[]>();
const pendingInteractions = new Map<PerformanceMetric, number>();
const counters: Counters = {
  framesPainted: 0,
  framesSkipped: 0,
  lastRenderScale: 1,
};

function addSample(metric: PerformanceMetric, durationMs: number): void {
  const metricSamples = samples.get(metric) ?? [];
  metricSamples.push({ durationMs, at: performance.now() });
  if (metricSamples.length > MAX_SAMPLES) metricSamples.shift();
  samples.set(metric, metricSamples);
}

export function recordPerformance(metric: PerformanceMetric, durationMs: number): void {
  if (!Number.isFinite(durationMs) || durationMs < 0) return;
  addSample(metric, durationMs);
}

export function recordPreviewFramePainted(renderScale: number): void {
  counters.framesPainted++;
  counters.lastRenderScale = renderScale;
}

export function recordPreviewFrameSkipped(): void {
  counters.framesSkipped++;
}

export function beginPerformanceInteraction(metric: PerformanceMetric): void {
  pendingInteractions.set(metric, performance.now());
}

export function finishPerformanceInteraction(metric: PerformanceMetric): void {
  const startedAt = pendingInteractions.get(metric);
  if (startedAt === undefined) return;
  pendingInteractions.delete(metric);
  recordPerformance(metric, performance.now() - startedAt);
}

function percentile(values: number[], percentage: number): number {
  const index = Math.min(values.length - 1, Math.floor(values.length * percentage));
  return values[index] ?? 0;
}

function summarize(metricSamples: Sample[]): Summary {
  if (!metricSamples.length) {
    return { count: 0, minMs: 0, maxMs: 0, averageMs: 0, p50Ms: 0, p95Ms: 0 };
  }
  const values = metricSamples.map((sample) => sample.durationMs).sort((a, b) => a - b);
  return {
    count: values.length,
    minMs: values[0],
    maxMs: values[values.length - 1],
    averageMs: values.reduce((sum, value) => sum + value, 0) / values.length,
    p50Ms: percentile(values, 0.5),
    p95Ms: percentile(values, 0.95),
  };
}

export function getPerformanceReport(): Report {
  const metrics: PerformanceMetric[] = [
    "react-commit",
    "scrub-visual",
    "preview-render",
    "preview-paint",
    "preview-latency",
    "long-task",
  ];
  const metricSummaries = Object.fromEntries(
    metrics.map((metric) => [metric, summarize(samples.get(metric) ?? [])]),
  ) as Record<PerformanceMetric, Summary>;
  return {
    ...metricSummaries,
    preview: { ...counters },
    media: MediaEngine.getPerfStats(),
  };
}

export function resetPerformanceReport(): void {
  samples.clear();
  pendingInteractions.clear();
  counters.framesPainted = 0;
  counters.framesSkipped = 0;
  MediaEngine.resetPerfStats();
}

export function installPerformanceMonitor(): void {
  if (typeof window === "undefined") return;

  const perfWindow = window as Window & {
    reelcutPerf?: { report: () => Report; reset: () => void };
  };
  perfWindow.reelcutPerf = {
    report: getPerformanceReport,
    reset: resetPerformanceReport,
  };

  if ("PerformanceObserver" in window) {
    try {
      const observer = new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          recordPerformance("long-task", entry.duration);
        }
      });
      observer.observe({ type: "longtask", buffered: true });
    } catch {
      // Long-task entries are not supported in every browser.
    }
  }
}
