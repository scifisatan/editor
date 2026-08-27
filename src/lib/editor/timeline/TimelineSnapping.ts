/**
 * Timeline snapping.
 *
 * Snapping used to live inline in the track row: it worked, but it was
 * invisible (nothing told you WHY a clip jumped) and it skipped every clip on
 * the dragged clip's own lane — which excluded the single most common snap in
 * an editor, butt-joining a clip against its neighbour.
 *
 * This module fixes both. `resolveSnap` returns the point it snapped to, not
 * just the time, so the UI can draw an indicator, and exclusion is per-CLIP
 * rather than per-track.
 */
import type { EditorProject } from "../model/types";

export type SnapPointKind = "origin" | "playhead" | "clip-start" | "clip-end";

export interface SnapPoint {
  us: number;
  kind: SnapPointKind;
  clipId?: string;
}

export interface SnapResult {
  /** The time to use — the snap point's time, or `targetUs` when nothing was near. */
  us: number;
  /** The point that captured the value, or null when nothing was in range. */
  point: SnapPoint | null;
}

/** Capture radius in screen pixels. Constant in px, not in time, so the
 *  snap feels the same at every zoom level. */
export const SNAP_THRESHOLD_PX = 8;

/** Converts the pixel capture radius into microseconds at the current zoom. */
export function snapThresholdUs(pxPerUs: number): number {
  return Math.round(SNAP_THRESHOLD_PX / pxPerUs);
}

/**
 * Every position a dragged edge can latch onto: the timeline origin, the
 * playhead, and both edges of every clip except the ones being dragged.
 */
export function collectSnapPoints(
  project: Pick<EditorProject, "tracks">,
  opts: { playheadUs: number; excludeClipIds?: Iterable<string> },
): SnapPoint[] {
  const excluded = new Set(opts.excludeClipIds ?? []);
  const points: SnapPoint[] = [
    { us: 0, kind: "origin" },
    { us: opts.playheadUs, kind: "playhead" },
  ];
  for (const track of project.tracks) {
    for (const clip of track.clips) {
      // Only the clips actually moving are excluded — a clip's neighbours on
      // its OWN lane are the most useful snap targets there are.
      if (excluded.has(clip.id)) continue;
      points.push({ us: clip.startUs, kind: "clip-start", clipId: clip.id });
      points.push({
        us: clip.startUs + clip.durationUs,
        kind: "clip-end",
        clipId: clip.id,
      });
    }
  }
  return points;
}

/** Nearest point within `maxDistanceUs`, or the input time untouched. */
export function resolveSnap(
  targetUs: number,
  points: readonly SnapPoint[],
  maxDistanceUs: number,
): SnapResult {
  let best: SnapPoint | null = null;
  let bestDistance = Infinity;
  for (const point of points) {
    const distance = Math.abs(point.us - targetUs);
    if (distance <= maxDistanceUs && distance < bestDistance) {
      bestDistance = distance;
      best = point;
    }
  }
  return { us: best ? best.us : targetUs, point: best };
}

/**
 * Snapping for a whole clip being moved: BOTH edges are candidates, and
 * whichever lands closer to a snap point wins. Returns the resulting start
 * time plus the point that captured it, so the caller can render an indicator
 * at the edge that actually snapped.
 */
export function resolveClipSnap(
  startUs: number,
  durationUs: number,
  points: readonly SnapPoint[],
  maxDistanceUs: number,
): SnapResult {
  const head = resolveSnap(startUs, points, maxDistanceUs);
  const tail = resolveSnap(startUs + durationUs, points, maxDistanceUs);

  const headDistance = head.point ? Math.abs(head.us - startUs) : Infinity;
  const tailDistance = tail.point
    ? Math.abs(tail.us - (startUs + durationUs))
    : Infinity;

  if (headDistance === Infinity && tailDistance === Infinity) {
    return { us: startUs, point: null };
  }
  if (headDistance <= tailDistance) {
    return { us: Math.max(0, head.us), point: head.point };
  }
  // Tail snap: the clip keeps its length, so the start moves back by it.
  // Clamping at 0 would silently break the snap it just made, so a tail snap
  // that would push the clip before the origin is refused outright.
  const shifted = tail.us - durationUs;
  if (shifted < 0) return { us: startUs, point: null };
  return { us: shifted, point: tail.point };
}
