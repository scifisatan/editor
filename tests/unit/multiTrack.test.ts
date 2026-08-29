/**
 * CRITICAL INVARIANTS — multi-layer timeline (track-level operations).
 *
 * Multi-track is what makes overlay editing possible: stacked video lanes
 * (PiP), image overlays, and multiple audio lanes. If these break, layer
 * ordering corrupts silently — the worst kind of editor bug, because the
 * timeline LOOKS right while the export composites wrong.
 */
import { describe, expect, it } from "vitest";
import {
  addClipToTrack,
  addClipToTrackById,
  addTrack,
  canPlaceClipOnTrack,
  moveClipToTrack,
  moveTrackWithinGroup,
  removeTrack,
  renameTrack,
  semanticTrackName,
} from "@/lib/editor/timeline/TimelineOperations";
import {
  getActiveClips,
  renderOrderedTracks,
} from "@/lib/editor/timeline/TimelineEngine";
import { collectAudioEvents } from "@/lib/media/audioMix";
import type { EditorProject, TimelineTrack } from "@/lib/editor/model/types";

const US = 1e6;

function track(type: TimelineTrack["type"], id: string): TimelineTrack {
  return { id, type, name: type, clips: [] };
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

describe("addTrack", () => {
  it("names lanes by content role, not type+ordinal (Phase 0.3)", () => {
    const proj = project([track("video", "t1")]);
    expect(addTrack(proj, "video").name).toBe("B-roll");
    expect(addTrack(proj, "audio").name).toBe("Music");
    expect(proj.tracks.map((t) => t.name)).toEqual(["video", "B-roll", "Music"]);
  });
});

describe("semanticTrackName", () => {
  it("walks Main → B-roll → Overlay for video lanes", () => {
    expect(semanticTrackName("video", 0)).toBe("Main");
    expect(semanticTrackName("video", 1)).toBe("B-roll");
    expect(semanticTrackName("video", 2)).toBe("Overlay");
    expect(semanticTrackName("video", 3)).toBe("Overlay 2");
  });

  it("never produces a 'Video N' label", () => {
    for (let i = 0; i < 6; i++) {
      expect(semanticTrackName("video", i)).not.toMatch(/^Video\b/);
    }
  });

  it("names audio lanes Music, SFX, then numbered", () => {
    expect(semanticTrackName("audio", 0)).toBe("Music");
    expect(semanticTrackName("audio", 1)).toBe("SFX");
    expect(semanticTrackName("audio", 2)).toBe("Audio 3");
  });
});

describe("renameTrack", () => {
  it("renames a track and ignores blank names / unknown ids", () => {
    const proj = project([track("video", "t1")]);
    expect(renameTrack(proj, "t1", "   ")).toBe(false);
    expect(proj.tracks[0].name).toBe("video");
    expect(renameTrack(proj, "nope", "x")).toBe(false);
    expect(renameTrack(proj, "t1", "Intro")).toBe(true);
    expect(proj.tracks[0].name).toBe("Intro");
    // Same name is a no-op.
    expect(renameTrack(proj, "t1", "Intro")).toBe(false);
  });
});

describe("removeTrack", () => {
  it("removes a track and refuses to empty the timeline", () => {
    const proj = project([track("video", "t1"), track("audio", "t2")]);
    expect(removeTrack(proj, "t2")).toBe(true);
    expect(proj.tracks.map((t) => t.id)).toEqual(["t1"]);
    expect(removeTrack(proj, "t1")).toBe(false); // last remaining
    expect(proj.tracks).toHaveLength(1);
  });
});

describe("moveTrackWithinGroup", () => {
  it("swaps only within the same-type group, preserving cross-group order", () => {
    const proj = project([
      track("video", "v1"),
      track("caption", "c1"),
      track("video", "v2"),
      track("audio", "a1"),
    ]);
    // Raise v2 above v1 (direction -1 = toward the array start). The caption
    // lane keeps its relative position between the two video lanes.
    expect(moveTrackWithinGroup(proj, "v2", -1)).toBe(true);
    expect(proj.tracks.map((t) => t.id)).toEqual(["v2", "v1", "c1", "a1"]);

    // v2 is already first of its group — no-op.
    expect(moveTrackWithinGroup(proj, "v2", -1)).toBe(false);
  });
});

describe("addClipToTrack (multi-lane)", () => {
  it("targets the LAST track of the type, not the first", () => {
    const proj = project([track("video", "v1"), track("video", "v2")]);
    addClipToTrack(proj, "video", { startUs: 0, durationUs: US, assetId: "a" });
    expect(proj.tracks.find((t) => t.id === "v1")!.clips).toHaveLength(0);
    expect(proj.tracks.find((t) => t.id === "v2")!.clips).toHaveLength(1);
  });

  it("auto-creates a track when none exists (legacy-safe)", () => {
    const proj = project([track("audio", "a1")]);
    addClipToTrack(proj, "video", { startUs: 0, durationUs: US, assetId: "a" });
    expect(proj.tracks.filter((t) => t.type === "video")).toHaveLength(1);
  });

  it("places a newly added clip after an occupied portion of its lane", () => {
    const proj = project([track("video", "v1")]);
    addClipToTrackById(proj, "v1", { id: "first", startUs: 0, durationUs: 2 * US, assetId: "a" });
    addClipToTrackById(proj, "v1", { id: "second", startUs: US, durationUs: US, assetId: "b" });
    expect(proj.tracks[0].clips.find((clip) => clip.id === "second")!.startUs).toBe(2 * US);
  });
});

describe("moveClipToTrack / canPlaceClipOnTrack", () => {
  it("moves asset clips between visual lanes with retiming", () => {
    const proj = project([track("video", "v1"), track("video", "v2")]);
    addClipToTrackById(proj, "v1", { id: "clip1", startUs: 5 * US, durationUs: US, assetId: "a" });
    expect(moveClipToTrack(proj, "clip1", "v2", 2 * US)).toBe(true);
    expect(proj.tracks.find((t) => t.id === "v1")!.clips).toHaveLength(0);
    const moved = proj.tracks.find((t) => t.id === "v2")!.clips[0];
    expect(moved.startUs).toBe(2 * US);
  });

  it("does not overlap clips already on the destination lane", () => {
    const proj = project([track("video", "v1"), track("video", "v2")]);
    addClipToTrackById(proj, "v1", { id: "clip1", startUs: 0, durationUs: US, assetId: "a" });
    addClipToTrackById(proj, "v2", { id: "blocker", startUs: 2 * US, durationUs: 2 * US, assetId: "b" });

    expect(moveClipToTrack(proj, "clip1", "v2", 2.5 * US)).toBe(true);
    const moved = proj.tracks.find((track) => track.id === "v2")!.clips.find((clip) => clip.id === "clip1")!;
    expect(moved.startUs).toBe(4 * US);
  });

  it("keeps audio on audio lanes and captions on caption lanes", () => {
    const proj = project([track("video", "v1"), track("audio", "a1"), track("caption", "c1")]);
    addClipToTrackById(proj, "a1", { id: "aud", startUs: 0, durationUs: US, assetId: "a" });
    expect(moveClipToTrack(proj, "aud", "v1")).toBe(false);

    addClipToTrackById(proj, "c1", { id: "cap", startUs: 0, durationUs: US, caption: { text: "hi", words: [] } });
    expect(moveClipToTrack(proj, "cap", "v1")).toBe(false); // no captions on media lanes
  });

  it("rejects same-track moves", () => {
    const proj = project([track("video", "v1")]);
    addClipToTrackById(proj, "v1", { id: "c", startUs: 0, durationUs: US, assetId: "a" });
    expect(moveClipToTrack(proj, "c", "v1")).toBe(false);
  });

  it("canPlaceClipOnTrack family rules", () => {
    const video = { id: "x", startUs: 0, durationUs: US, assetId: "a" };
    expect(canPlaceClipOnTrack(video, "video", "video")).toBe(true);
    expect(canPlaceClipOnTrack(video, "audio", "video")).toBe(false);
    expect(canPlaceClipOnTrack(video, "video", "audio")).toBe(false);
    const cap = { id: "y", startUs: 0, durationUs: US, caption: { text: "", words: [] } };
    expect(canPlaceClipOnTrack(cap, "caption", "caption")).toBe(true);
    expect(canPlaceClipOnTrack(cap, "caption", "hook")).toBe(false);
    const ovl = { id: "z", startUs: 0, durationUs: US, overlay: {} as never };
    expect(canPlaceClipOnTrack(ovl, "hook", "text")).toBe(true);
    expect(canPlaceClipOnTrack(ovl, "hook", "video")).toBe(false);
  });
});

describe("render order + participation flags", () => {
  it("getActiveClips paints media layers before graphics and skips hidden tracks", () => {
    const proj = project([
      track("caption", "c1"),
      track("video", "v1"),
      track("video", "v2"),
    ]);
    proj.tracks.find((t) => t.id === "v1")!.clips.push({ id: "base", startUs: 0, durationUs: US, assetId: "a" });
    proj.tracks.find((t) => t.id === "v2")!.clips.push({ id: "pip", startUs: 0, durationUs: US, assetId: "b" });
    proj.tracks.find((t) => t.id === "c1")!.clips.push({ id: "cap", startUs: 0, durationUs: US, caption: { text: "x", words: [] } });

    const active = getActiveClips(proj, 0.5 * US);
    expect(active.map((a) => a.clip.id)).toEqual(["base", "pip", "cap"]);

    // Hiding the overlay lane removes it from render but keeps its clips.
    proj.tracks.find((t) => t.id === "v2")!.hidden = true;
    expect(getActiveClips(proj, 0.5 * US).map((a) => a.clip.id)).toEqual(["base", "cap"]);
  });

  it("muted tracks are excluded from the audio mix", () => {
    const loud = { ...track("audio", "a1"), muted: true, clips: [{ id: "m", startUs: 0, durationUs: US, assetId: "a" }] };
    const soft = track("audio", "a2");
    soft.clips.push({ id: "s", startUs: 0, durationUs: US, assetId: "b" });
    const events = collectAudioEvents(project([loud, soft]));
    expect(events.map((e) => e.assetId)).toEqual(["b"]);
  });

  it("renderOrderedTracks groups media < graphics < audio", () => {
    const ordered = renderOrderedTracks([
      track("audio", "a"),
      track("hook", "h"),
      track("video", "v"),
      track("caption", "c"),
    ]);
    expect(ordered.map((t) => t.type)).toEqual(["video", "hook", "caption", "audio"]);
  });
});
