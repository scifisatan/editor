import type {
  CaptionStyle,
  EditorProject,
  TimelineTrack,
  AspectRatioId,
  CanvasConfig,
} from "./types";

export const CANVAS_PRESETS: Record<
  AspectRatioId,
  { width: number; height: number; label: string }
> = {
  "9:16": { width: 1080, height: 1920, label: "Vertical 9:16" },
  "1:1": { width: 1080, height: 1080, label: "Square 1:1" },
  "16:9": { width: 1920, height: 1080, label: "Landscape 16:9" },
};

export const DEFAULT_FPS = 30;

export function makeCanvas(aspect: AspectRatioId, fps = DEFAULT_FPS): CanvasConfig {
  const p = CANVAS_PRESETS[aspect];
  return { width: p.width, height: p.height, fps, backgroundColor: "#000000" };
}

export function uid(prefix = ""): string {
  return `${prefix}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
}

/** Default timeline duration for a still image clip (5s). Still images have
 *  no intrinsic length; the user extends them by trimming. */
export const DEFAULT_IMAGE_DURATION_US = 5_000_000;

/** Seconds <-> microseconds helpers (boundary conversions only). */
export const US = 1_000_000;

export function secondsToUs(s: number): number {
  return Math.round(s * US);
}

export function usToSeconds(us: number): number {
  return us / US;
}

export function formatTimecode(us: number, showMs = true): string {
  const totalSeconds = Math.floor(us / US);
  const m = Math.floor(totalSeconds / 60);
  const s = totalSeconds % 60;
  if (!showMs) return `${m}:${String(s).padStart(2, "0")}`;
  const ms = Math.floor((us % US) / 1000);
  return `${m}:${String(s).padStart(2, "0")}.${String(ms).padStart(3, "0")}`;
}

// ---------------------------------------------------------------------------
// Caption style presets
// ---------------------------------------------------------------------------

const BASE_FONT = "'Inter', 'Helvetica Neue', Arial, sans-serif";

export function createCaptionPresets(): CaptionStyle[] {
  return [
    {
      id: "minimal",
      name: "Minimal",
      fontFamily: BASE_FONT,
      fontSize: 0.042,
      fontWeight: 500,
      color: "#FFFFFF",
      textTransform: "none",
      animation: "fade",
    },
    {
      id: "bold",
      name: "Bold",
      fontFamily: BASE_FONT,
      fontSize: 0.058,
      fontWeight: 800,
      color: "#FFFFFF",
      strokeColor: "#000000",
      strokeWidth: 6,
      textTransform: "uppercase",
      animation: "none",
    },
    {
      id: "highlight",
      name: "Highlight",
      fontFamily: BASE_FONT,
      fontSize: 0.052,
      fontWeight: 700,
      color: "#E5E5EA",
      strokeColor: "#000000",
      strokeWidth: 5,
      textTransform: "uppercase",
      animation: "highlight",
      activeWord: { color: "#FFD60A" },
    },
    {
      id: "box",
      name: "Box",
      fontFamily: BASE_FONT,
      fontSize: 0.04,
      fontWeight: 600,
      color: "#FFFFFF",
      backgroundColor: "#111114EE",
      backgroundCornerRadius: 18,
      backgroundPadding: { x: 28, y: 16 },
      animation: "none",
    },
    {
      id: "karaoke",
      name: "Karaoke",
      fontFamily: BASE_FONT,
      fontSize: 0.05,
      fontWeight: 800,
      color: "#FFFFFFAA",
      strokeColor: "#000000",
      strokeWidth: 5,
      textTransform: "uppercase",
      animation: "karaoke",
      activeWord: { color: "#00E5A0" },
    },
    {
      id: "pop",
      name: "Pop",
      fontFamily: BASE_FONT,
      fontSize: 0.048,
      fontWeight: 800,
      color: "#FFFFFF",
      strokeColor: "#000000",
      strokeWidth: 6,
      textTransform: "none",
      animation: "pop",
      activeWord: { scale: 1.12, color: "#FF7AB6" },
    },
    {
      id: "hormozi",
      name: "Hormozi",
      fontFamily: "'Arial Black', Impact, sans-serif",
      fontSize: 0.062,
      fontWeight: 900,
      color: "#FFE81A",
      strokeColor: "#000000",
      strokeWidth: 8,
      textTransform: "uppercase",
      animation: "highlight",
      activeWord: { color: "#FFFFFF", scale: 1.08 },
    },
  ];
}

// ---------------------------------------------------------------------------
// Project factory
// ---------------------------------------------------------------------------

export interface NewTrackSpec {
  type: TimelineTrack["type"];
  name: string;
}

export function defaultTracks(): TimelineTrack[] {
  return [
    { id: uid("trk-"), type: "hook", name: "Hook", clips: [] },
    { id: uid("trk-"), type: "cta", name: "CTA", clips: [] },
    { id: uid("trk-"), type: "caption", name: "Captions", clips: [] },
    { id: uid("trk-"), type: "video", name: "Main", clips: [] },
    { id: uid("trk-"), type: "audio", name: "Music", clips: [] },
  ];
}

export function createEmptyProject(
  name = "Untitled project",
  aspectRatio: AspectRatioId = "9:16",
): EditorProject {
  return {
    id: uid("proj-"),
    name,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    canvas: makeCanvas(aspectRatio),
    aspectRatio,
    tracks: defaultTracks(),
    mediaAssets: [],
    captionStyleId: "hormozi",
    captionStyles: createCaptionPresets(),
  };
}
