import type { EditorProject } from "../editor/model/types";
import { findClip } from "../editor/timeline/TimelineEngine";

export type WorkspaceTool = "media" | "text" | "captions" | "overlays" | "music";

export function selectionWorkspace(project: EditorProject, clipId: string | null): WorkspaceTool | null {
  const found = clipId ? findClip(project, clipId) : null;
  if (!found) return null;
  if (found.track.type === "caption") return "captions";
  if (["hook", "cta", "text"].includes(found.track.type)) return "text";
  if (found.track.type === "audio") return "music";
  const asset = project.mediaAssets.find((a) => a.id === found.clip.assetId);
  return asset?.type === "image" || found.track.id !== project.tracks.find((t) => t.type === "video")?.id
    ? "overlays" : "media";
}
