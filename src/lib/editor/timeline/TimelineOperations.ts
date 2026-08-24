/**
 * Pure timeline mutation operations. Every function takes a *draft* project
 * (already cloned) and mutates it in place; callers are responsible for
 * cloning and history bookkeeping.
 */
import type { EditorProject, TimelineClip } from "../model/types";
import { uid } from "../model/defaults";
import { findClip } from "./TimelineEngine";

export const MIN_CLIP_DURATION_US = 100_000; // 0.1s

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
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
  found.clip.startUs = Math.max(0, Math.round(newStartUs));
}

export function trimClip(
  project: EditorProject,
  clipId: string,
  opts: { newStartUs?: number; newDurationUs?: number },
): void {
  const found = findClip(project, clipId);
  if (!found) return;
  const clip = found.clip;
  const oldStartUs = clip.startUs;
  const hasSource = clip.sourceStartUs !== undefined && clip.sourceDurationUs !== undefined;

  if (opts.newStartUs !== undefined) {
    // Trimming the head: shift start and consume from source.
    let delta = Math.round(opts.newStartUs) - clip.startUs;
    delta = clamp(delta, -clip.startUs, clip.durationUs - MIN_CLIP_DURATION_US);
    if (hasSource) {
      const srcDelta = clamp(delta, -clip.sourceStartUs!, clip.sourceDurationUs! - MIN_CLIP_DURATION_US);
      clip.sourceStartUs = Math.max(0, clip.sourceStartUs! + srcDelta);
      clip.sourceDurationUs = clip.sourceDurationUs! - srcDelta;
    }
    clip.startUs += delta;
    clip.durationUs -= delta;
  }

  if (opts.newDurationUs !== undefined) {
    const dur = Math.max(MIN_CLIP_DURATION_US, Math.round(opts.newDurationUs));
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

/** Adds a clip to a track of the given type, returning its id. */
export function addClipToTrack(
  project: EditorProject,
  type: EditorProject["tracks"][number]["type"],
  clip: Omit<TimelineClip, "id"> & { id?: string },
): string {
  const track = project.tracks.find((t) => t.type === type);
  if (!track) throw new Error(`No ${type} track`);
  const full: TimelineClip = { id: clip.id ?? uid("clip-"), ...clip };
  track.clips.push(full);
  return full.id;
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
