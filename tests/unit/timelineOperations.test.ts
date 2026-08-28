/**
 * CRITICAL INVARIANTS — timeline editing operations.
 *
 * These operations back every editing gesture (drag, trim handles, S to
 * split, Del, merge). They mutate a *draft* project; the store clones before
 * applying. If any of these break, user edits corrupt the timeline.
 */
import { describe, expect, it } from "vitest";
import {
  MIN_CLIP_DURATION_US,
  reconcileCaptionWords,
  deleteClip,
  mergeCaptionClips,
  moveClip,
  splitClipAt,
  trimClip,
  trimClipToSide,
} from "@/lib/editor/timeline/TimelineOperations";
import type { EditorProject, TimelineClip, TimelineTrack } from "@/lib/editor/model/types";

const US = 1e6;

function track(type: TimelineTrack["type"], id: string, clips: TimelineClip[]): TimelineTrack {
  return { id, type, name: type, clips };
}

function project(tracks: TimelineTrack[]): EditorProject {
  return {
    id: "p1",
    name: "test",
    createdAt: 0,
    updatedAt: 0,
    canvas: { width: 1080, height: 1920, fps: 30, backgroundColor: "#000" },
    aspectRatio: "9:16",
    tracks,
    mediaAssets: [],
    captionStyleId: "x",
    captionStyles: [],
  };
}

function videoClip(id: string, startUs: number, durationUs: number, sourceStartUs = 0) {
  return {
    id,
    startUs,
    durationUs,
    sourceStartUs,
    sourceDurationUs: durationUs,
    assetId: "asset-1",
  };
}

describe("splitClipAt", () => {
  it("splits a video clip into two, adjusting source times", () => {
    const proj = project([track("video", "t1", [videoClip("v1", 1 * US, 4 * US, 10 * US)])]);
    const result = splitClipAt(proj, "v1", 3 * US);
    expect(result).not.toBeNull();
    const left = result!.left;
    const right = result!.right;
    expect(left.startUs).toBe(1 * US);
    expect(left.durationUs).toBe(2 * US);
    expect(left.sourceStartUs).toBe(10 * US);
    expect(left.sourceDurationUs).toBe(2 * US);

    expect(right.startUs).toBe(3 * US);
    expect(right.durationUs).toBe(2 * US);
    expect(right.sourceStartUs).toBe(12 * US); // 10s + 2s local
    expect(right.sourceDurationUs).toBe(2 * US);

    // Total source coverage is preserved.
    expect(left.sourceDurationUs! + right.sourceDurationUs!).toBe(4 * US);
  });

  it("generates new ids for both halves", () => {
    const proj = project([track("video", "t1", [videoClip("v1", 0, 4 * US)])]);
    const result = splitClipAt(proj, "v1", 2 * US)!;
    expect(result.left.id).not.toBe("v1");
    expect(result.right.id).not.toBe("v1");
    expect(result.left.id).not.toBe(result.right.id);
  });

  it("rejects splits at or outside clip boundaries", () => {
    const proj = project([track("video", "t1", [videoClip("v1", 1 * US, 4 * US)])]);
    expect(splitClipAt(proj, "v1", 1 * US)).toBeNull(); // at start
    expect(splitClipAt(proj, "v1", 5 * US)).toBeNull(); // at end
    expect(splitClipAt(proj, "v1", 0)).toBeNull(); // before
    expect(splitClipAt(proj, "v1", 99 * US)).toBeNull(); // after
  });

  it("splits a caption clip and partitions word timings", () => {
    const words = [
      { text: "Hello", startUs: 0, endUs: 500_000 },
      { text: "world", startUs: 500_000, endUs: 1 * US },
      { text: "again", startUs: 1 * US, endUs: 1.5 * US },
    ];
    const captionClip = {
      id: "c1",
      startUs: 0,
      durationUs: 2 * US,
      caption: { text: "Hello world again", words },
    };
    const proj = project([track("caption", "t1", [captionClip])]);
    const result = splitClipAt(proj, "c1", 1.2 * US)!;

    // Left keeps words that ended before the split point.
    expect(result.left.caption!.words.map((w) => w.text)).toEqual(["Hello", "world"]);
    // Right keeps words spoken after the split, re-timed CLIP-RELATIVE to the
    // new clip's start ("again": absolute 1.0–1.5s, right clip starts 1.2s →
    // relative 0–0.3s, start clamped from -0.2s).
    expect(result.right.caption!.words.map((w) => w.text)).toEqual(["again"]);
    expect(result.right.caption!.words[0].startUs).toBe(0);
    expect(result.right.caption!.words[0].endUs).toBe(0.3 * US);
    // Right clip text reflects its remaining words.
    expect(result.right.caption!.text).toBe("again");
    expect(result.left.caption!.text).toBe("Hello world");
    // Left words keep their clip-relative timings (left clip start unchanged).
    expect(result.left.caption!.words.map((w) => w.startUs)).toEqual([0, 500_000]);
  });

  it("does not mutate the original clip object identity in the track (replaces with two)", () => {
    const original = videoClip("v1", 0, 4 * US);
    const proj = project([track("video", "t1", [original])]);
    splitClipAt(proj, "v1", 2 * US);
    const clips = proj.tracks[0].clips;
    expect(clips).toHaveLength(2);
    expect(clips.find((c) => c.id === "v1")).toBeUndefined();
  });
});

