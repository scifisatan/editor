/**
 * CRITICAL INVARIANTS — timeline snapping.
 *
 * Snapping decides where a dragged clip actually lands, so a wrong answer here
 * silently corrupts timing on every drag. The cases that matter:
 *  - a dragged clip must NOT snap to its own edges (it would pin in place)
 *  - it MUST see clips on its own lane (butt-joining neighbours is the point)
 *  - the closer of the two edges wins
 *  - a tail snap must not push the clip before the origin
 */
import { describe, expect, it } from "vitest";
import {
  collectSnapPoints,
  resolveClipSnap,
  resolveSnap,
  snapThresholdUs,
  type SnapPoint,
} from "@/lib/editor/timeline/TimelineSnapping";
import type { EditorProject, TimelineClip, TimelineTrack } from "@/lib/editor/model/types";

const US = 1e6;

function clip(id: string, startUs: number, durationUs: number): TimelineClip {
  return { id, startUs, durationUs };
}

function tracks(...t: Array<[string, TimelineClip[]]>): Pick<EditorProject, "tracks"> {
  return {
    tracks: t.map(([id, clips]) => ({
      id,
      type: "video",
      name: id,
      clips,
    })) as TimelineTrack[],
  };
}

describe("collectSnapPoints", () => {
  it("always offers the origin and the playhead", () => {
    const points = collectSnapPoints(tracks(["t1", []]), { playheadUs: 3 * US });
    expect(points).toContainEqual({ us: 0, kind: "origin" });
    expect(points).toContainEqual({ us: 3 * US, kind: "playhead" });
  });

  it("offers both edges of every clip", () => {
    const points = collectSnapPoints(tracks(["t1", [clip("a", 2 * US, 1 * US)]]), {
      playheadUs: 0,
    });
    expect(points).toContainEqual({ us: 2 * US, kind: "clip-start", clipId: "a" });
    expect(points).toContainEqual({ us: 3 * US, kind: "clip-end", clipId: "a" });
  });

  it("excludes only the dragged clip, not its whole lane", () => {
    const project = tracks(["t1", [clip("dragged", 0, US), clip("neighbour", 5 * US, US)]]);
    const points = collectSnapPoints(project, {
      playheadUs: 0,
      excludeClipIds: ["dragged"],
    });
    // The dragged clip contributes nothing...
    expect(points.some((p) => p.clipId === "dragged")).toBe(false);
    // ...but the clip beside it on the SAME lane still does. Excluding the
    // whole track (the old behaviour) made butt-joining impossible.
    expect(points).toContainEqual({ us: 5 * US, kind: "clip-start", clipId: "neighbour" });
    expect(points).toContainEqual({ us: 6 * US, kind: "clip-end", clipId: "neighbour" });
  });
});

describe("snapThresholdUs", () => {
  it("is constant in pixels, so the feel is zoom-independent", () => {
    // 60 px/s → 60e-6 px/µs; 8px of capture radius is ~133ms.
    expect(snapThresholdUs(60 / 1e6)).toBe(133_333);
    // Zoom in 10×, and the same 8px covers a tenth of the time.
    expect(snapThresholdUs(600 / 1e6)).toBe(13_333);
  });
});

describe("resolveSnap", () => {
  const points: SnapPoint[] = [
    { us: 0, kind: "origin" },
    { us: 5 * US, kind: "playhead" },
    { us: 5.1 * US, kind: "clip-start" },
  ];

  it("returns the input untouched when nothing is in range", () => {
    const result = resolveSnap(2 * US, points, 100_000);
    expect(result.us).toBe(2 * US);
    expect(result.point).toBeNull();
  });

  it("latches onto the nearest point within range", () => {
    const result = resolveSnap(5.06 * US, points, 100_000);
    expect(result.us).toBe(5.1 * US);
    expect(result.point?.kind).toBe("clip-start");
  });

  it("reports the point, so the UI can say why the value moved", () => {
    expect(resolveSnap(4.95 * US, points, 100_000).point).toEqual({
      us: 5 * US,
      kind: "playhead",
    });
  });
});

describe("resolveClipSnap", () => {
  const points: SnapPoint[] = [
    { us: 0, kind: "origin" },
    { us: 10 * US, kind: "clip-end", clipId: "a" },
  ];

  it("snaps the head when the head is closer", () => {
    const result = resolveClipSnap(10.05 * US, 2 * US, points, 100_000);
    expect(result.us).toBe(10 * US);
    expect(result.point?.kind).toBe("clip-end");
  });

  it("snaps the tail, shifting the start back by the clip length", () => {
    // Clip is 2s long ending at 10.04s — its TAIL is what's near the snap.
    const result = resolveClipSnap(8.04 * US, 2 * US, points, 100_000);
    expect(result.us).toBe(8 * US);
    expect(result.point?.kind).toBe("clip-end");
  });

  it("keeps the clip's length: a tail snap never resizes it", () => {
    const startUs = 8.04 * US;
    const durationUs = 2 * US;
    const result = resolveClipSnap(startUs, durationUs, points, 100_000);
    expect(result.us + durationUs).toBe(10 * US);
  });

  it("refuses a tail snap that would push the clip before zero", () => {
    // Clamping to 0 would break the very snap it just claimed to make, so the
    // snap is declined outright instead.
    //
    // Note this needs a point set with no origin: when the origin IS present
    // (as it is in every real drag) a clip near zero snaps its HEAD there
    // first, and the head snap always wins — see the test below.
    const noOrigin: SnapPoint[] = [{ us: 9.95 * US, kind: "clip-end" }];
    const result = resolveClipSnap(0, 10 * US, noOrigin, 100_000);
    expect(result.us).toBe(0);
    expect(result.point).toBeNull();
  });

  it("prefers the head snap when both edges are in range", () => {
    // Head is 40ms from the origin, tail 60ms from the 10s mark. Closest wins.
    const twoWay: SnapPoint[] = [
      { us: 0, kind: "origin" },
      { us: 10.1 * US, kind: "clip-end" },
    ];
    const result = resolveClipSnap(0.04 * US, 10 * US, twoWay, 100_000);
    expect(result.us).toBe(0);
    expect(result.point?.kind).toBe("origin");
  });

  it("returns the input untouched when neither edge is near anything", () => {
    const result = resolveClipSnap(4 * US, 1 * US, points, 100_000);
    expect(result.us).toBe(4 * US);
    expect(result.point).toBeNull();
  });
});
