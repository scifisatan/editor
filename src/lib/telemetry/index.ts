import type { PostHog } from "posthog-js";
import type { EditorProject, MediaAsset } from "../editor/model/types";
import { projectDurationUs } from "../editor/timeline/TimelineEngine";
import { detectCapabilities } from "../media/capability";

type TelemetryProps = Record<string, unknown>;
type SentryClient = typeof import("@sentry/react");
export type SentryLevel = "debug" | "info" | "warning" | "error" | "fatal";
export type Smoothness = "smooth" | "degraded" | "poor";
export type ClipAddSource = "panel" | "lane-drop" | "canvas-drop-new-lane" | "main-video" | "overlay-here";
export type ExportStage = "preparing" | "video" | "audio" | "finalizing";

export interface TelemetryEventRecord { name: string; props: TelemetryProps; at: number }
export interface FrameStats {
  duration_ms: number; frames: number; dropped_frames: number;
  avg_frame_time_ms: number; p50_frame_time_ms: number; p95_frame_time_ms: number; max_frame_time_ms: number;
}
export interface ProjectComplexity {
  timeline_duration_ms: number; total_assets: number; video_assets: number; image_assets: number;
  audio_assets: number; total_assets_size_bytes: number; layers: number; clip_count: number;
  caption_count: number; overlay_count: number; transition_count: number; filter_count: number;
  max_video_resolution: string | null; fps: number;
}
export interface DragGestureProps { mode: "move" | "trim-start" | "trim-end"; duration_ms: number; distance_px: number; cross_track: boolean; committed: boolean }
export interface ExportStartProps { width: number; height: number; fps: number; quality: "standard" | "high"; timeline_duration_ms: number }

export const SMOOTH_P95_MS = 20;
export const POOR_P95_MS = 40;

const POSTHOG_KEY = import.meta.env.VITE_POSTHOG_KEY;
const rawHost = import.meta.env.VITE_POSTHOG_HOST;
const POSTHOG_HOST = rawHost === "/ingest" ? "https://us.i.posthog.com" : (rawHost ?? "https://us.i.posthog.com");
const SENTRY_DSN = import.meta.env.VITE_SENTRY_DSN;

let client: PostHog | null = null;
let sentry: SentryClient | null = null;
let disabled = false;
let initStarted = false;
let sessionId: string | null = null;
let startedAtMs = 0;
let endHandlersInstalled = false;
let globalContext: TelemetryProps = {};
let projectProvider: (() => EditorProject | null) | null = null;
const queue: TelemetryEventRecord[] = [];
const recent: TelemetryEventRecord[] = [];
const opCounts = new Map<string, number>();

const safe = (fn: () => void) => { try { fn(); } catch { /* telemetry never throws */ } };
const round1 = (v: number) => Math.round(v * 10) / 10;
const pct = (s: number[], f: number) => (s.length ? s[Math.min(s.length - 1, Math.floor(s.length * f))]! : 0);
const complexityProps = (): Partial<ProjectComplexity> => { const p = projectProvider?.(); return p ? getProjectComplexity(p) : {}; };
const emit = (name: string, props: TelemetryProps = {}, count = true) => { capture(name, props); if (count) opCounts.set(name, (opCounts.get(name) ?? 0) + 1); };

export const isTelemetryEnabled = () => client !== null || sentry !== null;
export const getRecentTelemetryEvents = (): readonly TelemetryEventRecord[] => recent;
export const getRecentEvents = getRecentTelemetryEvents;
export const getEditorSessionId = () => sessionId;
export const registerProjectProvider = (provider: () => EditorProject | null) => { projectProvider = provider; };

