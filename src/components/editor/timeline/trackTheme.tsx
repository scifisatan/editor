import type { TrackType } from "@/lib/editor/model/types";
import {
  IconCaptions,
  IconFilm,
  IconMegaphone,
  IconMusic,
  IconSpark,
  IconType,
} from "@/components/icons";

/**
 * Single source of truth for track identity — the gutter, the lanes and the
 * clip chrome all read from here so a track's colour and height can never
 * drift between them.
 *
 * Hues are deliberately clear of cobalt: cobalt means "interactive",
 * track colour means "what kind of content this is".
 */
export interface TrackTheme {
  label: string;
  /** Accent hairline + gutter icon colour. */
  color: string;
  /** Lane fill behind clips. */
  fill: string;
  icon: React.ReactNode;
}

/**
 * Height of a collapsed lane: enough for a compressed waveform or filmstrip to
 * still read as "this lane is occupied, here is roughly where", but a fraction
 * of the vertical budget. Once a music bed is placed it is reference material,
 * not a work surface, yet it was costing 32px of a screen that only has room
 * for about three lanes at the minimum split.
 */
export const COLLAPSED_TRACK_HEIGHT = 14;

export const TRACK_THEME: Record<TrackType, TrackTheme> = {
  video: {
    label: "Video",
    color: "var(--track-video)",
    fill: "rgba(142, 163, 196, 0.14)",
    icon: <IconFilm size={13} />,
  },
  caption: {
    label: "Captions",
    color: "var(--track-caption)",
    fill: "rgba(169, 139, 255, 0.16)",
    icon: <IconCaptions size={13} />,
  },
  hook: {
    label: "Hook",
    color: "var(--track-hook)",
    fill: "rgba(255, 176, 32, 0.16)",
    icon: <IconSpark size={13} />,
  },
  cta: {
    label: "CTA",
    color: "var(--track-cta)",
    fill: "rgba(255, 92, 138, 0.16)",
    icon: <IconMegaphone size={13} />,
  },
  text: {
    label: "Text",
    color: "var(--track-text)",
    fill: "rgba(34, 199, 199, 0.16)",
    icon: <IconType size={13} />,
  },
  audio: {
    label: "Audio",
    color: "var(--track-audio)",
    fill: "rgba(55, 211, 153, 0.14)",
    icon: <IconMusic size={13} />,
  },
};

export const TRACK_HEIGHTS: Record<TrackType, number> = {
  video: 56,
  caption: 36,
  hook: 32,
  cta: 32,
  text: 32,
  audio: 42,
};

/**
 * Multi-layer display order: media lanes (video/image stacks) on top,
 * graphics (captions + text overlays) in the middle, audio pinned to the
 * bottom. Within a group, project.tracks array order is preserved — that
 * same order IS the z-order, so what you see is what composites.
 */
export const GROUP_RANK: Record<TrackType, number> = {
  video: 0,
  caption: 1,
  hook: 1,
  cta: 1,
  text: 1,
  audio: 2,
};

export function groupOf(type: TrackType): "media" | "graphics" | "audio" {
  return type === "video" ? "media" : type === "audio" ? "audio" : "graphics";
}

/** Ordinal shown for duplicate-type tracks ("Video", "Video 2", …). */
export function trackOrdinal(all: { id: string; type: TrackType }[], id: string): number {
  const track = all.find((t) => t.id === id);
  if (!track) return 1;
  const sameType = all.filter((t) => t.type === track.type);
  return sameType.findIndex((t) => t.id === id) + 1;
}

export const RULER_HEIGHT = 30;
export const GUTTER_WIDTH = 168;
