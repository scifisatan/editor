/**
 * TimelineEngine — pure query functions over EditorProject.
 * No React, no DOM. Used by both the UI and the export pipeline.
 */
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

export interface ActiveClip {
  clip: TimelineClip;
  track: TimelineTrack;
  /** Local time within the clip, in us (0..clip.durationUs). */
  localTimeUs: number;
  /** Corresponding time in the source media (us), when applicable. */
  sourceTimeUs: number;
}

export function getTracksOfType(project: { tracks: TimelineTrack[] }, type: TrackType): TimelineTrack[] {
  return project.tracks.filter((t) => t.type === type);
}

/** First track of a given type, used for single-lane operations. */
export function getPrimaryTrack(project: { tracks: TimelineTrack[] }, type: TrackType): TimelineTrack | undefined {
  return project.tracks.find((t) => t.type === type);
}

/** All clips active at `timeUs`, in render order (track order).
 *
 *  Z-ORDER RULE: within the array, video tracks paint first (bottom) and
 *  graphics tracks (caption/hook/cta/text) paint after (top); each group
 *  keeps the project's track-array order. Hidden tracks are skipped — they
 *  are visually absent but their audio still plays. */
export function getActiveClips(
  project: { tracks: TimelineTrack[] },
  timeUs: number,
  include?: TrackType[],
): ActiveClip[] {
  const out: ActiveClip[] = [];
  for (const track of renderOrderedTracks(project.tracks)) {
    if (include && !include.includes(track.type)) continue;
    if (track.type === "audio") continue; // audio is not rendered
    if (track.hidden) continue; // hidden lanes don't paint
    for (const clip of track.clips) {
      if (timeUs >= clip.startUs && timeUs < clip.startUs + clip.durationUs) {
        const local = timeUs - clip.startUs;
        out.push({
          clip,
          track,
          localTimeUs: local,
          sourceTimeUs:
            clip.sourceStartUs !== undefined ? clip.sourceStartUs + local : timeUs,
        });
      }
    }
  }
  return out;
}

const orderedTracksCache = new WeakMap<
  TimelineTrack[],
  { snapshot: TimelineTrack[]; ordered: TimelineTrack[] }
>();

/** Visual paint order: media (video/image) layers bottom, graphics layers
 *  (captions + text overlays) top. Array order within each group is kept.
 *  The compositor and any future renderer must agree on this. */
export function renderOrderedTracks(tracks: TimelineTrack[]): TimelineTrack[] {
  const cached = orderedTracksCache.get(tracks);
  if (
    cached &&
    cached.snapshot.length === tracks.length &&
    cached.snapshot.every((t, i) => t === tracks[i])
  ) {
    return cached.ordered;
  }
  const rank = (type: TrackType): number =>
    type === "video" ? 0 : type === "audio" ? 2 : 1;
  const ordered = [...tracks].sort((a, b) => rank(a.type) - rank(b.type));
  orderedTracksCache.set(tracks, { snapshot: [...tracks], ordered });
  return ordered;
}

export function findClip(project: { tracks: TimelineTrack[] }, clipId: string):
  | { clip: TimelineClip; track: TimelineTrack }
  | null {
  for (const track of project.tracks) {
    const clip = track.clips.find((c) => c.id === clipId);
    if (clip) return { clip, track };
  }
  return null;
}

export function projectDurationUs(project: { tracks: TimelineTrack[] }): number {
  let max = 0;
  for (const track of project.tracks) {
    for (const clip of track.clips) {
      max = Math.max(max, clip.startUs + clip.durationUs);
    }
  }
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
