/**
 * Project-complexity model — attached to every major telemetry event so
 * performance and failures can be correlated with project size
 * (e.g. "scrubbing degrades above 10 layers", "exports fail with 8+ 4K videos").
 */
import type { EditorProject } from "../editor/model/types";
import { projectDurationUs } from "../editor/timeline/TimelineEngine";

export interface ProjectComplexity {
  timeline_duration_ms: number;
  total_assets: number;
  video_assets: number;
  image_assets: number;
  audio_assets: number;
  total_assets_size_bytes: number;
  /** Tracks (lanes) that actually contain clips. */
  layers: number;
  clip_count: number;
  caption_count: number;
  overlay_count: number;
  transition_count: number;
  /** Clips carrying a filter preset. */
  filter_count: number;
  max_video_resolution: string | null;
  fps: number;
}

export function getProjectComplexity(project: EditorProject): ProjectComplexity {
  const assetsByType = { video: 0, image: 0, audio: 0 };
  let totalSizeBytes = 0;
  let maxPixels = 0;
  for (const asset of project.mediaAssets) {
    assetsByType[asset.type] += 1;
    totalSizeBytes += asset.sizeBytes;
    if (asset.metadata.width && asset.metadata.height) {
      maxPixels = Math.max(maxPixels, asset.metadata.width * asset.metadata.height);
    }
  }

  let clipCount = 0;
  let captionCount = 0;
  let overlayCount = 0;
  let transitionCount = 0;
  let filterCount = 0;
  let layers = 0;
  for (const track of project.tracks) {
    if (track.clips.length > 0) layers += 1;
    for (const clip of track.clips) {
      clipCount += 1;
      if (clip.caption) captionCount += 1;
      if (clip.overlay) overlayCount += 1;
      if (clip.filterId) filterCount += 1;
    }
    transitionCount += track.transitions?.length ?? 0;
  }

  return {
    timeline_duration_ms: Math.round(projectDurationUs(project) / 1000),
    total_assets: project.mediaAssets.length,
    video_assets: assetsByType.video,
    image_assets: assetsByType.image,
    audio_assets: assetsByType.audio,
    total_assets_size_bytes: totalSizeBytes,
    layers,
    clip_count: clipCount,
    caption_count: captionCount,
    overlay_count: overlayCount,
    transition_count: transitionCount,
    filter_count: filterCount,
    max_video_resolution: resolutionLabel(maxPixels),
    fps: project.canvas.fps,
  };
}

function resolutionLabel(pixels: number): string | null {
  if (pixels === 0) return null;
  if (pixels >= 3840 * 2160) return "4K";
  if (pixels >= 2560 * 1440) return "1440p";
  if (pixels >= 1920 * 1080) return "1080p";
  if (pixels >= 1280 * 720) return "720p";
  return "<720p";
}
