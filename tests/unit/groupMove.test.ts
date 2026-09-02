/**
 * CRITICAL INVARIANT — a multi-clip drag is a rigid translation. → INV-STORE-004
 *
 * The symptom: shift-click three clips to slide the run later, drag one, and
 * only that one moves while the other two stay put and stay highlighted. The
 * selection said "these are a unit" and the drag disagreed.
 */
import { describe, expect, it } from "vitest";
import { resolveGroupMoveUs } from "@/lib/editor/timeline/TimelineOperations";
import type { EditorProject, TimelineClip } from "@/lib/editor/model/types";

const S = 1_000_000; // one second, in the only unit that exists → INV-TIME-001

function clip(id: string, startSec: number, durSec: number): TimelineClip {
  return {
    id,
    startUs: startSec * S,
    durationUs: durSec * S,
    sourceStartUs: 0,
    sourceDurationUs: durSec * S,
    assetId: "asset-1",
  };
}

/** A project of one video lane holding `clips`, plus an empty audio lane. */
function projectWith(clips: TimelineClip[], audio: TimelineClip[] = []) {
  return {
    tracks: [
      { id: "trk-video", type: "video", name: "Video", clips },
      { id: "trk-audio", type: "audio", name: "Audio", clips: audio },
    ],
  } as unknown as EditorProject;
}

describe("resolveGroupMoveUs", () => {
  it("passes a delta through when the whole selection has room", () => {
    const project = projectWith([clip("a", 0, 1), clip("b", 2, 1)]);
    expect(resolveGroupMoveUs(project, ["a", "b"], 0.5 * S)).toBe(0.5 * S);
  });

  it("clamps to the least room any member has, not the dragged one's", () => {
    // `b` has only 1s before `blocker`; `a` has 4s. The group gets 1s.
    const project = projectWith([
      clip("a", 0, 1),
      clip("b", 2, 1),
      clip("blocker", 4, 1),
    ]);
    expect(resolveGroupMoveUs(project, ["a", "b"], 3 * S)).toBe(1 * S);
  });

  it("clamps a leftward move at the timeline origin", () => {
    const project = projectWith([clip("a", 1, 1), clip("b", 3, 1)]);
    expect(resolveGroupMoveUs(project, ["a", "b"], -5 * S)).toBe(-1 * S);
  });

  it("clamps a leftward move at an unselected neighbour's end", () => {
    const project = projectWith([
      clip("blocker", 0, 2),
      clip("a", 3, 1),
      clip("b", 5, 1),
    ]);
    // `a` has 1s of gap behind it; the origin is further away than that.
    expect(resolveGroupMoveUs(project, ["a", "b"], -4 * S)).toBe(-1 * S);
  });

  it("does not treat selected clips as obstacles to each other", () => {
    // Butt-joined. Moving them one at a time would have `a` blocked by `b`
    // instantly; as a rigid group they travel together.
    const project = projectWith([clip("a", 0, 1), clip("b", 1, 1)]);
    expect(resolveGroupMoveUs(project, ["a", "b"], 2 * S)).toBe(2 * S);
  });

  it("clamps across lanes — a blocked audio clip stops the video clips too", () => {
    const project = projectWith(
      [clip("v", 0, 1)],
      [clip("m", 2, 1), clip("blocker", 3.5, 1)],
    );
    // `m` has 0.5s before its blocker; `v` has the whole lane free.
    expect(resolveGroupMoveUs(project, ["v", "m"], 3 * S)).toBe(0.5 * S);
  });

  it("returns 0 when the selection is hard against a neighbour", () => {
    const project = projectWith([clip("a", 0, 1), clip("blocker", 1, 1)]);
    expect(resolveGroupMoveUs(project, ["a"], 2 * S)).toBe(0);
  });

  it("is a no-op for an empty selection or a zero delta", () => {
    const project = projectWith([clip("a", 0, 1)]);
    expect(resolveGroupMoveUs(project, [], 5 * S)).toBe(0);
    expect(resolveGroupMoveUs(project, ["a"], 0)).toBe(0);
  });

  it("ignores clips that are behind it when moving forward", () => {
    // A clip that ENDS before the selection starts is irrelevant to a
    // rightward move; an earlier draft clamped on it and froze the drag.
    const project = projectWith([clip("behind", 0, 1), clip("a", 2, 1)]);
    expect(resolveGroupMoveUs(project, ["a"], 3 * S)).toBe(3 * S);
  });
});
