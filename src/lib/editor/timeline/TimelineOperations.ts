/**
 * Pure timeline mutation operations. Every function takes a *draft* project
 * (already cloned) and mutates it in place; callers are responsible for
 * cloning and history bookkeeping.
 */
import type { EditorProject, TimelineClip, TimelineTrack } from "../model/types";
import { uid } from "../model/defaults";
import { findClip } from "./TimelineEngine";

export const MIN_CLIP_DURATION_US = 100_000; // 0.1s

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/**
 * First start at/after `preferredUs` where a clip of `durationUs` fits on a
 * lane holding `clips` without overlapping anything. Used by asset insertion
 * so "add at the playhead" degrades to "next free gap" and finally to
 * "append at the end" instead of silently stacking clips.
 */
export function findFreeStartUs(
  clips: TimelineClip[],
  preferredUs: number,
  durationUs: number,
): number {
  const sorted = [...clips].sort((a, b) => a.startUs - b.startUs);
  let cursor = Math.max(0, Math.round(preferredUs));
  for (const c of sorted) {
    if (cursor + durationUs <= c.startUs) break; // free gap before this clip
    const end = c.startUs + c.durationUs;
    if (end > cursor) cursor = end; // overlaps the cursor — push past it
  }
  return cursor;
}

/** True when a clip can occupy the interval without sharing time with another
 * clip on the same lane. Touching edges is allowed: [0, 1s) and [1s, 2s)
 * are consecutive clips, not an overlap. */
export function hasRoomOnTrack(
  clips: TimelineClip[],
  startUs: number,
  durationUs: number,
  excludingClipId?: string,
): boolean {
  const endUs = startUs + durationUs;
  return !clips.some(
    (clip) =>
      clip.id !== excludingClipId &&
      clip.startUs < endUs &&
      clip.startUs + clip.durationUs > startUs,
  );
}

/**
 * Finds the closest valid position for an existing clip on its lane.
 *
 * Unlike `findFreeStartUs`, which deliberately places new media at or after
 * its requested point, this is used for drag moves: a clip dragged into a
 * neighbour stops at the closest exposed edge instead of stacking on it.
 */
export function findClosestFreeStartUs(
  clips: TimelineClip[],
  preferredUs: number,
  durationUs: number,
  excludingClipId?: string,
): number {
  const desiredUs = Math.max(0, Math.round(preferredUs));
  if (hasRoomOnTrack(clips, desiredUs, durationUs, excludingClipId)) {
    return desiredUs;
  }

  // Any boundary of an existing clip is the only place the closest valid
  // interval can begin. Filter the candidates so a busy adjacent lane cannot
  // accidentally turn a move into another overlap.
  const candidates = [0];
  for (const clip of clips) {
    if (clip.id === excludingClipId) continue;
    candidates.push(
      Math.max(0, clip.startUs - durationUs),
      clip.startUs + clip.durationUs,
    );
  }
  const valid = candidates.filter((startUs) =>
    hasRoomOnTrack(clips, startUs, durationUs, excludingClipId),
  );
  if (valid.length === 0) return desiredUs; // Defensive: malformed lane.

  return valid.reduce((best, candidate) => {
    const distance = Math.abs(candidate - desiredUs);
    const bestDistance = Math.abs(best - desiredUs);
    // Prefer the later edge on a tie, matching the left-to-right timeline
    // flow and the behaviour of new-clip insertion.
    return distance < bestDistance || (distance === bestDistance && candidate > best)
      ? candidate
      : best;
  });
}

/**
 * The offset a whole selection can actually take, given the one it was asked
 * for.
 *
 * A multi-clip drag is a RIGID translation: every selected clip moves by the
 * same amount or none of them do. Moving them one at a time through
 * `findClosestFreeStartUs` would let some land and others get corrected
 * elsewhere, silently changing the spacing the selection was made to preserve
 * — which is worse than refusing the move.
 *
 * So the result is the desired delta clamped to the least room any member has
 * in that direction: the gap to its nearest UNSELECTED neighbour on its own
 * lane, or the origin when moving left. Selected clips are not obstacles to
 * each other — they are not moving relative to one another.
 */
