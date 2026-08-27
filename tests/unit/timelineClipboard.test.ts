/**
 * CRITICAL INVARIANTS — clip copy / paste.
 *
 * Paste writes new clips into the project, so the failure modes are all
 * silent-data ones:
 *  - a pasted clip sharing nested state with its original (shallow clone)
 *  - relative spacing lost, collapsing a copied group onto one instant
 *  - clips pasted directly on top of existing ones, where the loser vanishes
 *    behind the winner with no indication anything happened
 */
import { describe, expect, it } from "vitest";
import {
  copyClips,
  pasteClips,
} from "@/lib/editor/timeline/TimelineClipboard";
import { findClip } from "@/lib/editor/timeline/TimelineEngine";
import type { EditorProject, TimelineClip, TimelineTrack } from "@/lib/editor/model/types";

const US = 1e6;

function clip(id: string, startUs: number, durationUs: number, extra: Partial<TimelineClip> = {}): TimelineClip {
  return { id, startUs, durationUs, ...extra };
}

function project(...tracks: TimelineTrack[]): EditorProject {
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

function videoTrack(id: string, clips: TimelineClip[]): TimelineTrack {
  return { id, type: "video", name: id, clips };
}

describe("copyClips", () => {
  it("returns null when nothing resolves, leaving any old clipboard alone", () => {
    expect(copyClips(project(videoTrack("t1", [])), ["nope"])).toBeNull();
  });

  it("stores offsets relative to the earliest clip, not absolute times", () => {
    const p = project(
      videoTrack("t1", [clip("a", 10 * US, US), clip("b", 12 * US, US)]),
    );
    const board = copyClips(p, ["a", "b"])!;
    expect(board.clips.map((c) => c.offsetUs)).toEqual([0, 2 * US]);
    expect(board.spanUs).toBe(3 * US);
  });

  it("deep-copies nested payloads so edits cannot leak between copies", () => {
    const p = project(
      videoTrack("t1", [
        clip("a", 0, US, { caption: { text: "hi", words: [{ text: "hi", startUs: 0, endUs: US }] } }),
      ]),
    );
    const board = copyClips(p, ["a"])!;
    board.clips[0].clip.caption!.words[0].text = "changed";
    expect(p.tracks[0].clips[0].caption!.words[0].text).toBe("hi");
  });

  it("drops the source id — paste must mint a fresh one", () => {
    const p = project(videoTrack("t1", [clip("a", 0, US)]));
    const board = copyClips(p, ["a"])!;
    expect("id" in board.clips[0].clip).toBe(false);
  });
});

describe("pasteClips", () => {
  it("anchors at the paste time and preserves relative spacing", () => {
    const p = project(
      videoTrack("t1", [clip("a", 10 * US, US), clip("b", 12 * US, US)]),
    );
    const board = copyClips(p, ["a", "b"])!;
    const ids = pasteClips(p, board, 30 * US);
    const starts = ids.map((id) => findClip(p, id)!.clip.startUs).sort((x, y) => x - y);
    expect(starts).toEqual([30 * US, 32 * US]);
  });

  it("gives the pasted clips new identities", () => {
    const p = project(videoTrack("t1", [clip("a", 0, US)]));
    const board = copyClips(p, ["a"])!;
    const [id] = pasteClips(p, board, 5 * US);
    expect(id).not.toBe("a");
    expect(p.tracks[0].clips).toHaveLength(2);
  });

  it("prefers the lane the clip was copied from", () => {
    const p = project(
      videoTrack("t1", [clip("a", 0, US)]),
      videoTrack("t2", []),
    );
    const board = copyClips(p, ["a"])!;
    const [id] = pasteClips(p, board, 5 * US);
    expect(findClip(p, id)!.track.id).toBe("t1");
  });

  it("moves to another lane of the same type rather than overlapping", () => {
    // 5s–6s on t1 is taken, so the paste has to go somewhere else.
    const p = project(
      videoTrack("t1", [clip("a", 0, US), clip("blocker", 5 * US, US)]),
      videoTrack("t2", []),
    );
    const board = copyClips(p, ["a"])!;
    const [id] = pasteClips(p, board, 5 * US);
    expect(findClip(p, id)!.track.id).toBe("t2");
  });

  it("creates a lane when every existing one is occupied", () => {
    const p = project(videoTrack("t1", [clip("a", 0, US), clip("blocker", 5 * US, US)]));
    const board = copyClips(p, ["a"])!;
    const [id] = pasteClips(p, board, 5 * US);
    expect(p.tracks).toHaveLength(2);
    expect(findClip(p, id)!.track.id).not.toBe("t1");
  });

  it("skips locked lanes", () => {
    const p = project(
      { ...videoTrack("t1", [clip("a", 0, US)]), locked: true },
      videoTrack("t2", []),
    );
    const board = copyClips(p, ["a"])!;
    const [id] = pasteClips(p, board, 5 * US);
    expect(findClip(p, id)!.track.id).toBe("t2");
  });

  it("clamps a paste before zero to the timeline origin", () => {
    const p = project(videoTrack("t1", [clip("a", 0, US)]));
    const board = copyClips(p, ["a"])!;
    const [id] = pasteClips(p, board, -5 * US);
    expect(findClip(p, id)!.clip.startUs).toBe(0);
  });

  it("does not share nested state with the source clip", () => {
    const p = project(
      videoTrack("t1", [
        clip("a", 0, US, { transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0, opacity: 1 } }),
      ]),
    );
    const board = copyClips(p, ["a"])!;
    const [id] = pasteClips(p, board, 5 * US);
    findClip(p, id)!.clip.transform!.opacity = 0.25;
    expect(p.tracks[0].clips[0].transform!.opacity).toBe(1);
  });

  it("can paste the same clipboard twice without the copies aliasing", () => {
    const p = project(
      videoTrack("t1", [clip("a", 0, US, { transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0, opacity: 1 } })]),
    );
    const board = copyClips(p, ["a"])!;
    const [first] = pasteClips(p, board, 5 * US);
    const [second] = pasteClips(p, board, 20 * US);
    findClip(p, first)!.clip.transform!.opacity = 0.5;
    expect(findClip(p, second)!.clip.transform!.opacity).toBe(1);
  });
});
