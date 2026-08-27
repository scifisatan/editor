/**
 * Clip copy / cut / paste / duplicate.
 *
 * A copied selection keeps its internal shape: clips are stored with an offset
 * from the earliest one, so pasting three clips that were 1s apart puts them
 * back 1s apart, anchored at the paste time rather than at their old position.
 */
import type {
  EditorProject,
  TimelineClip,
  TimelineTrack,
  TrackType,
} from "../model/types";
import { addClipToTrackById, addTrack } from "./TimelineOperations";

export interface ClipboardClip {
  /** The clip's payload minus its identity — paste always mints a fresh id. */
  clip: Omit<TimelineClip, "id">;
  /** Distance from the earliest clip in the copied set. */
  offsetUs: number;
  sourceTrackId: string;
  sourceTrackType: TrackType;
}

export interface TimelineClipboard {
  clips: ClipboardClip[];
  /** Total span, so callers can offer "paste after" without re-deriving it. */
  spanUs: number;
}

/** Deep-copies the clip payload. Captions and transforms are nested objects;
 *  a shallow copy would leave the paste sharing state with its original. */
function cloneClipBody(clip: TimelineClip): Omit<TimelineClip, "id"> {
  const body = structuredClone(clip) as Partial<TimelineClip>;
  delete body.id;
  return body as Omit<TimelineClip, "id">;
}

/**
 * Snapshots the given clips. Returns null when none of the ids resolve, so
 * a failed copy leaves any previous clipboard contents intact.
 */
export function copyClips(
  project: Pick<EditorProject, "tracks">,
  clipIds: readonly string[],
): TimelineClipboard | null {
  const wanted = new Set(clipIds);
  const found: Array<{ clip: TimelineClip; track: TimelineTrack }> = [];
  for (const track of project.tracks) {
    for (const clip of track.clips) {
      if (wanted.has(clip.id)) found.push({ clip, track });
    }
  }
  if (found.length === 0) return null;

  const earliest = Math.min(...found.map((f) => f.clip.startUs));
  const latestEnd = Math.max(
    ...found.map((f) => f.clip.startUs + f.clip.durationUs),
  );

  return {
    spanUs: latestEnd - earliest,
    clips: found
      .map((f) => ({
        clip: cloneClipBody(f.clip),
        offsetUs: f.clip.startUs - earliest,
        sourceTrackId: f.track.id,
        sourceTrackType: f.track.type,
      }))
      .sort((a, b) => a.offsetUs - b.offsetUs),
  };
}

/** True when [startUs, startUs+durationUs) touches no clip already on `track`. */
function hasRoom(
  track: TimelineTrack,
  startUs: number,
  durationUs: number,
): boolean {
  const end = startUs + durationUs;
  return !track.clips.some(
    (c) => c.startUs < end && c.startUs + c.durationUs > startUs,
  );
}

/**
 * Picks where a pasted clip lands.
 *
 * Preference order: the lane it was copied from, then any other lane of the
 * same type with room, then a brand-new lane. Overlap is avoided rather than
 * permitted — pasting a clip directly on top of another produces a timeline
 * whose top clip silently wins, which reads as a lost paste.
 */
function resolveTargetTrack(
  draft: EditorProject,
  entry: ClipboardClip,
  startUs: number,
): TimelineTrack {
  const sameType = draft.tracks.filter((t) => t.type === entry.sourceTrackType);
  const original = sameType.find((t) => t.id === entry.sourceTrackId);
  const durationUs = entry.clip.durationUs;

  const candidates = original ? [original, ...sameType.filter((t) => t !== original)] : sameType;
  for (const track of candidates) {
    if (track.locked) continue;
    if (hasRoom(track, startUs, durationUs)) return track;
  }
  return addTrack(draft, entry.sourceTrackType);
}

/**
 * Pastes a clipboard at `atUs`, preserving the relative spacing of the copied
 * clips. Returns the new clip ids so the caller can select them — landing a
 * paste with the pasted clips selected is what makes paste-then-drag work.
 */
export function pasteClips(
  draft: EditorProject,
  clipboard: TimelineClipboard,
  atUs: number,
): string[] {
  const anchor = Math.max(0, Math.round(atUs));
  const ids: string[] = [];
  for (const entry of clipboard.clips) {
    const startUs = anchor + entry.offsetUs;
    const track = resolveTargetTrack(draft, entry, startUs);
    // Cloned per paste, not spread: a spread is shallow, so pasting the same
    // clipboard twice would leave both copies sharing one `transform` and one
    // `caption` object — editing either would silently change the other.
    ids.push(
      addClipToTrackById(draft, track.id, {
        ...structuredClone(entry.clip),
        startUs,
      }),
    );
  }
  return ids;
}