export function resolveGroupMoveUs(
  project: EditorProject,
  clipIds: Iterable<string>,
  desiredDeltaUs: number,
): number {
  const moving = new Set(clipIds);
  if (moving.size === 0 || desiredDeltaUs === 0) return 0;
  const forward = desiredDeltaUs > 0;

  let room = Infinity; // magnitude, not signed
  for (const track of project.tracks) {
    const selected = track.clips.filter((c) => moving.has(c.id));
    if (selected.length === 0) continue;
    const others = track.clips.filter((c) => !moving.has(c.id));

    for (const clip of selected) {
      const startUs = clip.startUs;
      const endUs = clip.startUs + clip.durationUs;
      if (forward) {
        for (const other of others) {
          if (other.startUs >= endUs) {
            room = Math.min(room, other.startUs - endUs);
          }
        }
      } else {
        // The timeline origin is always the last obstacle to the left.
        room = Math.min(room, startUs);
        for (const other of others) {
          const otherEndUs = other.startUs + other.durationUs;
          if (otherEndUs <= startUs) {
            room = Math.min(room, startUs - otherEndUs);
          }
        }
      }
    }
  }

  const magnitude = Math.min(Math.abs(desiredDeltaUs), room);
  return forward ? magnitude : -magnitude;
}

// ---------------------------------------------------------------------------
// Predicates (H3): validate BEFORE executing so failed operations never
// reach execute() — the old execute-then-undo rollback destroyed the redo
// stack, since execute() clears `future` unconditionally.
// ---------------------------------------------------------------------------

export function canSplitAt(project: EditorProject, clipId: string, atUs: number): boolean {
  const found = findClip(project, clipId);
  if (!found) return false;
  const offset = atUs - found.clip.startUs;
  return offset > 0 && offset < found.clip.durationUs;
}

export function canMergeCaptions(project: EditorProject, clipAId: string, clipBId: string): boolean {
  const a = findClip(project, clipAId);
  const b = findClip(project, clipBId);
  if (!a || !b || !a.clip.caption || !b.clip.caption) return false;
  if (a.track.id !== b.track.id) return false;
  const [first, second] =
    a.clip.startUs <= b.clip.startUs ? [a.clip, b.clip] : [b.clip, a.clip];
  return second.startUs - (first.startUs + first.durationUs) <= 300_000;
}

export function moveClip(project: EditorProject, clipId: string, newStartUs: number): void {
  const found = findClip(project, clipId);
  if (!found) return;
  found.clip.startUs = findClosestFreeStartUs(
    found.track.clips,
    newStartUs,
    found.clip.durationUs,
    found.clip.id,
  );
}

