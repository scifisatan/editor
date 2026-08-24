/**
 * CRITICAL INVARIANTS — timing model.
 *
 * The entire editor runs on integer-microsecond timing. Floating-point
 * seconds must NEVER leak into the project model. If these tests fail,
 * timeline math (trim/split/seek/export frame scheduling) becomes
 * nondeterministic.
 */
import { describe, expect, it } from "vitest";
import {
  formatTimecode,
  secondsToUs,
  usToSeconds,
  createEmptyProject,
  createCaptionPresets,
} from "@/lib/editor/model/defaults";
import { DEFAULT_TRANSFORM } from "@/lib/editor/model/types";

describe("µs timing conversions", () => {
  it("secondsToUs always returns integers (no float drift)", () => {
    expect(secondsToUs(0.1)).toBe(100_000);
    expect(secondsToUs(1 / 30)).toBe(33_333); // 33333.33… must round, not floor to float
    expect(secondsToUs(1 / 30)).toBeTypeOf("number");
    expect(Number.isInteger(secondsToUs(1 / 30))).toBe(true);
    expect(Number.isInteger(secondsToUs(0.1 + 0.2))).toBe(true);
  });

  it("round-trips seconds ↔ µs within 1µs", () => {
    for (const s of [0, 0.033333, 1.5, 59.999, 1234.5678]) {
      const back = usToSeconds(secondsToUs(s));
      expect(Math.abs(back - s)).toBeLessThan(1e-6);
    }
  });

  it("formatTimecode renders m:ss.mmm", () => {
    expect(formatTimecode(0)).toBe("0:00.000");
    expect(formatTimecode(61_500_000)).toBe("1:01.500");
    expect(formatTimecode(5_999_999)).toBe("0:05.999");
  });
});

describe("project factory", () => {
  it("creates a 9:16 project by default", () => {
    const p = createEmptyProject();
    expect(p.canvas.width).toBe(1080);
    expect(p.canvas.height).toBe(1920);
    expect(p.aspectRatio).toBe("9:16");
  });

  it("creates the five standard tracks exactly once each", () => {
    const p = createEmptyProject();
    const types = p.tracks.map((t) => t.type).sort();
    expect(types).toEqual(["audio", "caption", "cta", "hook", "video"]);
  });

  it("default caption style id refers to an existing preset", () => {
    const p = createEmptyProject();
    expect(p.captionStyles.some((s) => s.id === p.captionStyleId)).toBe(true);
  });
});

describe("caption style presets", () => {
  const REQUIRED = ["minimal", "bold", "highlight", "box", "karaoke", "pop", "hormozi"];

  it("ships all documented presets", () => {
    const ids = createCaptionPresets().map((s) => s.id);
    for (const id of REQUIRED) expect(ids).toContain(id);
  });

  it("every preset has renderable style fields", () => {
    for (const s of createCaptionPresets()) {
      expect(s.fontFamily.length).toBeGreaterThan(0);
      expect(s.fontSize).toBeGreaterThan(0);
      expect(s.fontSize).toBeLessThan(0.2); // fraction of canvas height
      expect(s.fontWeight).toBeGreaterThan(0);
      expect(s.color).toMatch(/^#/);
    }
  });
});

describe("clip transform defaults", () => {
  it("identity transform renders unmodified", () => {
    expect(DEFAULT_TRANSFORM).toEqual({
      x: 0,
      y: 0,
      scaleX: 1,
      scaleY: 1,
      rotation: 0,
      opacity: 1,
    });
  });
});
