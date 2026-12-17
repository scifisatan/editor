import type { EditorProject, TimelineClip } from "../editor/model/types";
import { DEFAULT_TRANSFORM } from "../editor/model/types";
import { getActiveClips } from "../editor/timeline/TimelineEngine";

export interface StageSize { width: number; height: number }
export interface ClipStageRect { clipId: string; left: number; top: number; width: number; height: number; rotation: number; centerX: number; centerY: number }

export function getClipStageRect(clip: TimelineClip, project: EditorProject, stage: StageSize): ClipStageRect | null {
  const asset = clip.assetId ? project.mediaAssets.find((a) => a.id === clip.assetId) : undefined;
  const bw = asset?.metadata.width, bh = asset?.metadata.height;
  if (!bw || !bh || stage.width <= 0 || stage.height <= 0) return null;
  const { width: W, height: H } = project.canvas;
  const t = { ...DEFAULT_TRANSFORM, ...clip.transform };
  const cover = Math.max(W / bw, H / bh);
  const scale = stage.width / W;
  const width = bw * cover * t.scaleX * scale;
  const height = bh * cover * t.scaleY * scale;
  const centerX = (W / 2 + t.x * W) * scale;
  const centerY = (H / 2 + t.y * H) * scale;
  return { clipId: clip.id, left: centerX - width / 2, top: centerY - height / 2, width, height, rotation: t.rotation, centerX, centerY };
}

export function hitTestMediaClipAtPoint(project: EditorProject, playheadUs: number, stage: StageSize, px: number, py: number): string | null {
  const active = getActiveClips(project, playheadUs, ["video"]);
  for (let i = active.length - 1; i >= 0; i--) {
    const item = active[i];
    if (!item.clip.assetId) continue;
    const rect = getClipStageRect(item.clip, project, stage);
    if (!rect) continue;
    const rad = (-rect.rotation * Math.PI) / 180;
    const dx = px - rect.centerX, dy = py - rect.centerY;
    const lx = dx * Math.cos(rad) - dy * Math.sin(rad);
    const ly = dx * Math.sin(rad) + dy * Math.cos(rad);
    if (Math.abs(lx) <= rect.width / 2 && Math.abs(ly) <= rect.height / 2) return rect.clipId;
  }
  return null;
}