export function trimClip(
  project: EditorProject,
  clipId: string,
  opts: { newStartUs?: number; newDurationUs?: number },
): void {
  const found = findClip(project, clipId);
  if (!found) return;
  const clip = found.clip;
  const track = found.track;
  const oldStartUs = clip.startUs;
  const hasSource = clip.sourceStartUs !== undefined && clip.sourceDurationUs !== undefined;

  if (opts.newStartUs !== undefined) {
    // Trimming the head: shift start and consume from source.
    let delta = Math.round(opts.newStartUs) - clip.startUs;
    delta = clamp(delta, -clip.startUs, clip.durationUs - MIN_CLIP_DURATION_US);
    // A head trim may extend the clip to the left. Stop it at the end of the
    // preceding clip so a trim cannot create an overlap on this track.
    const previousEndUs = track.clips.reduce((latestEndUs, other) => {
      if (other.id === clip.id || other.startUs >= oldStartUs) return latestEndUs;
      return Math.max(latestEndUs, other.startUs + other.durationUs);
    }, 0);
    delta = Math.max(delta, previousEndUs - clip.startUs);
    if (hasSource) {
      const srcDelta = clamp(delta, -clip.sourceStartUs!, clip.sourceDurationUs! - MIN_CLIP_DURATION_US);
      clip.sourceStartUs = Math.max(0, clip.sourceStartUs! + srcDelta);
      clip.sourceDurationUs = clip.sourceDurationUs! - srcDelta;
    }
    clip.startUs += delta;
    clip.durationUs -= delta;
  }

  if (opts.newDurationUs !== undefined) {
    let dur = Math.max(MIN_CLIP_DURATION_US, Math.round(opts.newDurationUs));
    // A tail trim may extend the clip to the right. Its duration is bounded
    // by the next clip's start, preserving the one-clip-at-a-time lane rule.
    const nextStartUs = track.clips.reduce((earliestStartUs, other) => {
      if (other.id === clip.id || other.startUs <= clip.startUs) return earliestStartUs;
      return Math.min(earliestStartUs, other.startUs);
    }, Number.POSITIVE_INFINITY);
    if (Number.isFinite(nextStartUs)) {
      dur = Math.min(dur, Math.max(MIN_CLIP_DURATION_US, nextStartUs - clip.startUs));
    }
    if (hasSource && clip.sourceDurationUs !== undefined) {
      // Can't extend beyond the source media we know about.
      clip.durationUs = Math.min(dur, clip.sourceDurationUs);
    } else {
      clip.durationUs = dur;
    }
  }

  // Caption words are stored CLIP-RELATIVE (H2): keep them locked to the
  // spoken content when the clip's start or length changes, otherwise
  // moving/trimming a caption desyncs the word highlighting.
  if (clip.caption) {
    const shift = clip.startUs - oldStartUs;
    if (shift !== 0) {
      clip.caption.words = clip.caption.words
        .map((w) => ({ ...w, startUs: w.startUs - shift, endUs: w.endUs - shift }))
        .filter((w) => w.endUs > 0);
      for (const w of clip.caption.words) w.startUs = Math.max(0, w.startUs);
    }
    clip.caption.words = clip.caption.words.filter((w) => w.startUs < clip.durationUs);
    for (const w of clip.caption.words) w.endUs = Math.min(w.endUs, clip.durationUs);
  }
}

export interface SplitResult {
  left: TimelineClip;
  right: TimelineClip;
}

/** Splits a clip at an absolute timeline position. Returns null if not splittable. */
export function splitClipAt(
  project: EditorProject,
  clipId: string,
  atUs: number,
): SplitResult | null {
  const found = findClip(project, clipId);
  if (!found) return null;
  const track = found.track;
  const index = track.clips.indexOf(found.clip);
  const clip = found.clip;

  const offset = atUs - clip.startUs;
  if (offset <= 0 || offset >= clip.durationUs) return null;
  if (clip.caption && offset < MIN_CLIP_DURATION_US) return null;

  const left: TimelineClip = { ...structuredClone(clip), id: uid("clip-") };
  const right: TimelineClip = { ...structuredClone(clip), id: uid("clip-") };

  left.startUs = clip.startUs;
  left.durationUs = offset;

  right.startUs = clip.startUs + offset;
  right.durationUs = clip.durationUs - offset;

  if (
    clip.sourceStartUs !== undefined &&
    clip.sourceDurationUs !== undefined
  ) {
    left.sourceStartUs = clip.sourceStartUs;
    left.sourceDurationUs = offset;
    right.sourceStartUs = clip.sourceStartUs + offset;
    right.sourceDurationUs = clip.sourceDurationUs - offset;
  }

  // Split caption word timings.
  if (left.caption && right.caption) {
    // Partition words by their spoken midpoint, then re-time the right half
    // CLIP-RELATIVE to the new clip's start (words are stored relative to
    // their owning clip — see CaptionWord). Straddling words clamp to the
    // boundary; the ≤1-frame inaccuracy at the split point is acceptable.
    const words = left.caption.words;
    const leftWords = words.filter((w) => (w.startUs + w.endUs) / 2 < offset);
    const rightWords = words
      .filter((w) => (w.startUs + w.endUs) / 2 >= offset)
      .map((w) => ({
        ...w,
        startUs: Math.max(0, w.startUs - offset),
        endUs: Math.min(w.endUs - offset, right.durationUs),
      }));
    left.caption.words = leftWords;
    right.caption.words = rightWords;
    if (leftWords.length) left.caption.text = leftWords.map((w) => w.text).join(" ");
    if (rightWords.length) right.caption.text = rightWords.map((w) => w.text).join(" ");
  }

  track.clips.splice(index, 1, left, right);
  return { left, right };
}

