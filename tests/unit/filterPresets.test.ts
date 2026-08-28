import { describe, it, expect } from "vitest";
import {
  FILTER_PRESETS,
  getFilterPreset,
  resolveClipFilters,
} from "../../src/lib/render/filterPresets";

describe("filterPresets registry", () => {
  it("contains a 'none' preset and named looks", () => {
    expect(FILTER_PRESETS[0].id).toBe("none");
    const ids = FILTER_PRESETS.map((p) => p.id);
    expect(ids).toContain("sepia");
    expect(ids).toContain("mono");
  });

  it("preset ids are unique", () => {
    const ids = FILTER_PRESETS.map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("getFilterPreset resolves by id and rejects unknown ids", () => {
    expect(getFilterPreset("mono")?.name).toBe("B&W");
    expect(getFilterPreset("does-not-exist")).toBeNull();
    expect(getFilterPreset(undefined)).toBeNull();
  });
});

describe("resolveClipFilters", () => {
  it("returns undefined for unfiltered clips", () => {
    expect(resolveClipFilters({})).toBeUndefined();
    expect(resolveClipFilters({ filterId: "none" })).toBeUndefined();
    expect(resolveClipFilters({ filterId: "unknown" })).toBeUndefined();
  });

  it("returns the full preset at intensity 1", () => {
    const out = resolveClipFilters({ filterId: "mono", filterIntensity: 1 });
    expect(out?.grayscale).toBeCloseTo(1);
  });

  it("lerps from neutral at intermediate intensity", () => {
    // Vivid: saturation 1.35 → at 0.5 intensity, saturation = 1 + 0.35*0.5.
    const out = resolveClipFilters({ filterId: "vivid", filterIntensity: 0.5 });
    expect(out?.saturation).toBeCloseTo(1.175);
    expect(out?.contrast).toBeCloseTo(1.05);
  });

  it("clamps out-of-range intensity", () => {
    const out = resolveClipFilters({ filterId: "mono", filterIntensity: 5 });
    expect(out?.grayscale).toBeCloseTo(1);
    const zero = resolveClipFilters({ filterId: "mono", filterIntensity: -1 });
    expect(zero?.grayscale).toBeCloseTo(0);
  });
});