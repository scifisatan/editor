/**
 * Telemetry — public API for the editor.
 *
 * Three observability layers, one import site:
 *  1. Usage analytics        — asset/clip/export/text events below
 *  2. Performance telemetry  — frame-time aggregation for scrub + playback
 *  3. Failure telemetry      — captureError + error/exception events
 *
 * Every helper is safe to call from anywhere (browser, worker, node/test):
 * with no PostHog key configured the whole module is a no-op that only
 * keeps a small local ring buffer for debugging.
 */
import type { EditorProject, MediaAsset } from "../editor/model/types";
import { capture, captureException, getRecentTelemetryEvents } from "./client";
import { getProjectComplexity, type ProjectComplexity } from "./complexity";
import { classifySmoothness, FrameTimeSampler, type FrameStats } from "./frameStats";
import { countOp } from "./session";

export {
  initTelemetry,
  capture,
  captureMessage,
  sentryLog,
  isTelemetryEnabled,
  getRecentTelemetryEvents,
  type SentryLevel,
} from "./client";
export { startEditorSession, endEditorSession, getEditorSessionId } from "./session";
export { getProjectComplexity } from "./complexity";
export {
  classifySmoothness,
  summarizeFrameTimes,
  FrameTimeSampler,
  SMOOTH_P95_MS,
  POOR_P95_MS,
} from "./frameStats";

/**
 * The store registers a lazy project accessor so performance/failure events
 * can carry the current project complexity without a store→telemetry→store
 * import cycle.
 */
let projectProvider: (() => EditorProject | null) | null = null;

export function registerProjectProvider(provider: () => EditorProject | null): void {
  projectProvider = provider;
}

function complexityProps(): Partial<ProjectComplexity> {
  const project = projectProvider?.();
  return project ? getProjectComplexity(project) : {};
}

function errorCode(err: unknown): string {
  if (err && typeof err === "object" && "code" in err) {
    return String((err as { code: unknown }).code);
  }
  return "UNKNOWN";
}

function errorMessage(err: unknown): string {
  if (err instanceof Error) return err.message.slice(0, 512);
  return String(err).slice(0, 512);
}

// ---------------------------------------------------------------------------
// Errors (layer 3)
// ---------------------------------------------------------------------------

export function captureError(err: unknown, context: Record<string, unknown> = {}): void {
  captureException(err, { ...context, ...complexityProps() });
  countOp("error");
}

// ---------------------------------------------------------------------------
// Asset import
// ---------------------------------------------------------------------------

export function assetImportStarted(file: File): void {
  capture("asset_import_started", {
    file_size_bytes: file.size,
    declared_mime_type: file.type || null,
  });
}

export function assetImportCompleted(asset: MediaAsset, durationMs: number): void {
  capture("asset_import_completed", {
    asset_type: asset.type,
    file_size_bytes: asset.sizeBytes,
    duration_ms: Math.round(durationMs),
    width: asset.metadata.width ?? null,
    height: asset.metadata.height ?? null,
    fps: asset.metadata.fps ?? null,
    codec: asset.metadata.codec ?? null,
    audio_codec: asset.metadata.audioCodec ?? null,
    has_audio: asset.metadata.hasAudio,
    duration_s: Math.round(asset.metadata.durationUs / 1000) / 1000,
  });
  countOp("asset_import_completed");
}

export function assetImportFailed(file: File, err: unknown, durationMs: number): void {
  capture("asset_import_failed", {
    file_size_bytes: file.size,
    declared_mime_type: file.type || null,
    duration_ms: Math.round(durationMs),
    error_code: errorCode(err),
    error_message: errorMessage(err),
  });
  countOp("asset_import_failed");
}

// ---------------------------------------------------------------------------
// Timeline usage
// ---------------------------------------------------------------------------

export type ClipAddSource = "panel" | "lane-drop" | "canvas-drop-new-lane" | "main-video" | "overlay-here";

