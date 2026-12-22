import type { EditorProject, TimelineClip, TimelineTrack } from "../model/types";
import { uid } from "../model/defaults";
import { findClip } from "./TimelineEngine";

export const MIN_CLIP_DURATION_US = 100_000;
export const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

export function findFreeStartUs(clips: TimelineClip[], preferredUs: number, durationUs: number): number {
  let cursor = Math.max(0, Math.round(preferredUs));
  for (const c of [...clips].sort((a, b) => a.startUs - b.startUs)) {
    if (cursor + durationUs <= c.startUs) break;
    if (c.startUs + c.durationUs > cursor) cursor = c.startUs + c.durationUs;
  }
  return cursor;
}

export function hasRoomOnTrack(clips: TimelineClip[], startUs: number, durationUs: number, excludingClipId?: string): boolean {
  const endUs = startUs + durationUs;
  return !clips.some((c) => c.id !== excludingClipId && c.startUs < endUs && c.startUs + c.durationUs > startUs);
}

export function findClosestFreeStartUs(clips: TimelineClip[], preferredUs: number, durationUs: number, excludingClipId?: string): number {
  const desired = Math.max(0, Math.round(preferredUs));
  if (hasRoomOnTrack(clips, desired, durationUs, excludingClipId)) return desired;
  const candidates = [0];
  for (const c of clips) if (c.id !== excludingClipId) candidates.push(Math.max(0, c.startUs - durationUs), c.startUs + c.durationUs);
  const valid = candidates.filter((s) => hasRoomOnTrack(clips, s, durationUs, excludingClipId));
  if (!valid.length) return desired;
  return valid.reduce((best, cur) => {
    const d = Math.abs(cur - desired), bd = Math.abs(best - desired);
    return d < bd || (d === bd && cur > best) ? cur : best;
  });
}

export function resolveGroupMoveUs(project: EditorProject, clipIds: Iterable<string>, desiredDeltaUs: number): number {
  const moving = new Set(clipIds);
  if (!moving.size || desiredDeltaUs === 0) return 0;
  const fwd = desiredDeltaUs > 0;
  let room = Infinity;
  for (const track of project.tracks) {
    const sel = track.clips.filter((c) => moving.has(c.id));
    if (!sel.length) continue;
    const others = track.clips.filter((c) => !moving.has(c.id));
    for (const c of sel) {
      const end = c.startUs + c.durationUs;
      if (fwd) {
        for (const o of others) if (o.startUs >= end) room = Math.min(room, o.startUs - end);
      } else {
        room = Math.min(room, c.startUs);
        for (const o of others) { const oe = o.startUs + o.durationUs; if (oe <= c.startUs) room = Math.min(room, c.startUs - oe); }
      }
    }
  }
  const mag = Math.min(Math.abs(desiredDeltaUs), room);
  return fwd ? mag : -mag;
}

export function canSplitAt(project: EditorProject, clipId: string, atUs: number): boolean {
  const f = findClip(project, clipId);
  if (!f) return false;
  const off = atUs - f.clip.startUs;
  return off > 0 && off < f.clip.durationUs;
}

export function canMergeCaptions(project: EditorProject, clipAId: string, clipBId: string): boolean {
  const a = findClip(project, clipAId), b = findClip(project, clipBId);
  if (!a?.clip.caption || !b?.clip.caption || a.track.id !== b.track.id) return false;
  const [first, second] = a.clip.startUs <= b.clip.startUs ? [a.clip, b.clip] : [b.clip, a.clip];
  return second.startUs - (first.startUs + first.durationUs) <= 300_000;
}

export function moveClip(project: EditorProject, clipId: string, newStartUs: number): void {
  const f = findClip(project, clipId);
  if (f) f.clip.startUs = findClosestFreeStartUs(f.track.clips, newStartUs, f.clip.durationUs, f.clip.id);
}

export interface TrimRequest { newStartUs?: number; newDurationUs?: number }

