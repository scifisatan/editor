/**
 * TimelineEngine — pure query functions over EditorProject.
 * No React, no DOM. Used by both the UI and the export pipeline.
 */
import type { TimelineClip, TimelineTrack, TrackType } from "../model/types";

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

/** All clips active at `timeUs`, in render order (track order). */
export function getActiveClips(
  project: { tracks: TimelineTrack[] },
  timeUs: number,
  include?: TrackType[],
): ActiveClip[] {
  const out: ActiveClip[] = [];
  for (const track of project.tracks) {
    if (include && !include.includes(track.type)) continue;
    if (track.type === "audio") continue; // audio is not rendered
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
