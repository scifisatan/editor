/**
 * Editor session lifecycle telemetry.
 *
 * One `editor_session_id` spans a page load. Almost every other event
 * carries it (via the client's global context), so usage, performance and
 * failures can all be attributed to a session.
 */
import type { EditorProject } from "../editor/model/types";
import { detectCapabilities } from "../media/capability";
import { capture, setGlobalContext } from "./client";
import { getProjectComplexity, type ProjectComplexity } from "./complexity";

let sessionId: string | null = null;
let startedAtMs = 0;
let endHandlersInstalled = false;
const opCounts = new Map<string, number>();

/** Bumps a per-session operation counter, reported in editor_session_ended. */
export function countOp(op: string): void {
  opCounts.set(op, (opCounts.get(op) ?? 0) + 1);
}

export function getEditorSessionId(): string | null {
  return sessionId;
}

/** Environment properties — small, stable, and vital for segmentation. */
export function environmentProperties(): Record<string, unknown> {
  if (typeof window === "undefined" || typeof navigator === "undefined") {
    return {};
  }
  const nav = navigator as Navigator & {
    connection?: { effectiveType?: string };
    deviceMemory?: number;
    userAgentData?: { platform?: string };
  };
  const connection = nav.connection?.effectiveType;
  return {
    viewport: `${window.innerWidth}x${window.innerHeight}`,
    device_pixel_ratio: window.devicePixelRatio,
    connection: connection ?? null,
    hardware_concurrency: nav.hardwareConcurrency ?? null,
    device_memory_gb: nav.deviceMemory ?? null,
    platform: nav.userAgentData?.platform ?? nav.platform ?? null,
    app_version: typeof __APP_VERSION__ === "string" ? __APP_VERSION__ : "dev",
    ...capabilitiesProperties(),
  };
}

function capabilitiesProperties(): Record<string, unknown> {
  const caps = detectCapabilities();
  return {
    webcodecs: caps.webCodecs,
    video_decoder: caps.videoDecoder,
    video_encoder: caps.videoEncoder,
    audio_encoder: caps.audioEncoder,
    offscreen_canvas: caps.offscreenCanvas,
    web_audio: caps.webAudio,
  };
}

/**
 * Starts the editor session. Idempotent per page load. Registers
 * pagehide/visibilitychange handlers so abandoned sessions still report.
 */
export function startEditorSession(project: EditorProject): void {
  if (sessionId) return;
  sessionId = newId();
  startedAtMs = performance.now();
  setGlobalContext({ editor_session_id: sessionId, project_id: project.id });

  capture("editor_session_started", {
    ...environmentProperties(),
    ...getProjectComplexity(project),
  });

  if (endHandlersInstalled || typeof window === "undefined") return;
  endHandlersInstalled = true;
  const endOnce = () => endEditorSession("page_hidden");
  window.addEventListener("pagehide", endOnce);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") endOnce();
  });
}

/**
 * Reports session end. Fired once — on pagehide or when the tab is hidden
 * (whichever comes first; a page being backgrounded is treated as the end
 * of an editing session, matching how analytics platforms count sessions).
 */
export function endEditorSession(reason: string): void {
  if (!sessionId) return;
  const ops: Record<string, number> = {};
  for (const [op, count] of opCounts) ops[`ops_${op}`] = count;
  capture("editor_session_ended", {
    duration_ms: Math.round(performance.now() - startedAtMs),
    reason,
    ...ops,
  });
  sessionId = null;
  opCounts.clear();
}

function newId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID();
  }
  return `session-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export type { ProjectComplexity };
