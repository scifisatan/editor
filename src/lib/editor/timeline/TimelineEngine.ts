import type { AspectRatioId, EditorProject, TimelineClip, TimelineTrack, TrackType } from "../model/types";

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
