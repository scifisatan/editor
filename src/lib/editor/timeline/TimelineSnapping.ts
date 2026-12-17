import type { EditorProject } from "../model/types";

export type SnapPointKind = "origin" | "playhead" | "clip-start" | "clip-end";
export interface SnapPoint { us: number; kind: SnapPointKind; clipId?: string }
export interface SnapResult { us: number; point: SnapPoint | null }

export const SNAP_THRESHOLD_PX = 8;
export const snapThresholdUs = (pxPerUs: number) => Math.round(SNAP_THRESHOLD_PX / pxPerUs);

export function collectSnapPoints(project: Pick<EditorProject, "tracks">, opts: { playheadUs: number; excludeClipIds?: Iterable<string> }): SnapPoint[] {
  const excluded = new Set(opts.excludeClipIds ?? []);
  const points: SnapPoint[] = [{ us: 0, kind: "origin" }, { us: opts.playheadUs, kind: "playhead" }];
  for (const track of project.tracks) {
    for (const clip of track.clips) {
      if (excluded.has(clip.id)) continue;
      points.push({ us: clip.startUs, kind: "clip-start", clipId: clip.id }, { us: clip.startUs + clip.durationUs, kind: "clip-end", clipId: clip.id });
    }
  }
  return points;
}

export function resolveSnap(targetUs: number, points: readonly SnapPoint[], maxDistanceUs: number): SnapResult {
  let best: SnapPoint | null = null, bestDist = Infinity;
  for (const p of points) {
    const d = Math.abs(p.us - targetUs);
    if (d <= maxDistanceUs && d < bestDist) { bestDist = d; best = p; }
  }
  return { us: best ? best.us : targetUs, point: best };
}

export function resolveClipSnap(startUs: number, durationUs: number, points: readonly SnapPoint[], maxDistanceUs: number): SnapResult {
  const head = resolveSnap(startUs, points, maxDistanceUs);
  const tail = resolveSnap(startUs + durationUs, points, maxDistanceUs);
  const hd = head.point ? Math.abs(head.us - startUs) : Infinity;
  const td = tail.point ? Math.abs(tail.us - (startUs + durationUs)) : Infinity;
  if (hd === Infinity && td === Infinity) return { us: startUs, point: null };
  if (hd <= td) return { us: Math.max(0, head.us), point: head.point };
  const shifted = tail.us - durationUs;
  return shifted < 0 ? { us: startUs, point: null } : { us: shifted, point: tail.point };
}
