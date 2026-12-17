import type { EditorProject, TimelineClip, TimelineTrack, TrackType } from "../model/types";
import { addClipToTrackById, addTrack, hasRoomOnTrack } from "./TimelineOperations";

export interface ClipboardClip { clip: Omit<TimelineClip, "id">; offsetUs: number; sourceTrackId: string; sourceTrackType: TrackType }
export interface TimelineClipboard { clips: ClipboardClip[]; spanUs: number }

export function copyClips(project: Pick<EditorProject, "tracks">, clipIds: readonly string[]): TimelineClipboard | null {
  const wanted = new Set(clipIds);
  const found: Array<{ clip: TimelineClip; track: TimelineTrack }> = [];
  for (const track of project.tracks) for (const clip of track.clips) if (wanted.has(clip.id)) found.push({ clip, track });
  if (!found.length) return null;
  const earliest = Math.min(...found.map((f) => f.clip.startUs));
  const latestEnd = Math.max(...found.map((f) => f.clip.startUs + f.clip.durationUs));
  return {
    spanUs: latestEnd - earliest,
    clips: found.map(({ clip, track }) => {
      const body = structuredClone(clip) as Partial<TimelineClip>;
      delete body.id;
      return { clip: body as Omit<TimelineClip, "id">, offsetUs: clip.startUs - earliest, sourceTrackId: track.id, sourceTrackType: track.type };
    }).sort((a, b) => a.offsetUs - b.offsetUs),
  };
}

export function pasteClips(draft: EditorProject, clipboard: TimelineClipboard, atUs: number): string[] {
  const anchor = Math.max(0, Math.round(atUs));
  return clipboard.clips.map((entry) => {
    const startUs = anchor + entry.offsetUs;
    const sameType = draft.tracks.filter((t) => t.type === entry.sourceTrackType);
    const orig = sameType.find((t) => t.id === entry.sourceTrackId);
    const candidates = orig ? [orig, ...sameType.filter((t) => t !== orig)] : sameType;
    const track = candidates.find((t) => !t.locked && hasRoomOnTrack(t.clips, startUs, entry.clip.durationUs)) ?? addTrack(draft, entry.sourceTrackType);
    return addClipToTrackById(draft, track.id, { ...structuredClone(entry.clip), startUs });
  });
}