export function clipAdded(assetType: MediaAsset["type"], source: ClipAddSource): void {
  capture("clip_added", { asset_type: assetType, source });
  countOp("clip_added");
}

export function clipDeleted(count: number, skippedLocked = 0): void {
  if (count <= 0) return;
  capture("clip_deleted", { count, skipped_locked: skippedLocked });
  countOp("clip_deleted");
}

export function clipSplit(): void {
  capture("clip_split");
  countOp("clip_split");
}

export function captionsMerged(): void {
  capture("captions_merged");
  countOp("captions_merged");
}

export function textAdded(kind: "hook" | "cta" | "text" | "overlay"): void {
  capture("text_added", { kind });
  countOp("text_added");
}

export function transitionSet(type: string | undefined, created: boolean): void {
  capture(created ? "transition_added" : "transition_updated", { type: type ?? null });
  countOp(created ? "transition_added" : "transition_updated");
}

export function filterApplied(presetId: string | null): void {
  capture("filter_applied", { preset_id: presetId });
  countOp("filter_applied");
}

export interface DragGestureProps {
  mode: "move" | "trim-start" | "trim-end";
  duration_ms: number;
  distance_px: number;
  cross_track: boolean;
  committed: boolean;
}

export function dragEnded(props: DragGestureProps): void {
  capture("drag_ended", { ...props });
  countOp("drag_ended");
}

// ---------------------------------------------------------------------------
// Performance: scrubbing + playback (layer 2)
// ---------------------------------------------------------------------------

const scrubSampler = new FrameTimeSampler();
const playbackSampler = new FrameTimeSampler();

export function scrubStarted(): void {
  if (scrubSampler.isActive()) return;
  scrubSampler.begin();
  capture("scrub_started");
}

export function scrubEnded(): void {
  const stats = scrubSampler.end();
  if (!stats) return;
  capture("scrub_ended", {
    ...frameStatsProps(stats),
    ...complexityProps(),
  });
  countOp("scrub_ended");
}

export function playbackStarted(): void {
  if (playbackSampler.isActive()) return;
  playbackSampler.begin();
  capture("playback_started");
}

export function playbackEnded(): void {
  const stats = playbackSampler.end();
  if (!stats) return;
  capture("playback_ended", {
    ...frameStatsProps(stats),
    ...complexityProps(),
  });
  countOp("playback_ended");
}

function frameStatsProps(stats: FrameStats): Record<string, unknown> {
  return {
    ...stats,
    smoothness: classifySmoothness(stats.p95_frame_time_ms),
  };
}

// ---------------------------------------------------------------------------
// Export
// ---------------------------------------------------------------------------

export type ExportStage = "preparing" | "video" | "audio" | "finalizing";

export interface ExportStartProps {
  width: number;
  height: number;
  fps: number;
  quality: "standard" | "high";
  timeline_duration_ms: number;
}

export function exportStarted(props: ExportStartProps): void {
  capture("export_started", { ...props, ...complexityProps() });
  countOp("export_started");
}

export function exportCompleted(props: {
  duration_ms: number;
  output_size_bytes: number;
  format: string;
  extension: string;
}): void {
  capture("export_completed", { ...props });
  countOp("export_completed");
}

export function exportFailed(props: {
  stage: ExportStage;
  error_name?: string;
  error_message: string;
  duration_ms: number;
}): void {
  capture("export_failed", { ...props, ...complexityProps() });
  countOp("export_failed");
}

export function exportCancelled(durationMs: number): void {
  capture("export_cancelled", { duration_ms: Math.round(durationMs) });
  countOp("export_cancelled");
}

// ---------------------------------------------------------------------------
// Dev inspection (mirrors the devTrace pattern)
// ---------------------------------------------------------------------------

/** Recent events from the local ring buffer — dev debugging and tests. */
export function getRecentEvents(): ReturnType<typeof getRecentTelemetryEvents> {
  return getRecentTelemetryEvents();
}