export function deleteClip(project: EditorProject, clipId: string): boolean {
  for (const track of project.tracks) {
    const idx = track.clips.findIndex((c) => c.id === clipId);
    if (idx >= 0) {
      track.clips.splice(idx, 1);
      return true;
    }
  }
  return false;
}

export function mergeCaptionClips(
  project: EditorProject,
  clipAId: string,
  clipBId: string,
): boolean {
  const a = findClip(project, clipAId);
  const b = findClip(project, clipBId);
  if (!a || !b || !a.clip.caption || !b.clip.caption) return false;
  if (a.track.id !== b.track.id) return false;
  const firstCaption = a.clip.caption;
  const secondCaption = b.clip.caption;
  const [first, second] = a.clip.startUs <= b.clip.startUs ? [a.clip, b.clip] : [b.clip, a.clip];
  const [firstCap, secondCap] = a.clip.startUs <= b.clip.startUs ? [firstCaption, secondCaption] : [secondCaption, firstCaption];
  // Only merge when adjacent-ish (< 300ms gap).
  if (second.startUs - (first.startUs + first.durationUs) > 300_000) return false;

  first.durationUs = second.startUs + second.durationUs - first.startUs;
  first.caption = {
    text: `${firstCap.text} ${secondCap.text}`.trim(),
    words: [
      ...firstCap.words.map((w) => ({ ...w })),
      ...(secondCap.words ?? []),
    ],
  };
  deleteClip(project, second.id);
  return true;
}

/** Adds a clip to a track of the given type, returning its id.
 *
 *  Multi-track aware: targets the LAST track of the type (topmost layer for
 *  video/graphics, newest lane for audio) and auto-creates one when the
 *  project has none — callers never need a null check. */
export function addClipToTrack(
  project: EditorProject,
  type: EditorProject["tracks"][number]["type"],
  clip: Omit<TimelineClip, "id"> & { id?: string },
): string {
  const matching = project.tracks.filter((t) => t.type === type);
  const track = matching[matching.length - 1] ?? addTrack(project, type);
  return addClipToTrackById(project, track.id, clip);
}

/** Adds a clip to a specific track (multi-lane placement). */
export function addClipToTrackById(
  project: EditorProject,
  trackId: string,
  clip: Omit<TimelineClip, "id"> & { id?: string },
): string {
  const track = project.tracks.find((t) => t.id === trackId);
  if (!track) throw new Error(`No track ${trackId}`);
  const full: TimelineClip = { id: clip.id ?? uid("clip-"), ...clip };
  full.startUs = findFreeStartUs(track.clips, full.startUs, full.durationUs);
  track.clips.push(full);
  return full.id;
}

// ---------------------------------------------------------------------------
// Track-level operations (multi-layer timeline)
// ---------------------------------------------------------------------------

const TRACK_LABELS: Record<EditorProject["tracks"][number]["type"], string> = {
  video: "Main",
  audio: "Music",
  caption: "Captions",
  text: "Text",
  hook: "Hook",
  cta: "CTA",
};