/**
 * Where a trim actually lands, given the clip's neighbours and its footage.
 *
 * Shared by the commit and by both drag previews, so a handle stops under the
 * pointer where the clip will stop, instead of springing back on release.
 * → INV-TIME-003
 */
export function resolveTrim(clips: TimelineClip[], clip: TimelineClip, opts: TrimRequest): { startUs: number; durationUs: number } {
  const hasSource = clip.sourceStartUs !== undefined && clip.sourceDurationUs !== undefined;
  let startUs = clip.startUs, durationUs = clip.durationUs;

  if (opts.newStartUs !== undefined) {
    const prevEnd = clips.reduce((max, o) => (o.id === clip.id || o.startUs >= clip.startUs ? max : Math.max(max, o.startUs + o.durationUs)), 0);
    // Without the footage bound, pulling the head of an untrimmed clip left
    // slid the whole clip along the lane instead of stopping.
    const earliest = Math.max(prevEnd, hasSource ? clip.startUs - clip.sourceStartUs! : 0);
    startUs = Math.max(earliest, Math.min(Math.round(opts.newStartUs), clip.startUs + clip.durationUs - MIN_CLIP_DURATION_US));
    durationUs = clip.startUs + clip.durationUs - startUs;
  }

  if (opts.newDurationUs !== undefined) {
    // With a new head, the pair describes an END. Measuring the duration from
    // a head that got clamped would push the tail out past where it was.
    const endUs = Math.round((opts.newStartUs ?? clip.startUs) + opts.newDurationUs);
    const nextStart = clips.reduce((min, o) => (o.id === clip.id || o.startUs <= clip.startUs ? min : Math.min(min, o.startUs)), Infinity);
    const sourceEnd = hasSource ? clip.startUs + clip.sourceDurationUs! : Infinity;
    durationUs = Math.max(MIN_CLIP_DURATION_US, Math.min(endUs, nextStart, sourceEnd) - startUs);
  }
  return { startUs, durationUs };
}

export function trimClip(project: EditorProject, clipId: string, opts: TrimRequest): void {
  const f = findClip(project, clipId);
  if (!f) return;
  const { clip, track } = f;
  const oldStart = clip.startUs;
  const next = resolveTrim(track.clips, clip, opts);
  if (clip.sourceStartUs !== undefined && clip.sourceDurationUs !== undefined) {
    const shift = next.startUs - oldStart;
    clip.sourceStartUs += shift;
    clip.sourceDurationUs -= shift;
  }
  clip.startUs = next.startUs;
  clip.durationUs = next.durationUs;

  if (clip.caption) {
    const shift = clip.startUs - oldStart;
    if (shift !== 0) {
      clip.caption.words = clip.caption.words
        .map((w) => ({ ...w, startUs: Math.max(0, w.startUs - shift), endUs: w.endUs - shift }))
        .filter((w) => w.endUs > 0);
    }
    clip.caption.words = clip.caption.words
      .filter((w) => w.startUs < clip.durationUs)
      .map((w) => ({ ...w, endUs: Math.min(w.endUs, clip.durationUs) }));
  }
}

export interface SplitResult { left: TimelineClip; right: TimelineClip }

export function splitClipAt(project: EditorProject, clipId: string, atUs: number): SplitResult | null {
  const f = findClip(project, clipId);
  if (!f) return null;
  const { clip, track } = f;
  const offset = atUs - clip.startUs;
  if (offset <= 0 || offset >= clip.durationUs || (clip.caption && offset < MIN_CLIP_DURATION_US)) return null;

  const left: TimelineClip = { ...structuredClone(clip), id: uid("clip-"), startUs: clip.startUs, durationUs: offset };
  const right: TimelineClip = { ...structuredClone(clip), id: uid("clip-"), startUs: clip.startUs + offset, durationUs: clip.durationUs - offset };

  if (clip.sourceStartUs !== undefined && clip.sourceDurationUs !== undefined) {
    left.sourceStartUs = clip.sourceStartUs; left.sourceDurationUs = offset;
    right.sourceStartUs = clip.sourceStartUs + offset; right.sourceDurationUs = clip.sourceDurationUs - offset;
  }
  if (left.caption && right.caption) {
    const lw = left.caption.words.filter((w) => (w.startUs + w.endUs) / 2 < offset);
    const rw = left.caption.words.filter((w) => (w.startUs + w.endUs) / 2 >= offset)
      .map((w) => ({ ...w, startUs: Math.max(0, w.startUs - offset), endUs: Math.min(w.endUs - offset, right.durationUs) }));
    left.caption.words = lw; right.caption.words = rw;
    if (lw.length) left.caption.text = lw.map((w) => w.text).join(" ");
    if (rw.length) right.caption.text = rw.map((w) => w.text).join(" ");
  }
  track.clips.splice(track.clips.indexOf(clip), 1, left, right);
  return { left, right };
}