describe("trimClip", () => {
  it("trims the head: start advances, source advances, duration shrinks", () => {
    const proj = project([track("video", "t1", [videoClip("v1", 1 * US, 4 * US, 5 * US)])]);
    trimClip(proj, "v1", { newStartUs: 2 * US, newDurationUs: 3 * US });
    const c = proj.tracks[0].clips[0];
    expect(c.startUs).toBe(2 * US);
    expect(c.durationUs).toBe(3 * US);
    expect(c.sourceStartUs).toBe(6 * US);
    expect(c.sourceDurationUs).toBe(3 * US);
  });

  it("trims the tail but never beyond available source", () => {
    const proj = project([track("video", "t1", [videoClip("v1", 0, 2 * US, 0)])]);
    trimClip(proj, "v1", { newDurationUs: 10 * US }); // request beyond source
    const c = proj.tracks[0].clips[0];
    expect(c.durationUs).toBe(2 * US); // clamped to source duration
  });

  it("never trims below the minimum clip duration", () => {
    const proj = project([track("video", "t1", [videoClip("v1", 0, 4 * US)])]);
    trimClip(proj, "v1", { newDurationUs: 1 }); // absurdly small
    expect(proj.tracks[0].clips[0].durationUs).toBeGreaterThanOrEqual(MIN_CLIP_DURATION_US);
  });

  it("head-trim cannot push start below zero", () => {
    const proj = project([track("video", "t1", [videoClip("v1", 0, 4 * US)])]);
    trimClip(proj, "v1", { newStartUs: -5 * US, newDurationUs: 4 * US });
    expect(proj.tracks[0].clips[0].startUs).toBeGreaterThanOrEqual(0);
  });

  it("stops head and tail trims at neighbouring clips", () => {
    const laneClip = (id: string, startUs: number, durationUs: number) => ({
      id,
      startUs,
      durationUs,
      assetId: "asset-1",
    });
    const proj = project([
      track("video", "t1", [
        laneClip("before", 0, 2 * US),
        laneClip("target", 3 * US, 2 * US),
        laneClip("after", 6 * US, 2 * US),
      ]),
    ]);

    trimClip(proj, "target", { newStartUs: 1 * US });
    expect(proj.tracks[0].clips.find((clip) => clip.id === "target")!.startUs).toBe(2 * US);

    trimClip(proj, "target", { newDurationUs: 10 * US });
    const target = proj.tracks[0].clips.find((clip) => clip.id === "target")!;
    expect(target.startUs + target.durationUs).toBe(6 * US);
  });
});