export function initTelemetry(): void {
  if (initStarted) return;
  initStarted = true;
  if (typeof window === "undefined") return;
  (window as unknown as { reelcutTelemetry?: object }).reelcutTelemetry = {
    enabled: isTelemetryEnabled,
    recent: getRecentTelemetryEvents,
    test: () => {
      captureMessage("Telemetry test message", "info", { source: "dev-console" });
      sentryLog("info", "Telemetry test log", { source: "dev-console" });
      captureException(new Error("Telemetry test exception"), { source: "dev-console" });
      return "sent: 1 message issue, 1 log entry, 1 exception";
    },
  };
  window.addEventListener("error", (e) => capture("error_captured", { source: "window.onerror", message: e.message, stack: e.error instanceof Error ? e.error.stack?.slice(0, 2048) : undefined }));
  window.addEventListener("unhandledrejection", (e) => capture("error_captured", { source: "unhandledrejection", message: e.reason instanceof Error ? e.reason.message : String(e.reason), stack: e.reason instanceof Error ? e.reason.stack?.slice(0, 2048) : undefined }));
  if (POSTHOG_KEY) {
    import("posthog-js").then(({ default: ph }) => {
      ph.init(POSTHOG_KEY, { api_host: POSTHOG_HOST, defaults: "2026-05-30", autocapture: false, capture_pageview: false, capture_pageleave: false, disable_session_recording: import.meta.env.VITE_POSTHOG_REPLAY !== "true", persistence: "localStorage+cookie" });
      client = ph;
      for (const r of queue.splice(0)) capture(r.name, r.props);
    }).catch(() => {});
  } else {
    disabled = true;
  }
  if (SENTRY_DSN) {
    import("@sentry/react").then((S) => {
      S.init({ dsn: SENTRY_DSN, release: typeof __APP_VERSION__ === "string" ? `reelcut@${__APP_VERSION__}` : undefined, environment: import.meta.env.MODE, integrations: [S.browserTracingIntegration()], tracesSampleRate: Number(import.meta.env.VITE_SENTRY_TRACES_SAMPLE_RATE || 1), tracePropagationTargets: ["localhost"], enableLogs: true });
      sentry = S;
      for (const k of ["editor_session_id", "project_id"] as const) if (typeof globalContext[k] === "string") safe(() => S.setTag(k, globalContext[k] as string));
    }).catch(() => {});
  }
}

export function capture(name: string, props: TelemetryProps = {}): void {
  const record: TelemetryEventRecord = { name, props: { ...globalContext, ...props }, at: Date.now() };
  recent.push(record);
  if (recent.length > 50) recent.shift();
  if (!client) { if (!disabled) queue.push(record); return; }
  safe(() => client!.capture(name, record.props));
}

export function captureException(err: unknown, props: TelemetryProps = {}): void {
  const message = err instanceof Error ? err.message : String(err);
  const stack = err instanceof Error ? err.stack?.slice(0, 2048) : undefined;
  const error_name = err instanceof Error ? err.name : undefined;
  if (sentry) safe(() => sentry!.captureException(err));
  if (client?.captureException) safe(() => client!.captureException(err, { additionalProperties: { ...props } }));
  capture("error_captured", { ...props, message, stack, error_name });
}

export function captureMessage(message: string, level: SentryLevel = "info", props: TelemetryProps = {}): void {
  if (sentry) safe(() => sentry!.captureMessage(message, level));
  capture("message_captured", { ...props, message, level });
}

export function sentryLog(level: "trace" | "debug" | "info" | "warn" | "error", message: string, attributes: Record<string, string | number | boolean> = {}): void {
  if (sentry) safe(() => sentry!.logger[level](message, attributes));
}

export const captureError = (err: unknown, ctx: TelemetryProps = {}) => { captureException(err, { ...ctx, ...complexityProps() }); opCounts.set("error", (opCounts.get("error") ?? 0) + 1); };

// Session & complexity
export function getProjectComplexity(project: EditorProject): ProjectComplexity {
  const byType = { video: 0, image: 0, audio: 0 };
  let totalSize = 0, maxPx = 0, clips = 0, captions = 0, overlays = 0, transitions = 0, filters = 0, layers = 0;
  for (const a of project.mediaAssets) {
    byType[a.type] += 1;
    totalSize += a.sizeBytes;
    if (a.metadata.width && a.metadata.height) maxPx = Math.max(maxPx, a.metadata.width * a.metadata.height);
  }
  for (const t of project.tracks) {
    if (t.clips.length) layers++;
    for (const c of t.clips) { clips++; if (c.caption) captions++; if (c.overlay) overlays++; if (c.filterId) filters++; }
    transitions += t.transitions?.length ?? 0;
  }
  const res = maxPx === 0 ? null : maxPx >= 3840 * 2160 ? "4K" : maxPx >= 2560 * 1440 ? "1440p" : maxPx >= 1920 * 1080 ? "1080p" : maxPx >= 1280 * 720 ? "720p" : "<720p";
  return {
    timeline_duration_ms: Math.round(projectDurationUs(project) / 1000),
    total_assets: project.mediaAssets.length, video_assets: byType.video, image_assets: byType.image, audio_assets: byType.audio,
    total_assets_size_bytes: totalSize, layers, clip_count: clips, caption_count: captions, overlay_count: overlays,
    transition_count: transitions, filter_count: filters, max_video_resolution: res, fps: project.canvas.fps,
  };
}

