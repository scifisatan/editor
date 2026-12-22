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
  deleteClips,
  mergeCaptionClips,
  moveClip,
  splitClipAt,
  resolveTrim,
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

describe("a trim handle stops where the footage or a neighbour stops it (INV-TIME-003)", () => {
  const end = (c: TimelineClip) => c.startUs + c.durationUs;

  it("pulling the head of an untrimmed clip left does not slide the clip along the lane", () => {
    const proj = project([track("video", "t1", [videoClip("v1", 5 * US, 4 * US, 0)])]);
    trimClip(proj, "v1", { newStartUs: 3 * US, newDurationUs: 6 * US });
    const c = proj.tracks[0].clips[0];
    expect([c.startUs, end(c)]).toEqual([5 * US, 9 * US]);
    expect(c.sourceStartUs).toBe(0);
  });

  it("recovers exactly the footage that was trimmed off, and no more", () => {
    const proj = project([track("video", "t1", [videoClip("v1", 5 * US, 4 * US, 1 * US)])]);
    trimClip(proj, "v1", { newStartUs: 2 * US, newDurationUs: 7 * US });
    const c = proj.tracks[0].clips[0];
    expect([c.startUs, end(c), c.sourceStartUs, c.sourceDurationUs]).toEqual([4 * US, 9 * US, 0, 5 * US]);
  });

  it("a head stopped by its neighbour leaves the tail alone", () => {
    const tail = { ...videoClip("v2", 3 * US, 3 * US, 5 * US), sourceDurationUs: 10 * US };
    const proj = project([track("video", "t1", [videoClip("v1", 0, 2 * US), tail])]);
    trimClip(proj, "v2", { newStartUs: 1 * US, newDurationUs: 5 * US });
    const c = proj.tracks[0].clips.find((x) => x.id === "v2")!;
    expect([c.startUs, end(c)]).toEqual([2 * US, 6 * US]);
  });

  it("the drag preview and the commit agree", () => {
    const proj = project([track("video", "t1", [videoClip("v1", 5 * US, 4 * US, 1 * US)])]);
    const opts = { newStartUs: 1.5 * US };
    const preview = resolveTrim(proj.tracks[0].clips, proj.tracks[0].clips[0], opts);
    trimClip(proj, "v1", opts);
    expect(proj.tracks[0].clips[0]).toMatchObject(preview);
  });
});

