import type { EditorProject } from "../editor/model/types";
import { findClip } from "../editor/timeline/TimelineEngine";

export type WorkspaceTool = "media" | "text" | "music";

/** What the Text tool adds: a headline (at 0), a CTA (at the end), or plain
 *  text (at the playhead, on a `text` lane). */
export type TextKind = "headline" | "cta" | "text";

export function selectionWorkspace(project: EditorProject, clipId: string | null): WorkspaceTool | null {
  const found = clipId ? findClip(project, clipId) : null;
  if (!found) return null;
  // Captions are a section of the Text tool (D-010), so every text-family
  // lane, caption included, edits there.
  if (["caption", "hook", "cta", "text"].includes(found.track.type)) return "text";
  if (found.track.type === "audio") return "music";
  // Overlay clips (images, B-roll lanes) edit in Media too: overlays are
  // imported media placed on a layer, not a separate library.
  return "media";
}
