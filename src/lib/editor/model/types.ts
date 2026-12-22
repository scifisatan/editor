export type TrackType = "video" | "audio" | "caption" | "text" | "hook" | "cta";
export type AspectRatioId = "9:16" | "1:1" | "16:9";
export type CaptionVerticalAnchor = "top" | "center" | "bottom" | "custom";
export type TransitionType = "crossfade" | "fade-black" | "slide-left" | "wipe";
export type CaptionAnimation = "none" | "fade" | "pop" | "karaoke" | "highlight" | "progressive";
export type TextAnimation = "none" | "fade-in" | "slide-up" | "pop-in";

export interface CanvasConfig { width: number; height: number; fps: number; backgroundColor: string }
export interface NormalizedPosition { x: number; y: number }
export interface ClipTransform { x: number; y: number; scaleX: number; scaleY: number; rotation: number; opacity: number }
export interface ClipFilters { brightness?: number; contrast?: number; saturation?: number; blurPx?: number; hueRotateDeg?: number; grayscale?: number; sepia?: number }
export interface TimelineTransition { id: string; type: TransitionType; durationUs: number; afterClipId: string }

export const DEFAULT_FILTERS_NEUTRAL: ClipFilters = { brightness: 1, contrast: 1, saturation: 1, blurPx: 0, hueRotateDeg: 0, grayscale: 0, sepia: 0 };
export const DEFAULT_TRANSFORM: ClipTransform = { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0, opacity: 1 };

export interface CaptionStyle {
  id: string; name: string; fontFamily: string; fontSize: number; fontWeight: number; color: string;
  backgroundColor?: string; backgroundCornerRadius?: number; backgroundPadding?: { x: number; y: number };
  strokeColor?: string; strokeWidth?: number; textTransform?: "none" | "uppercase"; letterSpacing?: number;
  positionY?: number; animation?: CaptionAnimation;
  activeWord?: { color?: string; backgroundColor?: string; scale?: number };
}

export interface TextStyle {
  fontFamily: string; fontSize: number; fontWeight: number; color: string;
  backgroundColor?: string; strokeColor?: string; strokeWidth?: number; textAlign: "left" | "center" | "right";
}

export interface TextOverlayData { text: string; position: NormalizedPosition; style: TextStyle; animation?: TextAnimation; maxWidth?: number }
export interface CaptionWord { text: string; startUs: number; endUs: number }
export interface CaptionClipPayload {
  text: string; words: CaptionWord[];
  /** Placeholder text from a sample provider, not words from the user's audio. Cleared once edited. */
  sample?: boolean;
}

export interface TimelineClip {
  id: string; startUs: number; durationUs: number;
  sourceStartUs?: number; sourceDurationUs?: number; assetId?: string;
  gain?: number; transform?: ClipTransform; filterId?: string; filterIntensity?: number;
  caption?: CaptionClipPayload; overlay?: TextOverlayData;
}

export interface TimelineTrack {
  id: string; type: TrackType; name: string; clips: TimelineClip[];
  muted?: boolean; hidden?: boolean; locked?: boolean; transitions?: TimelineTransition[];
}

export interface MediaAssetMetadata { durationUs: number; width?: number; height?: number; codec?: string; fps?: number; audioCodec?: string; hasAudio: boolean; rotation?: number }
export interface MediaAsset { id: string; name: string; type: "video" | "audio" | "image"; mimeType: string; sizeBytes: number; metadata: MediaAssetMetadata }
export interface TranscriptWord { text: string; startUs: number; endUs: number }
export interface TranscriptSegment { id: string; startUs: number; endUs: number; text: string; words?: TranscriptWord[] }
export interface Transcript { language?: string; segments: TranscriptSegment[] }

export interface EditorProject {
  id: string; name: string; createdAt: number; updatedAt: number;
  thumbnail?: string;
  canvas: CanvasConfig; aspectRatio: AspectRatioId; tracks: TimelineTrack[];
  mediaAssets: MediaAsset[]; captionStyleId: string; captionStyles: CaptionStyle[];
  /** Track ID last used to generate captions (video or audio lane). */
  captionSourceTrackId?: string;
}
