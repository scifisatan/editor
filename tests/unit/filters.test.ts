import { describe, it, expect } from "vitest";
import { buildFilterString } from "../../src/lib/render/filters";
import { DEFAULT_FILTERS_NEUTRAL } from "../../src/lib/editor/model/types";

describe("buildFilterString", () => {
  it("returns 'none' for undefined filters", () => {
    expect(buildFilterString(undefined, 1000)).toBe("none");
  });

  it("returns 'none' for all-neutral filters", () => {
    expect(buildFilterString(DEFAULT_FILTERS_NEUTRAL, 1000)).toBe("none");
  });

  it("emits only the non-neutral adjustments", () => {
    expect(
      buildFilterString({ brightness: 1.2, saturation: 0 }, 1000),
    ).toBe("brightness(1.2) saturate(0)");
  });

  it("scales blur from a canvas-height fraction to pixels", () => {
    expect(buildFilterString({ blurPx: 0.02 }, 1000)).toBe("blur(20.00px)");
    expect(buildFilterString({ blurPx: 0.02 }, 2000)).toBe("blur(40.00px)");
  });

  it("emits hue rotation in degrees", () => {
    expect(buildFilterString({ hueRotateDeg: -90 }, 1000)).toBe(
      "hue-rotate(-90deg)",
    );
  });

  it("combines multiple adjustments in a single string", () => {
    const str = buildFilterString(
      { brightness: 1.1, contrast: 0.9, grayscale: 1, sepia: 0.5 },
      1000,
    );
    expect(str).toBe("brightness(1.1) contrast(0.9) grayscale(1) sepia(0.5)");
  });

  it("clamps out-of-range values", () => {
    expect(buildFilterString({ brightness: 99 }, 1000)).toBe("brightness(2)");
    expect(buildFilterString({ grayscale: 5 }, 1000)).toBe("grayscale(1)");
  });
});