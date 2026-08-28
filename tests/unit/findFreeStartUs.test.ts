import { describe, it, expect } from "vitest";
import { findFreeStartUs } from "../../src/lib/editor/timeline/TimelineOperations";
import type { TimelineClip } from "../../src/lib/editor/model/types";

function clip(startUs: number, durationUs: number): TimelineClip {
  return { id: `c-${startUs}`, startUs, durationUs };
}

describe("findFreeStartUs", () => {
  it("returns the preferred start on an empty lane", () => {
    expect(findFreeStartUs([], 2_000_000, 1_000_000)).toBe(2_000_000);
  });

  it("returns the preferred start when it fits in a free gap", () => {
    const clips = [clip(0, 1_000_000), clip(5_000_000, 1_000_000)];
    // Gap 1s..5s fits a 2s clip at 2s.
    expect(findFreeStartUs(clips, 2_000_000, 2_000_000)).toBe(2_000_000);
  });

  it("pushes past a clip that overlaps the preferred start", () => {
    const clips = [clip(0, 3_000_000)];
    // Preferred 1s overlaps the 0-3s clip → lands at 3s.
    expect(findFreeStartUs(clips, 1_000_000, 1_000_000)).toBe(3_000_000);
  });

  it("walks multiple overlapping clips to the first free slot", () => {
    const clips = [clip(0, 2_000_000), clip(2_000_000, 2_000_000)];
    expect(findFreeStartUs(clips, 0, 1_000_000)).toBe(4_000_000);
  });

  it("skips a too-short gap and lands after it", () => {
    const clips = [clip(0, 1_000_000), clip(1_500_000, 1_000_000)];
    // Gap 1s..1.5s is only 0.5s — too short for a 1s clip.
    expect(findFreeStartUs(clips, 1_000_000, 1_000_000)).toBe(2_500_000);
  });

  it("clamps a negative preferred start to 0", () => {
    expect(findFreeStartUs([], -5_000_000, 1_000_000)).toBe(0);
  });

  it("appends after the last clip when the preferred start is past everything", () => {
    const clips = [clip(0, 2_000_000)];
    expect(findFreeStartUs(clips, 10_000_000, 1_000_000)).toBe(10_000_000);
  });
});