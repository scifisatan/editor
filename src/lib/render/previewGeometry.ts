/**
 * Preview geometry — the single source of truth for how a clip's composited
 * rect maps onto the preview stage, plus pointer hit-testing against it.
 *
 * The math MUST mirror Compositor.drawMediaLayer:
 *   center at (W/2 + x·W, H/2 + y·H) → rotate → uniform cover·scale.
 * TransformGizmo and preview click-to-select both consume these helpers; if
 * the compositor's layer math changes, this changes with it.
 */
import type { EditorProject, TimelineClip } from "../editor/model/types";
import { DEFAULT_TRANSFORM } from "../editor/model/types";
import { getActiveClips } from "../editor/timeline/TimelineEngine";

export interface StageSize {
  width: number;
  height: number;
}

export interface ClipStageRect {
  clipId: string;
  left: number;
  top: number;
  width: number;
  height: number;
  rotation: number;
  centerX: number;
  centerY: number;
}

/**
 * On-stage rect for a media clip, in stage pixels. Returns null when the
 * clip has no resolvable asset dimensions (nothing visible to grab).
 */
export function getClipStageRect(
  clip: TimelineClip,
  project: EditorProject,
  stage: StageSize,
): ClipStageRect | null {
  const asset = clip.assetId
    ? project.mediaAssets.find((a) => a.id === clip.assetId)
    : undefined;
  const bw = asset?.metadata.width;
  const bh = asset?.metadata.height;
  if (!bw || !bh || stage.width <= 0 || stage.height <= 0) return null;

  const { width: W, height: H } = project.canvas;
  const t = { ...DEFAULT_TRANSFORM, ...clip.transform };

  // Compositor geometry, in canvas units → stage px.
  const coverScale = Math.max(W / bw, H / bh);
  const scale = stage.width / W; // stage px per canvas px (aspect-locked)
  const dispW = bw * coverScale * t.scaleX * scale;
  const dispH = bh * coverScale * t.scaleY * scale;
  const cx = (W / 2 + t.x * W) * scale;
  const cy = (H / 2 + t.y * H) * scale;

  return {
    clipId: clip.id,
    left: cx - dispW / 2,
    top: cy - dispH / 2,
    width: dispW,
    height: dispH,
    rotation: t.rotation,
    centerX: cx,
    centerY: cy,
  };
}

/**
 * Topmost media clip whose composited rect contains the stage point, or
 * null. Walks active video clips in REVERSE render order (last painted =
 * topmost wins) and inverse-rotates the point into each clip's unrotated
 * space, so rotated clips hit-test exactly where they appear.
 *
 * Coordinates are stage-local pixels (e.g. clientX - canvasRect.left).
 */
export function hitTestMediaClipAtPoint(
  project: EditorProject,
  playheadUs: number,
  stage: StageSize,
  px: number,
  py: number,
): string | null {
  const active = getActiveClips(project, playheadUs, ["video"]);
  for (let i = active.length - 1; i >= 0; i--) {
    const item = active[i];
    if (!item.clip.assetId) continue;
    const rect = getClipStageRect(item.clip, project, stage);
    if (!rect) continue;

    // Inverse-rotate the point around the clip center into clip space.
    const rad = (-rect.rotation * Math.PI) / 180;
    const dx = px - rect.centerX;
    const dy = py - rect.centerY;
    const lx = dx * Math.cos(rad) - dy * Math.sin(rad);
    const ly = dx * Math.sin(rad) + dy * Math.cos(rad);

    if (Math.abs(lx) <= rect.width / 2 && Math.abs(ly) <= rect.height / 2) {
      return rect.clipId;
    }
  }
  return null;
}