/**
 * CRITICAL INVARIANTS — timeline queries.
 *
 * getActiveClips() is the single source of "what renders at time T" for BOTH
 * the preview compositor and the export worker. If these semantics change,
 * preview and export diverge.
 */
import { describe, expect, it } from "vitest";
import {
  findClip,
  getActiveClips,
  getPrimaryTrack,
  projectDurationUs,
} from "@/lib/editor/timeline/TimelineEngine";
import type { EditorProject, TimelineClip, TimelineTrack } from "@/lib/editor/model/types";

const US = 1e6;

function clip(id: string, startUs: number, durationUs: number, extra: Partial<TimelineClip> = {}): TimelineClip {
  return { id, startUs, durationUs, ...extra };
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
    hookOverlayIds: [],
    ctaOverlayIds: [],
  };
}

describe("getActiveClips", () => {
  const proj = project([
    {
      id: "trk-video",
      type: "video",
      name: "Video",
      clips: [clip("v1", 0, 3 * US, { assetId: "a1", sourceStartUs: 500_000 })],
    },
    {
      id: "trk-cap",
      type: "caption",
      name: "Captions",
      clips: [clip("c1", 1 * US, 1 * US)],
    },
    {
      id: "trk-audio",
      type: "audio",
      name: "Audio",
      clips: [clip("a1", 0, 5 * US)],
    },
  ]);

  it("returns a clip only while startUs <= t < startUs+durationUs (end-exclusive)", () => {
    expect(getActiveClips(proj, 0).map((a) => a.clip.id)).toContain("v1");
    expect(getActiveClips(proj, 2.999 * US).map((a) => a.clip.id)).toContain("v1");
    expect(getActiveClips(proj, 3 * US).map((a) => a.clip.id)).not.toContain("v1");
  });

  it("maps local time and source time through sourceStartUs", () => {
    const [v] = getActiveClips(proj, 2 * US);
    expect(v.localTimeUs).toBe(2 * US);
    expect(v.sourceTimeUs).toBe(2.5 * US); // 2s local + 0.5s source offset
  });

  it("excludes audio tracks (audio is never rendered)", () => {
    const ids = getActiveClips(proj, 0.5 * US).map((a) => a.clip.id);
    expect(ids).not.toContain("a1");
  });

  it("returns clips in track order (deterministic render order)", () => {
    const active = getActiveClips(proj, 1.5 * US);
    expect(active.map((a) => a.track.id)).toEqual(["trk-video", "trk-cap"]);
  });

  it("honors the include filter", () => {
    const onlyVideo = getActiveClips(proj, 1.5 * US, ["video"]);
    expect(onlyVideo.map((a) => a.track.type)).toEqual(["video"]);
  });
});

describe("projectDurationUs", () => {
  it("is the max end across all tracks", () => {
    const proj = project([
      { id: "t1", type: "video", name: "V", clips: [clip("v1", 0, 4 * US)] },
      { id: "t2", type: "hook", name: "H", clips: [clip("h1", 6 * US, 2 * US)] },
    ]);
    expect(projectDurationUs(proj)).toBe(8 * US);
  });

  it("is 0 for an empty project (nothing to export)", () => {
    expect(projectDurationUs(project([]))).toBe(0);
  });
});

describe("findClip / getPrimaryTrack", () => {
  it("locates a clip and its owning track", () => {
    const proj = project([
      { id: "t1", type: "caption", name: "C", clips: [clip("c1", 0, US)] },
    ]);
    const found = findClip(proj, "c1");
    expect(found?.track.id).toBe("t1");
    expect(found?.clip.id).toBe("c1");
    expect(findClip(proj, "missing")).toBeNull();
  });

  it("getPrimaryTrack returns the first track of a type", () => {
    const proj = project([
      { id: "t1", type: "video", name: "V1", clips: [] },
      { id: "t2", type: "video", name: "V2", clips: [] },
    ]);
    expect(getPrimaryTrack(proj, "video")?.id).toBe("t1");
    expect(getPrimaryTrack(proj, "cta")).toBeUndefined();
  });
});