/**
 * Content-based lane naming (Phase 0.3): the base video lane is "Main", a
 * second video lane is "B-roll", further lanes are "Overlay" — audio lanes
 * are "Music"/"SFX". No lane is ever labeled "Video N"; users can still
 * rename any lane afterwards (see `renameTrack`).
 */
export function semanticTrackName(
  type: EditorProject["tracks"][number]["type"],
  ordinal: number,
): string {
  if (type === "video") {
    if (ordinal === 0) return "Main";
    if (ordinal === 1) return "B-roll";
    return ordinal === 2 ? "Overlay" : `Overlay ${ordinal - 1}`;
  }
  if (type === "audio") {
    if (ordinal === 0) return "Music";
    if (ordinal === 1) return "SFX";
    return `Audio ${ordinal + 1}`;
  }
  const base = TRACK_LABELS[type];
  return ordinal === 0 ? base : `${base} ${ordinal + 1}`;
}

/** Creates a track of `type`, named after its content role ("Main",
 *  "B-roll", "Overlay"…). Returns the new track. */
export function addTrack(
  project: EditorProject,
  type: EditorProject["tracks"][number]["type"],
): TimelineTrack {
  const ordinal = project.tracks.filter((t) => t.type === type).length;
  const track: TimelineTrack = {
    id: uid("trk-"),
    type,
    name: semanticTrackName(type, ordinal),
    clips: [],
  };
  project.tracks.push(track);
  return track;
}

/** Renames a track (user edit, Phase 0.3). Whitespace-only names are ignored;
 *  renaming to the same name is a no-op. Returns true when the name changed. */
export function renameTrack(project: EditorProject, trackId: string, name: string): boolean {
  const trimmed = name.trim();
  if (!trimmed) return false;
  const track = project.tracks.find((t) => t.id === trackId);
  if (!track || track.name === trimmed) return false;
  track.name = trimmed;
  return true;
}

/** Removes a track and all its clips. Refuses to remove the last remaining
 *  track so the timeline never becomes structurally empty. */
export function removeTrack(project: EditorProject, trackId: string): boolean {
  if (project.tracks.length <= 1) return false;
  const idx = project.tracks.findIndex((t) => t.id === trackId);
  if (idx === -1) return false;
  project.tracks.splice(idx, 1);
  return true;
}

/** Moves a track up/down among tracks of the SAME type — i.e. changes its
 *  z-order within its layer group without disturbing cross-group ordering.
 *  Returns true when the order changed. */
export function moveTrackWithinGroup(
  project: EditorProject,
  trackId: string,
  direction: -1 | 1,
): boolean {
  const indices = project.tracks
    .map((t, i) => (t.id === trackId ? i : -1))
    .filter((i) => i >= 0);
  if (indices.length !== 1) return false;
  const from = indices[0];
  const type = project.tracks[from].type;

  // Neighbouring index within the same-type group.
  let target = -1;
  if (direction === -1) {
    for (let i = from - 1; i >= 0; i--) {
      if (project.tracks[i].type === type) { target = i; break; }
    }
  } else {
    for (let i = from + 1; i < project.tracks.length; i++) {
      if (project.tracks[i].type === type) { target = i; break; }
    }
  }
  if (target === -1) return false;
  const [track] = project.tracks.splice(from, 1);
  project.tracks.splice(target, 0, track);
  return true;
}

/** Moves a clip to another track (cross-lane drag), optionally retiming it.
 *  No-op when the source and target are the same track or types mismatch. */
