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

export function trimClip(project: EditorProject, clipId: string, opts: { newStartUs?: number; newDurationUs?: number }): void {
  const f = findClip(project, clipId);
  if (!f) return;
  const { clip, track } = f;
  const oldStart = clip.startUs;
  const hasSource = clip.sourceStartUs !== undefined && clip.sourceDurationUs !== undefined;

  if (opts.newStartUs !== undefined) {
    let delta = clamp(Math.round(opts.newStartUs) - clip.startUs, -clip.startUs, clip.durationUs - MIN_CLIP_DURATION_US);
    const prevEnd = track.clips.reduce((max, o) => (o.id === clip.id || o.startUs >= oldStart ? max : Math.max(max, o.startUs + o.durationUs)), 0);
    delta = Math.max(delta, prevEnd - clip.startUs);
    if (hasSource) {
      const sd = clamp(delta, -clip.sourceStartUs!, clip.sourceDurationUs! - MIN_CLIP_DURATION_US);
      clip.sourceStartUs = Math.max(0, clip.sourceStartUs! + sd);
      clip.sourceDurationUs = clip.sourceDurationUs! - sd;
    }
    clip.startUs += delta;
    clip.durationUs -= delta;
  }

  if (opts.newDurationUs !== undefined) {
    let dur = Math.max(MIN_CLIP_DURATION_US, Math.round(opts.newDurationUs));
    const nextStart = track.clips.reduce((min, o) => (o.id === clip.id || o.startUs <= clip.startUs ? min : Math.min(min, o.startUs)), Infinity);
    if (Number.isFinite(nextStart)) dur = Math.min(dur, Math.max(MIN_CLIP_DURATION_US, nextStart - clip.startUs));
    clip.durationUs = hasSource && clip.sourceDurationUs !== undefined ? Math.min(dur, clip.sourceDurationUs) : dur;
  }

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

export function mergeCaptionClips(project: EditorProject, clipAId: string, clipBId: string): boolean {
  if (!canMergeCaptions(project, clipAId, clipBId)) return false;
  const a = findClip(project, clipAId)!, b = findClip(project, clipBId)!;
  const [first, second] = a.clip.startUs <= b.clip.startUs ? [a.clip, b.clip] : [b.clip, a.clip];
  first.durationUs = second.startUs + second.durationUs - first.startUs;
  first.caption = {
    text: `${first.caption!.text} ${second.caption!.text}`.trim(),
    words: [...first.caption!.words.map((w) => ({ ...w })), ...(second.caption!.words ?? [])],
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