export function deleteClip(project: EditorProject, clipId: string): boolean {
  for (const t of project.tracks) {
    const idx = t.clips.findIndex((c) => c.id === clipId);
    if (idx >= 0) { t.clips.splice(idx, 1); return true; }
  }
  return false;
}

/** The lane the video is cut on: the first video lane, labelled "Main video" in the gutter. */
export const mainVideoTrack = (project: Pick<EditorProject, "tracks">): TimelineTrack | undefined =>
  project.tracks.find((t) => t.type === "video");

export interface DeleteResult {
  /** Captions that went with the footage they were transcribed from. */
  captionsRemoved: number;
  /** Total time taken out of the timeline; 0 when nothing on the main lane was deleted. */
  closedUs: number;
  /** Where a moment on the old timeline now sits, so the playhead can stay on its frame. */
  mapTime(us: number): number;
}

/**
 * Deletes clips and closes the holes that leaves. → INV-TIME-004
 *
 * Only the main video lane ripples: it is the spine everything else is timed to,
 * whereas closing up after a deleted caption or song would drag the rest out of
 * sync. A hole is exactly the deleted clip's span, so gaps the user made on
 * purpose survive. Clips on other lanes that start after the hole follow the
 * footage; one that starts before it (a music bed) stays whole.
 *
 * Captions belong to the footage they were transcribed from. Those spoken in a
 * deleted clip go with it; when they came from another lane (a voiceover) they
 * follow that lane's clips instead of the picture.
 *
 * Locked lanes are never touched.
 */
export function deleteClips(project: EditorProject, clipIds: Iterable<string>): DeleteResult {
  const ids = new Set(clipIds);
  const main = mainVideoTrack(project);
  const source = project.tracks.find((t) => t.id === project.captionSourceTrackId) ?? main;
  const endOf = (c: TimelineClip) => c.startUs + c.durationUs;
  const midOf = (c: TimelineClip) => c.startUs + c.durationUs / 2;

  const holes = (main && !main.locked ? main.clips.filter((c) => ids.has(c.id)) : [])
    .map((c) => ({ startUs: c.startUs, endUs: endOf(c) }))
    .sort((a, b) => a.startUs - b.startUs);
  const mapTime = (us: number) =>
    us - holes.reduce((cut, h) => cut + Math.max(0, Math.min(us, h.endUs) - h.startUs), 0);

  // Lanes keep their order and never overlap: a clip that would land on its
  // predecessor queues behind it. That is never later than where it started.
  const closeUp = (clips: TimelineClip[], target: (c: TimelineClip) => number) => {
    let freeUs = 0;
    for (const c of [...clips].sort((a, b) => a.startUs - b.startUs)) {
      c.startUs = Math.max(target(c), Math.min(freeUs, c.startUs));
      freeUs = endOf(c);
    }
  };

  // Read before anything moves: each caption's source clip, and where that clip was.
  const sourceSpans = (source?.clips ?? []).map((clip) => ({ clip, startUs: clip.startUs, endUs: endOf(clip) }));
  const spokenIn = (c: TimelineClip) => sourceSpans.find((s) => midOf(c) >= s.startUs && midOf(c) < s.endUs);
  let captionsRemoved = 0;

  const captionLanes = project.tracks.filter((t) => t.type === "caption" && !t.locked);
  for (const lane of project.tracks) {
    if (lane.locked || captionLanes.includes(lane)) continue;
    const kept = lane.clips.filter((c) => !ids.has(c.id));
    if (lane.transitions?.length && kept.length < lane.clips.length) {
      // A crossfade into or out of the deleted clip must not reappear between
      // the two strangers that now touch.
      const orphaned = new Set(lane.clips.flatMap((c) =>
        ids.has(c.id) ? [c.id, ...lane.clips.filter((p) => endOf(p) === c.startUs).map((p) => p.id)] : []));
      lane.transitions = lane.transitions.filter((tr) => !orphaned.has(tr.afterClipId));
    }
    lane.clips = kept;
    if (holes.length) closeUp(kept, (c) => mapTime(c.startUs));
  }

  for (const lane of captionLanes) {
    const kept = lane.clips.filter((c) => {
      if (ids.has(c.id)) return false;
      const spoken = spokenIn(c);
      if (!spoken || !ids.has(spoken.clip.id) || source?.locked) return true;
      captionsRemoved++;
      return false;
    });
    lane.clips = kept;
    if (!holes.length) continue;
    closeUp(kept, (c) => {
      const spoken = spokenIn(c);
      return spoken ? c.startUs + spoken.clip.startUs - spoken.startUs : mapTime(c.startUs);
    });
  }

  return { captionsRemoved, closedUs: holes.reduce((n, h) => n + h.endUs - h.startUs, 0), mapTime };
}