describe("moveClip", () => {
  it("moves a clip and clamps to non-negative positions", () => {
    const proj = project([track("video", "t1", [videoClip("v1", 1 * US, 1 * US)])]);
    moveClip(proj, "v1", 5 * US);
    expect(proj.tracks[0].clips[0].startUs).toBe(5 * US);

    moveClip(proj, "v1", -3 * US);
    expect(proj.tracks[0].clips[0].startUs).toBe(0);
  });

  it("stops a move at the nearest free edge instead of overlapping", () => {
    const proj = project([
      track("video", "t1", [
        videoClip("left", 0, 2 * US),
        videoClip("target", 3 * US, US),
        videoClip("right", 5 * US, 2 * US),
      ]),
    ]);
    moveClip(proj, "target", 5.5 * US);
    // The desired position is inside "right". The closest valid edge is
    // after it, at 7s (rather than stacking the clips at 5.5s).
    expect(proj.tracks[0].clips.find((clip) => clip.id === "target")!.startUs).toBe(7 * US);
  });
});

describe("deleteClip", () => {
  it("removes only the target clip and reports success", () => {
    const proj = project([
      track("video", "t1", [videoClip("v1", 0, US), videoClip("v2", US, US)]),
    ]);
    expect(deleteClip(proj, "v1")).toBe(true);
    expect(proj.tracks[0].clips.map((c) => c.id)).toEqual(["v2"]);
    expect(deleteClip(proj, "nope")).toBe(false);
  });
});

describe("caption word timing integrity (H2/M5)", () => {
  function captionProject() {
    return project([
      track("caption", "t1", [
        {
          id: "c1",
          startUs: 2 * US,
          durationUs: 2 * US,
          caption: {
            text: "Hello world",
            words: [
              { text: "Hello", startUs: 0, endUs: 1 * US },
              { text: "world", startUs: 1 * US, endUs: 2 * US },
            ],
          },
        },
      ]),
    ]);
  }

  it("H2: moving a caption keeps word highlighting aligned (words are clip-relative)", () => {
    const proj = captionProject();
    moveClip(proj, "c1", 10 * US);
    const clip = proj.tracks[0].clips[0];
    // Word times are relative — moving the clip must NOT change them.
    expect(clip.caption!.words.map((w) => w.startUs)).toEqual([0, 1 * US]);
  });

  it("H2: head-trimming a caption shifts word times with the content", () => {
    const proj = captionProject();
    // Trim head by 0.5s: clip now starts at 2.5s, "Hello" is half consumed.
    trimClip(proj, "c1", { newStartUs: 2.5 * US, newDurationUs: 1.5 * US });
    const words = proj.tracks[0].clips[0].caption!.words;
    // Words shift back by 0.5s relative to the clip; "Hello" (ends at 1.0s
    // shifted to 0.5s) survives, nothing starts before zero.
    expect(words.map((w) => w.text)).toEqual(["Hello", "world"]);
    expect(words[0].startUs).toBe(0);
    expect(words[0].endUs).toBe(0.5 * US);
    expect(words[1].startUs).toBe(0.5 * US);
  });

  it("H2: tail-trimming drops words beyond the new duration", () => {
    const proj = captionProject();
    trimClip(proj, "c1", { newDurationUs: 1 * US });
    const words = proj.tracks[0].clips[0].caption!.words;
    expect(words.map((w) => w.text)).toEqual(["Hello"]);
    expect(words[0].endUs).toBe(1 * US);
  });

  it("M5: editing caption text reconciles word timings (no positional drift)", () => {
    const words = [
      { text: "Hello", startUs: 0, endUs: 1e6 },
      { text: "world", startUs: 1e6, endUs: 2e6 },
    ];
    // Delete "Hello": "world" keeps its own timing, nothing drifts.
    const result = reconcileCaptionWords(words, "world");
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({ text: "world", startUs: 1e6, endUs: 2e6 });
  });

  it("M5: inserted words interpolate timing after the preceding word", () => {
    const words = [{ text: "Hello", startUs: 0, endUs: 1e6 }];
    const result = reconcileCaptionWords(words, "Hello big world");
    expect(result).toHaveLength(3);
    expect(result[0].startUs).toBe(0);
    expect(result[1].startUs).toBe(1e6); // after "Hello"
    expect(result[2].startUs).toBe(1.3e6);
  });
});

