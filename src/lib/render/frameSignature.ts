/**
 * Pure preview frame-signature & lookahead helpers.
 *
 * Used by VideoPreview to:
 *  1. Skip redundant multi-layer composites when 60Hz/120Hz rAF fires between
 *     project frames or while every active layer's quantized frame and animation
 *     state are identical to the last painted frame.
 *  2. Collect upcoming active/entering media frames so DecodeWorkerPool warms
 *     the cache before the playhead arrives (zero-hitch multi-layer playback
 *     and smooth cut entrances).
 *
 * Worker-safe (INV-LAYER-002): pure L1 module, zero DOM/React imports.
 */
import type { EditorProject, TimelineClip, TimelineTrack } from "../editor/model/types";
import { getActiveClips } from "../editor/timeline/TimelineEngine";

const projectIds = new WeakMap<EditorProject, number>();
let nextProjectId = 1;

function getProjectId(project: EditorProject): number {
  let id = projectIds.get(project);
  if (id === undefined) {
    id = nextProjectId++;
    projectIds.set(project, id);
  }
  return id;
}

export interface FrameSignatureOptions {
  getFrameStepUs: (assetId: string) => number;
  hasSession: (assetId: string) => boolean;
  isImageAsset: (assetId: string) => boolean;
}

function findTransitionDurationForClip(
  track: TimelineTrack,
  clipId: string,
): number {
  if (!track.transitions?.length) return 0;
  const sorted = [...track.clips].sort((a, b) => a.startUs - b.startUs);
  const idx = sorted.findIndex((c) => c.id === clipId);
  if (idx <= 0) return 0;
  const prevId = sorted[idx - 1].id;
  const tr = track.transitions.find((t) => t.afterClipId === prevId);
  return tr?.durationUs ?? 0;
}

/**
 * Computes a compact signature representing the exact visual output of
 * `renderProject(project, timeUs)` at `(backingWidth, backingHeight)`.
 *
 * Two timestamps with the same signature produce identical canvas pixels,
 * so VideoPreview can safely skip re-compositing on intermediate rAF ticks.
 */
export function computePreviewFrameSignature(
  project: EditorProject,
  timeUs: number,
  backingWidth: number,
  backingHeight: number,
  opts: FrameSignatureOptions,
): string {
  const pid = getProjectId(project);
  const projectFps = project.canvas.fps || 30;
  const projectStepUs = Math.max(1, Math.round(1_000_000 / projectFps));
  const active = getActiveClips(project, timeUs);

  const parts: string[] = [`p${pid}:${backingWidth}x${backingHeight}`];

  for (const item of active) {
    if (item.track.type === "video" && item.clip.assetId) {
      const assetId = item.clip.assetId;
      const ready = opts.hasSession(assetId) ? 1 : 0;
      if (opts.isImageAsset(assetId)) {
        parts.push(`i:${item.clip.id}:${ready}`);
      } else {
        const step = Math.max(1, opts.getFrameStepUs(assetId));
        const q = Math.round(item.sourceTimeUs / step) * step;
        parts.push(`v:${item.clip.id}:${q}:${ready}`);
      }
      const trDur = findTransitionDurationForClip(item.track, item.clip.id);
      if (trDur > 0 && item.localTimeUs < trDur) {
        const trStep = Math.floor(item.localTimeUs / projectStepUs);
        parts.push(`tr:${trStep}`);
      }
      continue;
    }

    if (item.track.type === "caption" && item.clip.caption) {
      const fadeStep =
        item.localTimeUs < 150_000
          ? Math.floor(item.localTimeUs / projectStepUs)
          : -1;
      const words = item.clip.caption.words;
      let activeIdx = -1;
      let pastCount = 0;
      if (words && words.length > 0) {
        for (let i = 0; i < words.length; i++) {
          if (item.localTimeUs >= words[i].endUs) pastCount++;
          else if (item.localTimeUs >= words[i].startUs) activeIdx = i;
        }
      }
      parts.push(`c:${item.clip.id}:${fadeStep}:${activeIdx}:${pastCount}`);
      continue;
    }

    if (
      (item.track.type === "hook" ||
        item.track.type === "cta" ||
        item.track.type === "text") &&
      item.clip.overlay
    ) {
      const anim = item.clip.overlay.animation ?? "fade-in";
      const animStep =
        anim !== "none" && item.localTimeUs < 350_000
          ? Math.floor(item.localTimeUs / projectStepUs)
          : -1;
      parts.push(`o:${item.clip.id}:${animStep}`);
    }
  }

  return parts.join("|");
}

export interface PrefetchTarget {
  assetId: string;
  sourceTimeUs: number;
}

/**
 * Collects upcoming video frames across all visible video tracks for
 * background lookahead decoding:
 *  - `lookaheadFrames` steps ahead of `timeUs` for currently playing layers
 *  - the first frame of any video clip starting within `cutLookaheadUs` so
 *    overlay / B-roll cuts never stall waiting for a cold decoder start.
 */
export function collectUpcomingMediaFrames(
  project: EditorProject,
  timeUs: number,
  lookaheadFrames: number,
  cutLookaheadUs: number,
  getFrameStepUs: (assetId: string) => number,
): PrefetchTarget[] {
  const projectStepUs = Math.max(
    1,
    Math.round(1_000_000 / (project.canvas.fps || 30)),
  );
  const seen = new Set<string>();
  const targets: PrefetchTarget[] = [];

  const push = (clip: TimelineClip, sourceTimeUs: number) => {
    if (!clip.assetId) return;
    const step = Math.max(1, getFrameStepUs(clip.assetId));
    const q = Math.round(sourceTimeUs / step) * step;
    const key = `${clip.assetId}:${q}`;
    if (seen.has(key)) return;
    seen.add(key);
    targets.push({ assetId: clip.assetId, sourceTimeUs: q });
  };

  // Next N frames of active layers.
  for (let f = 1; f <= lookaheadFrames; f++) {
    const futureUs = timeUs + f * projectStepUs;
    const active = getActiveClips(project, futureUs, ["video"]);
    for (const item of active) {
      push(item.clip, item.sourceTimeUs);
    }
  }

  // Pre-warm newly entering video clips within the cut lookahead window.
  const horizonUs = timeUs + cutLookaheadUs;
  for (const track of project.tracks) {
    if (track.type !== "video" || track.hidden) continue;
    for (const clip of track.clips) {
      if (!clip.assetId) continue;
      if (clip.startUs > timeUs && clip.startUs <= horizonUs) {
        push(clip, clip.sourceStartUs ?? clip.startUs);
      }
    }
  }

  return targets;
}