export function moveClipToTrack(
  project: EditorProject,
  clipId: string,
  targetTrackId: string,
  newStartUs?: number,
): boolean {
  const found = findClip(project, clipId);
  if (!found) return false;
  const target = project.tracks.find((t) => t.id === targetTrackId);
  if (!target || target.id === found.track.id) return false;
  if (!canPlaceClipOnTrack(found.clip, found.track.type, target.type)) return false;

  found.track.clips.splice(found.track.clips.indexOf(found.clip), 1);
  if (newStartUs !== undefined) {
    found.clip.startUs = findClosestFreeStartUs(
      target.clips,
      newStartUs,
      found.clip.durationUs,
    );
  } else {
    found.clip.startUs = findClosestFreeStartUs(
      target.clips,
      found.clip.startUs,
      found.clip.durationUs,
    );
  }
  target.clips.push(found.clip);
  return true;
}

/** Layer compatibility: which tracks a clip may be moved onto, based on what
 *  it is and where it currently lives. Video/image clips stack on any visual
 *  lane; audio stays on audio lanes; text-family clips (caption/hook/cta/text)
 *  may move within their lane family but not onto media lanes. */
export function canPlaceClipOnTrack(
  clip: TimelineClip,
  fromType: TimelineTrack["type"],
  targetType: TimelineTrack["type"],
): boolean {
  if (clip.caption) return targetType === "caption";
  if (clip.overlay) {
    const textFamily: TimelineTrack["type"][] = ["text", "hook", "cta"];
    return textFamily.includes(targetType);
  }
  // Asset-bearing clips: audio keeps to audio lanes; video/image clips may
  // stack across visual lanes (that's the whole point of overlay layers).
  if (fromType === "audio") return targetType === "audio";
  return targetType === "video";
}

/**
 * Reconciles caption words after a free-form text edit (M5).
 *
 * `updateCaptionText` replaces the display string but the word array carries
 * the karaoke timings — left untouched, deleting one word shifts every
 * subsequent word's timing onto the wrong token. Strategy:
 *  - tokens that match an existing word (in order) keep that word's timing
 *  - new tokens interpolate at the end of the preceding word (300ms)
 *  - unmatched old words are dropped
 */
export function reconcileCaptionWords(
  words: Array<{ text: string; startUs: number; endUs: number }>,
  newText: string,
): Array<{ text: string; startUs: number; endUs: number }> {
  const tokens = newText.split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return [];
  if (words.length === 0) {
    // No timings to preserve — distribute evenly across a nominal duration.
    const perWord = 300_000;
    return tokens.map((text, i) => ({
      text,
      startUs: i * perWord,
      endUs: (i + 1) * perWord,
    }));
  }

  const out: Array<{ text: string; startUs: number; endUs: number }> = [];
  let searchFrom = 0;
  for (const token of tokens) {
    const lower = token.toLowerCase();
    let matched = -1;
    for (let i = searchFrom; i < words.length; i++) {
      if (words[i].text.toLowerCase() === lower) {
        matched = i;
        break;
      }
    }
    if (matched >= 0) {
      out.push({ ...words[matched], text: token });
      searchFrom = matched + 1;
    } else {
      const prev = out[out.length - 1] ?? words[searchFrom] ?? words[words.length - 1];
      const startUs = prev ? prev.endUs : 0;
      out.push({ text: token, startUs, endUs: startUs + 300_000 });
    }
  }
  return out;
}

/**
 * Trims a clip down to one side of a timeline position — the "split and remove
 * left/right" pair every NLE binds to Q and W.
 *
 * It is expressed as a trim rather than a split-then-delete so the source
 * offset bookkeeping in `trimClip` applies: keeping the right half advances
 * `sourceStartUs`, which a naive start/duration edit would leave pointing at
 * the wrong frame of the media.
 */
export function trimClipToSide(
  project: EditorProject,
  clipId: string,
  atUs: number,
  keep: "left" | "right",
): boolean {
  if (!canSplitAt(project, clipId, atUs)) return false;
  const found = findClip(project, clipId);
  if (!found) return false;
  if (keep === "right") {
    trimClip(project, clipId, { newStartUs: atUs });
  } else {
    trimClip(project, clipId, { newDurationUs: atUs - found.clip.startUs });
  }
  return true;
}
