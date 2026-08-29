/**
 * Contextual timeline toolbar — Phase 1.4 (product section 4).
 *
 * Pure data, no React. `resolveSelectionKind` classifies the current
 * selection; `TOOLBAR_ITEMS` maps each kind to the actions the timeline's
 * right-click menu shows. The menu renders only what this map returns, so a
 * text element can never grow Split/Volume and a video clip can never grow
 * text-editing — impossible combinations are structurally absent, not
 * disabled.
 *
 * Actions that don't exist yet (Crop, Speed, Replace, Fade, Beat snap) are
 * deliberately NOT listed as disabled stubs: the toolbar shows only what
 * works. Adding one later = one entry here + one icon mapping in Timeline.
 *
 * Filter presets live in the right-hand inspector as an asset-specific
 * section (`panels/FilterSection`) — per-clip look settings belong with the
 * rest of the clip's controls, not on the timeline.
 */

import type { TimelineClip, TrackType } from "@/lib/editor/model/types";

export type SelectionKind = "none" | "video" | "audio" | "caption" | "text";

export type ToolbarActionId =
  | "split"
  | "duplicate"
  | "volume"
  | "edit"
  | "merge-captions"
  | "delete";

/** Classifies the selection for the toolbar. Content type (caption payload,
 *  text overlay) wins over lane type — a caption clip is caption editing no
 *  matter which lane it sits on. */
export function resolveSelectionKind(
  clip: Pick<TimelineClip, "caption" | "overlay" | "assetId"> | null,
  trackType: TrackType | null,
): SelectionKind {
  if (!clip) return "none";
  if (clip.caption) return "caption";
  if (clip.overlay) return "text";
  if (trackType === "caption") return "caption";
  if (trackType === "audio") return "audio";
  if (trackType === "video" && clip.assetId) return "video";
  if (trackType === "hook" || trackType === "cta" || trackType === "text") {
    return "text";
  }
  return "none";
}

export const TOOLBAR_ITEMS: Record<SelectionKind, ToolbarActionId[]> = {
  none: [],
  // Split / Volume only where they make sense; Trim lives on the clip's drag
  // handles (Phase 1.5), not the toolbar.
  video: ["split", "duplicate", "volume", "delete"],
  audio: ["split", "duplicate", "volume", "delete"],
  caption: ["edit", "split", "merge-captions", "duplicate", "delete"],
  // Text elements never get time-based tools: they are positioned/styled, not
  // cut. No Split, no Volume.
  text: ["edit", "duplicate", "delete"],
};