import type { AspectRatioId, EditorProject, MediaAsset, TimelineClip, TimelineTrack, TrackType } from "../model/types";

export interface ProjectSummary {
  id: string;
  name: string;
  aspectRatio: AspectRatioId;
  durationUs: number;
  clipCount: number;
  assetCount: number;
  thumbnail?: string;
  createdAt: number;
  updatedAt: number;
}

export interface ActiveClip { clip: TimelineClip; track: TimelineTrack; localTimeUs: number; sourceTimeUs: number }

export const getTracksOfType = (project: { tracks: TimelineTrack[] }, type: TrackType) => project.tracks.filter((t) => t.type === type);
export const getPrimaryTrack = (project: { tracks: TimelineTrack[] }, type: TrackType) => project.tracks.find((t) => t.type === type);
const orderedTracksCache = new WeakMap<TimelineTrack[], { snapshot: TimelineTrack[]; ordered: TimelineTrack[] }>();

export function renderOrderedTracks(tracks: TimelineTrack[]): TimelineTrack[] {
  const cached = orderedTracksCache.get(tracks);
  if (cached && cached.snapshot.length === tracks.length && cached.snapshot.every((t, i) => t === tracks[i])) {
    return cached.ordered;
  }
  const rank = (type: TrackType) => (type === "video" ? 0 : type === "audio" ? 2 : 1);
  const ordered = [...tracks].sort((a, b) => rank(a.type) - rank(b.type));
  orderedTracksCache.set(tracks, { snapshot: [...tracks], ordered });
  return ordered;
}

export function getActiveClips(project: { tracks: TimelineTrack[] }, timeUs: number, include?: TrackType[]): ActiveClip[] {
  const out: ActiveClip[] = [];
  for (const track of renderOrderedTracks(project.tracks)) {
    if ((include && !include.includes(track.type)) || track.type === "audio" || track.hidden) continue;
    for (const clip of track.clips) {
      if (timeUs >= clip.startUs && timeUs < clip.startUs + clip.durationUs) {
        const localTimeUs = timeUs - clip.startUs;
        out.push({ clip, track, localTimeUs, sourceTimeUs: clip.sourceStartUs !== undefined ? clip.sourceStartUs + localTimeUs : timeUs });
      }
    }
  }
  return out;
}

export function findClip(project: { tracks: TimelineTrack[] }, clipId: string): { clip: TimelineClip; track: TimelineTrack } | null {
  for (const track of project.tracks) {
    const clip = track.clips.find((c) => c.id === clipId);
    if (clip) return { clip, track };
  }
  return null;
}

export function projectDurationUs(project: { tracks: TimelineTrack[] }): number {
  let max = 0;
  for (const t of project.tracks) for (const c of t.clips) max = Math.max(max, c.startUs + c.durationUs);
  return max;
}

export function summarizeProject(project: EditorProject): ProjectSummary {
  let clipCount = 0;
  for (const track of project.tracks) clipCount += track.clips.length;
  return {
    id: project.id,
    name: project.name,
    aspectRatio: project.aspectRatio,
    durationUs: projectDurationUs(project),
    clipCount,
    assetCount: project.mediaAssets.length,
    thumbnail: project.thumbnail,
    createdAt: project.createdAt,
    updatedAt: project.updatedAt,
  };
}

/** True when a clip can contribute spoken audio to track-level captions. */
export function clipHasCaptionableAudio(clip: TimelineClip, mediaAssets: MediaAsset[]): boolean {
  if (clip.durationUs <= 0 || (clip.gain ?? 1) <= 0) return false;
  if (!clip.assetId) return true;
  const asset = mediaAssets.find((a) => a.id === clip.assetId);
  if (!asset) return true;
  if (asset.type === "image") return false;
  if (asset.type === "audio") return true;
  return asset.metadata.hasAudio !== false;
}

/** True when a video or audio track contains at least one audible clip. */
export function trackHasCaptionableAudio(track: TimelineTrack, mediaAssets: MediaAsset[]): boolean {
  if (track.type !== "video" && track.type !== "audio") return false;
  return track.clips.some((c) => clipHasCaptionableAudio(c, mediaAssets));
}

/** Video and audio tracks eligible as a caption source (video tracks first, in timeline order). */
export function getCaptionSourceTracks(project: Pick<EditorProject, "tracks" | "mediaAssets">): TimelineTrack[] {
  const videos: TimelineTrack[] = [];
  const audios: TimelineTrack[] = [];
  for (const track of project.tracks) {
    if (!trackHasCaptionableAudio(track, project.mediaAssets)) continue;
    if (track.type === "video") videos.push(track);
    else audios.push(track);
  }
  return [...videos, ...audios];
}

/**
 * Picks the best default track to caption:
 * 1. The previously captioned track if still eligible and unmuted.
 * 2. The first unmuted video track with audio (typically Main).
 * 3. The first unmuted audio track (e.g. voiceover over silent footage).
 * 4. Otherwise the first eligible track even if muted, or null if none.
 */
export function defaultCaptionSourceTrackId(
  project: Pick<EditorProject, "tracks" | "mediaAssets" | "captionSourceTrackId">,
): string | null {
  const tracks = getCaptionSourceTracks(project);
  if (tracks.length === 0) return null;
  if (project.captionSourceTrackId) {
    const remembered = tracks.find((t) => t.id === project.captionSourceTrackId && !t.muted);
    if (remembered) return remembered.id;
  }
  const firstUnmuted = tracks.find((t) => !t.muted);
  return (firstUnmuted ?? tracks[0]).id;
}

/** Visible captions still holding placeholder text that would ship in an export. */
export function countSampleCaptions(project: EditorProject): number {
  return project.tracks
    .filter((t) => t.type === "caption" && !t.hidden)
    .reduce((n, t) => n + t.clips.filter((c) => c.caption?.sample).length, 0);
}