describe("mergeCaptionClips", () => {
  function captionPair(gapUs: number) {
    return project([
      track("caption", "t1", [
        { id: "c1", startUs: 0, durationUs: US, caption: { text: "one", words: [{ text: "one", startUs: 0, endUs: US }] } },
        {
          id: "c2",
          startUs: US + gapUs,
          durationUs: US,
          caption: { text: "two", words: [{ text: "two", startUs: US + gapUs, endUs: US + gapUs + US }] },
        },
      ]),
    ]);
  }

  it("merges adjacent captions: text joined, words concatenated, second removed", () => {
    const proj = captionPair(100_000);
    expect(mergeCaptionClips(proj, "c1", "c2")).toBe(true);
    const clips = proj.tracks[0].clips;
    expect(clips).toHaveLength(1);
    expect(clips[0].caption!.text).toBe("one two");
    expect(clips[0].caption!.words.map((w) => w.text)).toEqual(["one", "two"]);
    // Merged duration spans both clips.
    expect(clips[0].durationUs).toBe(US + 100_000 + US - 0);
  });

  it("refuses to merge captions separated by more than 300ms", () => {
    const proj = captionPair(500_000);
    expect(mergeCaptionClips(proj, "c1", "c2")).toBe(false);
    expect(proj.tracks[0].clips).toHaveLength(2); // unchanged
  });

  it("refuses to merge non-caption clips", () => {
    const proj = project([track("video", "t1", [videoClip("v1", 0, US), videoClip("v2", US, US)])]);
    expect(mergeCaptionClips(proj, "v1", "v2")).toBe(false);
  });

  it("merges regardless of argument order", () => {
    const proj = captionPair(100_000);
    expect(mergeCaptionClips(proj, "c2", "c1")).toBe(true);
    expect(proj.tracks[0].clips[0].caption!.text).toBe("one two");
  });
});

describe("trimClipToSide (split-and-remove, Q/W)", () => {
  it("keeping the right advances the source offset", () => {
    const p = project([
      track("video", "t1", [
        { id: "a", startUs: 2 * US, durationUs: 6 * US, sourceStartUs: 1 * US, sourceDurationUs: 6 * US },
      ]),
    ]);
    expect(trimClipToSide(p, "a", 5 * US, "right")).toBe(true);
    const c = p.tracks[0].clips[0];
    expect(c.startUs).toBe(5 * US);
    expect(c.durationUs).toBe(3 * US);
    // The 3s of media that got cut off the head must be consumed from the
    // source too, or the clip plays the wrong frames.
    expect(c.sourceStartUs).toBe(4 * US);
  });

  it("keeping the left shortens without touching the source offset", () => {
    const p = project([
      track("video", "t1", [
        { id: "a", startUs: 2 * US, durationUs: 6 * US, sourceStartUs: 1 * US, sourceDurationUs: 6 * US },
      ]),
    ]);
    expect(trimClipToSide(p, "a", 5 * US, "left")).toBe(true);
    const c = p.tracks[0].clips[0];
    expect(c.startUs).toBe(2 * US);
    expect(c.durationUs).toBe(3 * US);
    expect(c.sourceStartUs).toBe(1 * US);
  });

  it("refuses a position outside the clip, leaving it untouched", () => {
    const p = project([track("video", "t1", [{ id: "a", startUs: 2 * US, durationUs: 6 * US }])]);
    expect(trimClipToSide(p, "a", 20 * US, "left")).toBe(false);
    expect(p.tracks[0].clips[0].durationUs).toBe(6 * US);
  });

  it("refuses exactly on an edge — the result would be an empty clip", () => {
    const p = project([track("video", "t1", [{ id: "a", startUs: 2 * US, durationUs: 6 * US }])]);
    expect(trimClipToSide(p, "a", 2 * US, "right")).toBe(false);
    expect(trimClipToSide(p, "a", 8 * US, "left")).toBe(false);
  });
});