describe("fixing a typo in a caption (INV-CAPTION-001)", () => {
  it("the corrected word lights up when the misspelled one was spoken", () => {
    const words = [
      { text: "I", startUs: 0, endUs: 200_000 },
      { text: "teh", startUs: 200_000, endUs: 500_000 },
      { text: "best", startUs: 500_000, endUs: 900_000 },
    ];
    expect(reconcileCaptionWords(words, "I the best")).toEqual([words[0], { ...words[1], text: "the" }, words[2]]);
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

describe("deleting footage closes the hole it leaves (INV-TIME-004)", () => {
  const cap = (id: string, startUs: number, durationUs: number): TimelineClip => ({
    id, startUs, durationUs, caption: { text: id, words: [] },
  });
  const starts = (t: TimelineTrack) => Object.fromEntries(t.clips.map((c) => [c.id, c.startUs / US]));
  /** a 0–4, b 4–7, c 7–10 on the main lane. */
  const main = () =>
    track("video", "main", [videoClip("a", 0, 4 * US), videoClip("b", 4 * US, 3 * US), videoClip("c", 7 * US, 3 * US)]);

  it("pulls later footage back and takes the deleted clip's captions with it", () => {
    const proj = project([
      track("caption", "cap", [cap("in-a", 1 * US, US), cap("in-b", 5 * US, US), cap("in-c", 8 * US, US)]),
      main(),
    ]);
    const result = deleteClips(proj, ["b"]);
    expect(starts(proj.tracks[1])).toEqual({ a: 0, c: 4 });
    expect(starts(proj.tracks[0])).toEqual({ "in-a": 1, "in-c": 5 });
    expect(result.captionsRemoved).toBe(1);
    expect([3, 5, 9].map((t) => result.mapTime(t * US) / US)).toEqual([3, 4, 6]);
  });

  it("closes only the deleted clip's span, keeping a gap the user left on purpose", () => {
    const proj = project([track("video", "main", [videoClip("a", 0, US), videoClip("b", 3 * US, US), videoClip("c", 6 * US, US)])]);
    deleteClips(proj, ["b"]);
    expect(starts(proj.tracks[0])).toEqual({ a: 0, c: 5 });
  });

  it("closes several holes at once", () => {
    const proj = project([main(), track("text", "txt", [cap("title", 8 * US, US)])]);
    deleteClips(proj, ["a", "b"]);
    expect(starts(proj.tracks[0])).toEqual({ c: 0 });
    expect(starts(proj.tracks[1])).toEqual({ title: 1 });
  });

  it("moves titles, b-roll and sounds with the footage but leaves a music bed whole", () => {
    const proj = project([
      main(),
      track("video", "broll", [videoClip("cutaway", 8 * US, US)]),
      track("text", "txt", [cap("title", 5 * US, US)]),
      track("audio", "music", [videoClip("bed", 0, 10 * US)]),
      track("audio", "sfx", [videoClip("whoosh", 7 * US, US)]),
    ]);
    deleteClips(proj, ["b"]);
    expect(starts(proj.tracks[1])).toEqual({ cutaway: 5 });
    // A title is the user's own writing: it moves to the cut, never vanishes.
    expect(starts(proj.tracks[2])).toEqual({ title: 4 });
    expect(proj.tracks[3].clips[0]).toMatchObject({ startUs: 0, durationUs: 10 * US });
    expect(starts(proj.tracks[4])).toEqual({ whoosh: 4 });
  });

  it("never stacks two clips on one lane when the space closes", () => {
    // "long" reaches into the hole from before it; "next" would land on top of it.
    const proj = project([main(), track("text", "txt", [cap("long", 3 * US, 3 * US), cap("next", 7 * US, US)])]);
    deleteClips(proj, ["b"]);
    expect(starts(proj.tracks[1])).toEqual({ long: 3, next: 6 });
  });

  it("leaves everything else where it is when a caption, song or cutaway is deleted", () => {
    const proj = project([
      track("caption", "cap", [cap("one", 0, US), cap("two", 2 * US, US)]),
      main(),
      track("video", "broll", [videoClip("x", 0, US), videoClip("y", 2 * US, US)]),
    ]);
    deleteClips(proj, ["one", "x"]);
    expect(starts(proj.tracks[0])).toEqual({ two: 2 });
    expect(starts(proj.tracks[1])).toEqual({ a: 0, b: 4, c: 7 });
    expect(starts(proj.tracks[2])).toEqual({ y: 2 });
  });

  it("keeps voiceover captions on the voiceover when the picture is cut", () => {
    const proj = project([
      track("caption", "cap", [cap("early", 1 * US, US), cap("over-b", 5 * US, US), cap("late", 11 * US, US)]),
      main(),
      track("audio", "vo", [videoClip("vo-1", 0, 9 * US), videoClip("vo-2", 10 * US, 3 * US)]),
    ]);
    proj.captionSourceTrackId = "vo";
    deleteClips(proj, ["b"]);
    // vo-1 spans the cut and stays put; vo-2 can only close up to its end.
    expect(starts(proj.tracks[2])).toEqual({ "vo-1": 0, "vo-2": 9 });
    expect(starts(proj.tracks[0])).toEqual({ early: 1, "over-b": 5, late: 10 });
  });

  it("deleting a voiceover clip removes its captions without moving the picture", () => {
    const proj = project([
      track("caption", "cap", [cap("one", 1 * US, US), cap("two", 6 * US, US)]),
      main(),
      track("audio", "vo", [videoClip("vo-1", 0, 4 * US), videoClip("vo-2", 5 * US, 3 * US)]),
    ]);
    proj.captionSourceTrackId = "vo";
    deleteClips(proj, ["vo-1"]);
    expect(starts(proj.tracks[0])).toEqual({ two: 6 });
    expect(starts(proj.tracks[1])).toEqual({ a: 0, b: 4, c: 7 });
  });

  it("does not touch a locked lane", () => {
    const proj = project([track("caption", "cap", [cap("in-b", 5 * US, US), cap("in-c", 8 * US, US)]), main()]);
    proj.tracks[0].locked = true;
    deleteClips(proj, ["b"]);
    expect(starts(proj.tracks[0])).toEqual({ "in-b": 5, "in-c": 8 });
  });

  it("does not crossfade two clips that only became neighbours", () => {
    const proj = project([main()]);
    proj.tracks[0].transitions = [
      { id: "ab", afterClipId: "a", type: "crossfade", durationUs: 500_000 },
      { id: "bc", afterClipId: "b", type: "crossfade", durationUs: 500_000 },
    ];
    deleteClips(proj, ["b"]);
    expect(proj.tracks[0].transitions).toEqual([]);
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