export function startEditorSession(project: EditorProject): void {
  if (sessionId) return;
  sessionId = typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `session-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  startedAtMs = performance.now();
  globalContext = { ...globalContext, editor_session_id: sessionId, project_id: project.id };
  if (sentry) safe(() => { sentry!.setTag("editor_session_id", sessionId!); sentry!.setTag("project_id", project.id); });
  const caps = detectCapabilities();
  const nav = typeof navigator !== "undefined" ? (navigator as Navigator & { connection?: { effectiveType?: string }; deviceMemory?: number; userAgentData?: { platform?: string } }) : null;
  capture("editor_session_started", {
    ...(typeof window !== "undefined" && nav ? {
      viewport: `${window.innerWidth}x${window.innerHeight}`, device_pixel_ratio: window.devicePixelRatio,
      connection: nav.connection?.effectiveType ?? null, hardware_concurrency: nav.hardwareConcurrency ?? null,
      device_memory_gb: nav.deviceMemory ?? null, platform: nav.userAgentData?.platform ?? nav.platform ?? null,
      app_version: typeof __APP_VERSION__ === "string" ? __APP_VERSION__ : "dev",
      webcodecs: caps.webCodecs, video_decoder: caps.videoDecoder, video_encoder: caps.videoEncoder,
      audio_encoder: caps.audioEncoder, offscreen_canvas: caps.offscreenCanvas, web_audio: caps.webAudio,
    } : {}),
    ...getProjectComplexity(project),
  });
  if (endHandlersInstalled || typeof window === "undefined") return;
  endHandlersInstalled = true;
  const endOnce = () => endEditorSession("page_hidden");
  window.addEventListener("pagehide", endOnce);
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") endOnce(); });
}

export function endEditorSession(reason: string): void {
  if (!sessionId) return;
  const ops: Record<string, number> = {};
  for (const [k, v] of opCounts) ops[`ops_${k}`] = v;
  capture("editor_session_ended", { duration_ms: Math.round(performance.now() - startedAtMs), reason, ...ops });
  sessionId = null;
  opCounts.clear();
}

// Frame-time sampling
export const classifySmoothness = (p95: number): Smoothness => (p95 < SMOOTH_P95_MS ? "smooth" : p95 <= POOR_P95_MS ? "degraded" : "poor");

export function summarizeFrameTimes(deltas: number[], expectedMs: number | null): FrameStats {
  if (!deltas.length) return { duration_ms: 0, frames: 0, dropped_frames: 0, avg_frame_time_ms: 0, p50_frame_time_ms: 0, p95_frame_time_ms: 0, max_frame_time_ms: 0 };
  const s = [...deltas].sort((a, b) => a - b);
  const sum = s.reduce((a, b) => a + b, 0);
  const mid = Math.floor(s.length / 2);
  const med = s.length % 2 === 1 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
  const thresh = (expectedMs && expectedMs > 0 ? expectedMs : med) * 1.5;
  return {
    duration_ms: Math.round(sum), frames: s.length, dropped_frames: s.filter((d) => d > thresh).length,
    avg_frame_time_ms: round1(sum / s.length), p50_frame_time_ms: round1(pct(s, 0.5)),
    p95_frame_time_ms: round1(pct(s, 0.95)), max_frame_time_ms: round1(s[s.length - 1]!),
  };
}

export class FrameTimeSampler {
  private deltas: number[] = [];
  private lastTs: number | null = null;
  private rafId: number | null = null;
  private active = false;
  begin(): void {
    if (this.active) return;
    this.active = true; this.deltas = []; this.lastTs = null;
    if (typeof window === "undefined" || typeof requestAnimationFrame !== "function") return;
    const tick = (ts: number) => {
      if (!this.active) return;
      if (this.lastTs !== null && this.deltas.length < 6000) this.deltas.push(ts - this.lastTs);
      this.lastTs = ts;
      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }
  recordFrame(ms: number): void { if (this.active && Number.isFinite(ms) && ms >= 0 && this.deltas.length < 6000) this.deltas.push(ms); }
  isActive(): boolean { return this.active; }
  end(): FrameStats | null {
    if (!this.active) return null;
    this.active = false;
    if (this.rafId !== null) { cancelAnimationFrame(this.rafId); this.rafId = null; }
    return this.deltas.length ? summarizeFrameTimes(this.deltas, null) : null;
  }
}

const scrubSampler = new FrameTimeSampler();
const playbackSampler = new FrameTimeSampler();
const endGesture = (sampler: FrameTimeSampler, name: string) => {
  const stats = sampler.end();
  if (stats) emit(name, { ...stats, smoothness: classifySmoothness(stats.p95_frame_time_ms), ...complexityProps() });
};

// Domain events
export const assetImportStarted = (f: File) => emit("asset_import_started", { file_size_bytes: f.size, declared_mime_type: f.type || null }, false);
export const assetImportCompleted = (a: MediaAsset, ms: number) => emit("asset_import_completed", { asset_type: a.type, file_size_bytes: a.sizeBytes, duration_ms: Math.round(ms), width: a.metadata.width ?? null, height: a.metadata.height ?? null, fps: a.metadata.fps ?? null, codec: a.metadata.codec ?? null, audio_codec: a.metadata.audioCodec ?? null, has_audio: a.metadata.hasAudio, duration_s: Math.round(a.metadata.durationUs / 1000) / 1000 });
export const assetImportFailed = (f: File, err: unknown, ms: number) => emit("asset_import_failed", { file_size_bytes: f.size, declared_mime_type: f.type || null, duration_ms: Math.round(ms), error_code: err && typeof err === "object" && "code" in err ? String((err as { code: unknown }).code) : "UNKNOWN", error_message: (err instanceof Error ? err.message : String(err)).slice(0, 512) });
export const clipAdded = (asset_type: MediaAsset["type"], source: ClipAddSource) => emit("clip_added", { asset_type, source });
export const clipDeleted = (count: number, skipped_locked = 0) => { if (count > 0) emit("clip_deleted", { count, skipped_locked }); };
export const clipSplit = () => emit("clip_split");
export const captionsMerged = () => emit("captions_merged");
export const textAdded = (kind: "hook" | "cta" | "text" | "overlay") => emit("text_added", { kind });
export const transitionSet = (type: string | undefined, created: boolean) => emit(created ? "transition_added" : "transition_updated", { type: type ?? null });
export const filterApplied = (preset_id: string | null) => emit("filter_applied", { preset_id });
export const dragEnded = (props: DragGestureProps) => emit("drag_ended", { ...props });
export const scrubStarted = () => { if (!scrubSampler.isActive()) { scrubSampler.begin(); capture("scrub_started"); } };
export const scrubEnded = () => endGesture(scrubSampler, "scrub_ended");
export const playbackStarted = () => { if (!playbackSampler.isActive()) { playbackSampler.begin(); capture("playback_started"); } };
export const playbackEnded = () => endGesture(playbackSampler, "playback_ended");
export const exportStarted = (props: ExportStartProps) => emit("export_started", { ...props, ...complexityProps() });
export const exportCompleted = (props: { duration_ms: number; output_size_bytes: number; format: string; extension: string }) => emit("export_completed", props);
export const exportFailed = (props: { stage: ExportStage; error_name?: string; error_message: string; duration_ms: number }) => emit("export_failed", { ...props, ...complexityProps() });
export const exportCancelled = (ms: number) => emit("export_cancelled", { duration_ms: Math.round(ms) });
