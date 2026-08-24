/**
 * CRITICAL INVARIANTS — CommandHistory service.
 *
 * The undo stack stores the state we came FROM (most recent last); the redo
 * stack stores states we left by undoing (most recent first). A regression
 * here makes undo/redo corrupt the project (this exact bug was caught by
 * the store tests during the service extraction).
 */
import { describe, expect, it } from "vitest";
import { CommandHistory } from "@/lib/editor/services/commandHistory";
import type { EditorCommand } from "@/lib/editor/commands";
import type { EditorProject } from "@/lib/editor/model/types";

function project(name: string): EditorProject {
  return {
    id: "p",
    name,
    createdAt: 0,
    updatedAt: 0,
    canvas: { width: 1080, height: 1920, fps: 30, backgroundColor: "#000" },
    aspectRatio: "9:16",
    tracks: [],
    mediaAssets: [],
    captionStyleId: "x",
    captionStyles: [],
    hookOverlayIds: [],
    ctaOverlayIds: [],
  };
}

const rename = (name: string): EditorCommand => ({
  label: `rename:${name}`,
  apply: (draft) => void (draft.name = name),
});

describe("CommandHistory", () => {
  it("execute applies the command and pushes the PREVIOUS state to the undo stack", () => {
    const history = new CommandHistory(project("v1"));
    history.execute(rename("v2"));
    expect(history.current.name).toBe("v2");
    expect(history.undoStack.map((p) => p.name)).toEqual(["v1"]);
    expect(history.redoDepth).toBe(0);
  });

  it("undo pops the most recent previous state; redo re-applies in order", () => {
    const history = new CommandHistory(project("v1"));
    history.execute(rename("v2"));
    history.execute(rename("v3"));

    history.undo();
    expect(history.current.name).toBe("v2");
    history.undo();
    expect(history.current.name).toBe("v1");

    history.redo();
    expect(history.current.name).toBe("v2");
    history.redo();
    expect(history.current.name).toBe("v3");
  });

  it("undo does not mutate the popped entry when redoing (no aliasing)", () => {
    const history = new CommandHistory(project("v1"));
    history.execute(rename("v2"));
    history.undo();
    history.execute(rename("v3")); // clears redo stack
    expect(history.current.name).toBe("v3");
    expect(history.redoDepth).toBe(0);
    history.undo();
    expect(history.current.name).toBe("v1");
  });

  it("commands cannot mutate history entries via the draft (deep clone isolation)", () => {
    const history = new CommandHistory(project("v1"));
    history.execute({
      label: "mutate",
      apply: (draft) => {
        draft.tracks.push({
          id: "t1",
          type: "video",
          name: "V",
          clips: [],
        });
      },
    });
    // The stored previous state must not have the new track.
    expect(history.undoStack[0].tracks).toHaveLength(0);
  });

  it("respects the history depth limit", () => {
    const history = new CommandHistory(project("v0"));
    for (let i = 1; i <= 60; i++) history.execute(rename(`v${i}`));
    expect(history.undoDepth).toBeLessThanOrEqual(50);
    // Oldest states beyond the limit are gone, newest are intact.
    expect(history.current.name).toBe("v60");
  });

  it("reset clears everything; replace swaps project without history", () => {
    const history = new CommandHistory(project("v1"));
    history.execute(rename("v2"));
    history.reset(project("fresh"));
    expect(history.current.name).toBe("fresh");
    expect(history.undoDepth).toBe(0);

    history.execute(rename("v3"));
    history.replace(project("swapped"));
    expect(history.current.name).toBe("swapped");
    expect(history.undoDepth).toBe(1); // history untouched by replace
  });

  it("undo/redo at the boundaries return null and leave state untouched", () => {
    const history = new CommandHistory(project("v1"));
    expect(history.undo()).toBeNull();
    expect(history.redo()).toBeNull();
    expect(history.current.name).toBe("v1");
  });
});
