/**
 * CRITICAL INVARIANT — zooming holds a reference time still. → INV-VIEW-001
 *
 * The symptom these guard is "I lost my place": zoom in on a cut and it leaves
 * the screen, or rotate a phone and the timeline lands somewhere else.
 */
import { describe, expect, it } from "vitest";
import {
  anchoredScrollLeft,
  clampZoom,
  fitZoom,
  timeAtViewportPx,
  ZOOM_MAX_PX_PER_SEC,
  ZOOM_MIN_PX_PER_SEC,
} from "@/lib/editor/timeline/TimelineViewport";

/** 60 px/s, expressed the way the timeline stores it. */
const PX_PER_US = 60 / 1e6;

describe("timeAtViewportPx", () => {
  it("reads the time under a viewport position", () => {
    // 120px scrolled + 60px into the viewport = 180px = 3s at 60px/s.
    expect(
      timeAtViewportPx(60, { scrollLeft: 120, pxPerUs: PX_PER_US }),
    ).toBe(3_000_000);
  });

  it("subtracts a pinned gutter before converting", () => {
    // The first 140px of the viewport are the track-name column, so the same
    // pointer position is 140px earlier in content space.
    expect(
      timeAtViewportPx(200, { scrollLeft: 0, pxPerUs: PX_PER_US, gutterPx: 140 }),
    ).toBe(1_000_000);
  });

  it("clamps to zero over the gutter and the pre-roll", () => {
    expect(
      timeAtViewportPx(20, { scrollLeft: 0, pxPerUs: PX_PER_US, gutterPx: 140 }),
    ).toBe(0);
  });

  it("returns 0 rather than Infinity at a degenerate scale", () => {
    expect(timeAtViewportPx(100, { scrollLeft: 0, pxPerUs: 0 })).toBe(0);
  });
});

describe("anchoredScrollLeft", () => {
  it("holds the anchor at the same viewport position when zooming in", () => {
    const before = { scrollLeft: 600, pxPerUs: PX_PER_US, gutterPx: 140 };
    // Whatever sits 300px into the viewport is what the user is looking at.
    const anchorUs = timeAtViewportPx(300, before);
    const toPxPerUs = PX_PER_US * 2;

    const scrollLeft = anchoredScrollLeft(anchorUs, {
      scrollLeft: before.scrollLeft,
      fromPxPerUs: before.pxPerUs,
      toPxPerUs,
    });

    // Same time, same place on screen — that is the whole contract.
    expect(
      timeAtViewportPx(300, { scrollLeft, pxPerUs: toPxPerUs, gutterPx: 140 }),
    ).toBeCloseTo(anchorUs, 6);
  });

  it("holds the anchor when zooming out", () => {
    const before = { scrollLeft: 1200, pxPerUs: PX_PER_US, gutterPx: 140 };
    const anchorUs = timeAtViewportPx(420, before);
    const toPxPerUs = PX_PER_US / 1.4;

    const scrollLeft = anchoredScrollLeft(anchorUs, {
      scrollLeft: before.scrollLeft,
      fromPxPerUs: before.pxPerUs,
      toPxPerUs,
    });

    expect(
      timeAtViewportPx(420, { scrollLeft, pxPerUs: toPxPerUs, gutterPx: 140 }),
    ).toBeCloseTo(anchorUs, 6);
  });

  it("holds a rotation-style rescale, where the viewport width changed", () => {
    // Mobile: pxPerSec is derived from viewport width, so rotating rescales.
    // Anchoring on the viewport centre is what stops the view from jumping.
    const portrait = { scrollLeft: 800, pxPerUs: 48 / 1e6 };
    const centreUs = timeAtViewportPx(195, portrait);
    const landscape = 96 / 1e6;

    const scrollLeft = anchoredScrollLeft(centreUs, {
      scrollLeft: portrait.scrollLeft,
      fromPxPerUs: portrait.pxPerUs,
      toPxPerUs: landscape,
    });

    expect(
      timeAtViewportPx(195, { scrollLeft, pxPerUs: landscape }),
    ).toBeCloseTo(centreUs, 6);
  });

  it("is a no-op when the scale does not change", () => {
    expect(
      anchoredScrollLeft(5_000_000, {
        scrollLeft: 640,
        fromPxPerUs: PX_PER_US,
        toPxPerUs: PX_PER_US,
      }),
    ).toBe(640);
  });

  it("never returns a negative scroll offset", () => {
    // Anchored near the start and zooming out hard: the ideal offset is
    // negative, and the container would clamp it to 0 behind our back.
    // 1s anchored at 60px/s sits 60px in; at 7.5px/s it wants to sit 7.5px in,
    // so the ideal offset is 10 - 52.5 = -42.5.
    expect(
      anchoredScrollLeft(1_000_000, {
        scrollLeft: 10,
        fromPxPerUs: PX_PER_US,
        toPxPerUs: PX_PER_US / 8,
      }),
    ).toBe(0);
  });
});

describe("fit shows the whole edit without horizontal hunting", () => {
  it("fits a three-minute video into a laptop-width timeline", () => {
    const z = fitZoom(182_580_000, 1100)!;
    // Whole project, plus the end margin, inside the lanes.
    expect(182.58 * z + 32).toBeLessThanOrEqual(1100);
    expect(182.58 * z + 32).toBeGreaterThan(1099);
  });

  it("does not zoom past the maximum on a very short clip", () => {
    expect(fitZoom(200_000, 1100)).toBe(ZOOM_MAX_PX_PER_SEC);
  });

  it("returns null for an empty project or a zero-width timeline", () => {
    expect(fitZoom(0, 1100)).toBeNull();
    expect(fitZoom(5_000_000, 0)).toBeNull();
  });

  it("clamps to the documented bounds", () => {
    expect(clampZoom(0.1)).toBe(ZOOM_MIN_PX_PER_SEC);
    expect(clampZoom(10_000)).toBe(ZOOM_MAX_PX_PER_SEC);
  });
});