export function mergeCaptionClips(project: EditorProject, clipAId: string, clipBId: string): boolean {
  if (!canMergeCaptions(project, clipAId, clipBId)) return false;
  const a = findClip(project, clipAId)!, b = findClip(project, clipBId)!;
  const [first, second] = a.clip.startUs <= b.clip.startUs ? [a.clip, b.clip] : [b.clip, a.clip];
  first.durationUs = second.startUs + second.durationUs - first.startUs;
  first.caption = {
    text: `${first.caption!.text} ${second.caption!.text}`.trim(),
    words: [...first.caption!.words.map((w) => ({ ...w })), ...(second.caption!.words ?? [])],
    ...(first.caption!.sample || second.caption!.sample ? { sample: true } : {}),
  };
  deleteClip(project, second.id);
  return true;
}

export function addClipToTrack(project: EditorProject, type: TimelineTrack["type"], clip: Omit<TimelineClip, "id"> & { id?: string }): string {
  const track = project.tracks.filter((t) => t.type === type).at(-1) ?? addTrack(project, type);
  return addClipToTrackById(project, track.id, clip);
}

export function addClipToTrackById(project: EditorProject, trackId: string, clip: Omit<TimelineClip, "id"> & { id?: string }): string {
  const track = project.tracks.find((t) => t.id === trackId);
  if (!track) throw new Error(`No track ${trackId}`);
  const full: TimelineClip = { id: clip.id ?? uid("clip-"), ...clip };
  full.startUs = findFreeStartUs(track.clips, full.startUs, full.durationUs);
  track.clips.push(full);
  return full.id;
}

const TRACK_LABELS: Record<TimelineTrack["type"], string> = { video: "Main", audio: "Music", caption: "Captions", text: "Text", hook: "Hook", cta: "CTA" };

export function semanticTrackName(type: TimelineTrack["type"], ordinal: number): string {
  if (type === "video") return ordinal === 0 ? "Main" : ordinal === 1 ? "B-roll" : ordinal === 2 ? "Overlay" : `Overlay ${ordinal - 1}`;
  if (type === "audio") return ordinal === 0 ? "Music" : ordinal === 1 ? "SFX" : `Audio ${ordinal + 1}`;
  return ordinal === 0 ? TRACK_LABELS[type] : `${TRACK_LABELS[type]} ${ordinal + 1}`;
}

