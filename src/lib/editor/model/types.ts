/**
 * Editor domain model.
 *
 * All timeline timing uses integer microseconds (us) as the authoritative unit.
 * Never store floating-point seconds in the project model — convert at the
 * media-layer boundary only.
 */

export type TrackType = "video" | "audio" | "caption" | "text" | "hook" | "cta";

export type AspectRatioId = "9:16" | "1:1" | "16:9";

export interface CanvasConfig {
  width: number;
  height: number;
  fps: number;
  backgroundColor: string;
}

/** Normalized canvas coordinates, independent of resolution. */
export interface NormalizedPosition {
  /** 0..1 horizontal center */
  x: number;
  /** 0..1 vertical center */
  y: number;
}

export type CaptionVerticalAnchor = "top" | "center" | "bottom" | "custom";

export interface ClipTransform {
  x: number; // normalized offset (-1..1 of canvas size)
  y: number;
  scaleX: number;
  scaleY: number;
  rotation: number; // degrees
  opacity: number; // 0..1
}

/**
 * Per-clip color/blur adjustments. Rendered by the compositor as a CSS
 * filter string (GPU-accelerated in Chromium, works on OffscreenCanvas in
 * the export worker). Omitted/neutral fields are skipped so the common
 * "no filters" case costs nothing.
 */
export interface ClipFilters {
  /** Multiplier, 1 = neutral (0..2). */
  brightness?: number;
  /** Multiplier, 1 = neutral (0..2). */
  contrast?: number;
  /** Multiplier, 1 = neutral (0..2). */
  saturation?: number;
  /** Blur radius as a fraction of canvas height (0..0.1) — resolution-independent. */
  blurPx?: number;
  /** Hue rotation in degrees (-180..180). */
  hueRotateDeg?: number;
  /** Desaturation amount (0..1). */
  grayscale?: number;
  /** Sepia amount (0..1). */
  sepia?: number;
}

/** All-neutral filters — the baseline presets blend from at low intensity. */
export const DEFAULT_FILTERS_NEUTRAL: ClipFilters = {
  brightness: 1,
  contrast: 1,
  saturation: 1,
  blurPx: 0,
  hueRotateDeg: 0,
  grayscale: 0,
  sepia: 0,
};

export type TransitionType =
  | "crossfade"
  | "fade-black"
  | "slide-left"
  | "wipe";

/**
 * A transition is an object that sits BETWEEN two adjacent clips on a track:
 * it blends the END of the outgoing clip (`afterClipId`, which keeps playing
 * through the window) with the START of the clip that follows it.
 */
export interface TimelineTransition {
  id: string;
  type: TransitionType;
  /** Total blend window in µs, measured from the incoming clip's start. */
  durationUs: number;
  /** The clip BEFORE the junction on its track. */
  afterClipId: string;
}

export const DEFAULT_TRANSFORM: ClipTransform = {
  x: 0,
  y: 0,
  scaleX: 1,
  scaleY: 1,
  rotation: 0,
  opacity: 1,
};

export type CaptionAnimation =
  | "none"
  | "fade"
  | "pop"
  | "karaoke"
  | "highlight"
  | "progressive";

export interface CaptionStyle {
  id: string;
  name: string;

  fontFamily: string;
  fontSize: number; // fraction of canvas height
  fontWeight: number;

  color: string;
  backgroundColor?: string;
  backgroundCornerRadius?: number;
  backgroundPadding?: { x: number; y: number };

  strokeColor?: string;
  strokeWidth?: number;

  textTransform?: "none" | "uppercase";
  letterSpacing?: number;

  /** Vertical anchor as a fraction of canvas height (0 top → 1 bottom). */
  positionY?: number;

  animation?: CaptionAnimation;

  activeWord?: {
    color?: string;
    backgroundColor?: string;
    scale?: number;
  };
}

export interface TextStyle {
  fontFamily: string;
  fontSize: number; // fraction of canvas height
  fontWeight: number;
  color: string;
  backgroundColor?: string;
  strokeColor?: string;
  strokeWidth?: number;
  textAlign: "left" | "center" | "right";
}

export type TextAnimation = "none" | "fade-in" | "slide-up" | "pop-in";

export interface TextOverlayData {
  text: string;
  position: NormalizedPosition;
  style: TextStyle;
  animation?: TextAnimation;
  maxWidth?: number; // fraction of canvas width
}

export interface CaptionClipPayload {
  text: string;
  words: CaptionWord[];
}

export interface CaptionWord {
  text: string;
  /** CLIP-RELATIVE: offset from the owning clip's startUs. The renderer
   *  highlights against the clip's local time, so moving/trimming the clip
   *  keeps highlighting in sync. */
  startUs: number;
  endUs: number;
}

export interface TimelineClip {
  id: string;
  startUs: number;
  durationUs: number;

  /** Offset into the source asset where playback starts (video/audio). */
  sourceStartUs?: number;
  sourceDurationUs?: number;

  assetId?: string;

  /** Linear gain for audio playback (1 = unity, 0 = silent). */
  gain?: number;

  transform?: ClipTransform;

  /** Camera-style filter preset applied to this clip's frames (registry in
   *  render/filterPresets.ts). Absent = no filter. */
  filterId?: string;
  /** Preset strength 0..1 (1 = full preset look). */
  filterIntensity?: number;

  caption?: CaptionClipPayload;
  overlay?: TextOverlayData;
}

export interface TimelineTrack {
  id: string;
  type: TrackType;
  name: string;
  clips: TimelineClip[];

  /** Audio participation — muted tracks are excluded from the mix. */
  muted?: boolean;
  /** Visual participation — hidden tracks are skipped by the compositor. */
  hidden?: boolean;
  /** Locked tracks reject clip drag/trim interactions in the UI. */
  locked?: boolean;

  /** Transitions sitting between adjacent clips on this lane. Render-time
   *  tolerant: a transition whose clips no longer exist is ignored. */
  transitions?: TimelineTransition[];
}

export interface MediaAssetMetadata {
  durationUs: number;
  width?: number;
  height?: number;
  codec?: string;
  fps?: number;
  audioCodec?: string;
  hasAudio: boolean;
  rotation?: number;
}

export interface MediaAsset {
  id: string;
  name: string;
  type: "video" | "audio" | "image";
  mimeType: string;
  sizeBytes: number;
  metadata: MediaAssetMetadata;
}

export interface TranscriptWord {
  text: string;
  startUs: number;
  endUs: number;
}

export interface TranscriptSegment {
  id: string;
  startUs: number;
  endUs: number;
  text: string;
  words?: TranscriptWord[];
}

export interface Transcript {
  language?: string;
  segments: TranscriptSegment[];
}

/** The full persistent editor project. */
export interface EditorProject {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;

  /** Optional poster thumbnail data URL (captured from first visual asset). */
  thumbnail?: string;

  canvas: CanvasConfig;
  aspectRatio: AspectRatioId;

  tracks: TimelineTrack[];

  mediaAssets: MediaAsset[];

  captionStyleId: string;
  captionStyles: CaptionStyle[];
}
