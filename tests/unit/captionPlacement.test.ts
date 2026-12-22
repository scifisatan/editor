import { describe, expect, it } from "vitest";
import { placeTranscripts } from "@/lib/editor/timeline/captionPlacement";
import type { TimelineClip, Transcript } from "@/lib/editor/model/types";

const S = 1e6;
const clip = (id: string, start: number, dur: number, source = 0): TimelineClip => ({
  id, assetId: "asset", startUs: start * S, durationUs: dur * S, sourceStartUs: source * S,
});
const phrase = (start: number, ...words: string[]): Transcript["segments"][number] => ({
  id: `${start}`, startUs: start * S, endUs: (start + words.length) * S, text: words.join(" "),
  words: words.map((text, i) => ({ text, startUs: (start + i) * S, endUs: (start + i + 1) * S })),
});
const shown = (placed: ReturnType<typeof placeTranscripts>) =>
  placed.map((c) => [c.startUs / S, c.durationUs / S, c.caption!.text]);

describe("captions follow edits made while transcribing (INV-CAPTION-007)", () => {
  const src = clip("a", 5, 6, 2);
  const heard: Transcript[] = [{ segments: [phrase(0, "one", "two"), phrase(3, "three", "four")] }];

  it("places phrases at the clip, with words relative to the caption", () => {
    const placed = placeTranscripts({ clips: [src] }, { clips: [src] }, [src], heard);
    expect(shown(placed)).toEqual([[5, 2, "one two"], [8, 2, "three four"]]);
    expect(placed[1].caption!.words).toEqual([
      { text: "three", startUs: 0, endUs: S },
      { text: "four", startUs: S, endUs: 2 * S },
    ]);
  });

  it("gives both halves their own captions when the clip was split", () => {
    const placed = placeTranscripts({ clips: [clip("a", 5, 3, 2), clip("b", 20, 3, 5)] }, { clips: [src] }, [src], heard);
    expect(shown(placed)).toEqual([[5, 2, "one two"], [20, 2, "three four"]]);
  });

  it("drops words that were trimmed away, keeping the ones still heard", () => {
    // Trimmed to start at "two".
    const placed = placeTranscripts({ clips: [clip("a", 5, 5, 3)] }, { clips: [src] }, [src], heard);
    expect(shown(placed)).toEqual([[5, 1, "two"], [7, 2, "three four"]]);
  });

  it("adds nothing for a clip that was deleted", () => {
    expect(placeTranscripts({ clips: [] }, { clips: [src] }, [src], heard)).toEqual([]);
  });

  it("does not caption the same line twice when one file is used by two clips", () => {
    const a = clip("a", 0, 2), b = clip("b", 2, 2);
    const each: Transcript[] = [{ segments: [phrase(0, "hi")] }, { segments: [phrase(0, "hi")] }];
    expect(shown(placeTranscripts({ clips: [a, b] }, { clips: [a, b] }, [a, b], each))).toEqual([[0, 1, "hi"], [2, 1, "hi"]]);
  });

  it("does not caption a muted clip just because it plays the same file", () => {
    const muted = { ...clip("m", 20, 6, 2), gain: 0 };
    const lane = { clips: [src, muted] };
    expect(shown(placeTranscripts(lane, lane, [src], heard))).toEqual([[5, 2, "one two"], [8, 2, "three four"]]);
  });
});