export function addTrack(project: EditorProject, type: TimelineTrack["type"]): TimelineTrack {
  const track: TimelineTrack = { id: uid("trk-"), type, name: semanticTrackName(type, project.tracks.filter((t) => t.type === type).length), clips: [] };
  project.tracks.push(track);
  return track;
}

export function renameTrack(project: EditorProject, trackId: string, name: string): boolean {
  const trimmed = name.trim();
  const track = project.tracks.find((t) => t.id === trackId);
  if (!trimmed || !track || track.name === trimmed) return false;
  track.name = trimmed;
  return true;
}

export function removeTrack(project: EditorProject, trackId: string): boolean {
  if (project.tracks.length <= 1) return false;
  const idx = project.tracks.findIndex((t) => t.id === trackId);
  if (idx === -1) return false;
  project.tracks.splice(idx, 1);
  return true;
}

export function moveTrackWithinGroup(project: EditorProject, trackId: string, direction: -1 | 1): boolean {
  const from = project.tracks.findIndex((t) => t.id === trackId);
  if (from === -1) return false;
  const type = project.tracks[from].type;
  let target = -1;
  for (let i = from + direction; i >= 0 && i < project.tracks.length; i += direction) {
    if (project.tracks[i].type === type) { target = i; break; }
  }
  if (target === -1) return false;
  const [track] = project.tracks.splice(from, 1);
  project.tracks.splice(target, 0, track);
  return true;
}

export function canPlaceClipOnTrack(clip: TimelineClip, fromType: TimelineTrack["type"], targetType: TimelineTrack["type"]): boolean {
  if (clip.caption) return targetType === "caption";
  if (clip.overlay) return targetType === "text" || targetType === "hook" || targetType === "cta";
  return fromType === "audio" ? targetType === "audio" : targetType === "video";
}

export function moveClipToTrack(project: EditorProject, clipId: string, targetTrackId: string, newStartUs?: number): boolean {
  const f = findClip(project, clipId);
  const target = project.tracks.find((t) => t.id === targetTrackId);
  if (!f || !target || target.id === f.track.id || !canPlaceClipOnTrack(f.clip, f.track.type, target.type)) return false;
  f.track.clips.splice(f.track.clips.indexOf(f.clip), 1);
  f.clip.startUs = findClosestFreeStartUs(target.clips, newStartUs ?? f.clip.startUs, f.clip.durationUs);
  target.clips.push(f.clip);
  return true;
}

export function reconcileCaptionWords(
  words: Array<{ text: string; startUs: number; endUs: number }>,
  newText: string,
): Array<{ text: string; startUs: number; endUs: number }> {
  const tokens = newText.split(/\s+/).filter(Boolean);
  if (!tokens.length) return [];
  if (!words.length) return tokens.map((text, i) => ({ text, startUs: i * 300_000, endUs: (i + 1) * 300_000 }));
  // Same number of words means words were corrected in place, not moved: a
  // fixed typo is still spoken when the typo was.
  if (tokens.length === words.length) return tokens.map((text, i) => ({ ...words[i], text }));
  const out: Array<{ text: string; startUs: number; endUs: number }> = [];
  let cursor = 0;
  for (const token of tokens) {
    const low = token.toLowerCase();
    const matched = words.findIndex((w, i) => i >= cursor && w.text.toLowerCase() === low);
    if (matched >= 0) {
      out.push({ ...words[matched], text: token });
      cursor = matched + 1;
    } else {
      const startUs = (out.at(-1) ?? words[cursor] ?? words.at(-1))?.endUs ?? 0;
      out.push({ text: token, startUs, endUs: startUs + 300_000 });
    }
  }
  return out;
}

export function trimClipToSide(project: EditorProject, clipId: string, atUs: number, keep: "left" | "right"): boolean {
  if (!canSplitAt(project, clipId, atUs)) return false;
  const f = findClip(project, clipId);
  if (!f) return false;
  trimClip(project, clipId, keep === "right" ? { newStartUs: atUs } : { newDurationUs: atUs - f.clip.startUs });
  return true;
}
