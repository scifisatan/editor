/**
 * CRITICAL INVARIANTS — editor store (history + AI overlay placement).
 *
 * Undo/redo is the safety net for every editing action. Hook/CTA placement
 * encodes product rules (hook at 0–3s, CTA at end of timeline).
 *
 * MediaEngine and IndexedDB persistence are mocked — these tests exercise
 * pure store logic.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/media/MediaEngine", () => ({
  MediaEngine: {
    importFile: vi.fn(),
    createSession: vi.fn(async () => {}),
    destroySession: vi.fn(),
    getSession: vi.fn(),
    hasSession: vi.fn(() => true),
    generateFilmstrip: vi.fn(async () => []),
    computeWaveform: vi.fn(async () => new Float32Array(8)),
    requestFrame: vi.fn(async () => null),
    decodeExactFrame: vi.fn(async () => null),
    probe: vi.fn(),
    dispose: vi.fn(),
  },
}));

vi.mock("@/lib/editor/persistence/ProjectRepository", () => ({
  projectRepository: {
    save: vi.fn(async () => {}),
    load: vi.fn(async () => null),
    delete: vi.fn(async () => {}),
    list: vi.fn(async () => []),
    getLastProjectId: vi.fn(async () => null),
    setLastProjectId: vi.fn(async () => {}),
  },
  mediaRepository: {
    putMedia: vi.fn(async () => {}),
    getMedia: vi.fn(async () => null),
    deleteMedia: vi.fn(async () => {}),
  },
}));

import { useEditorStore } from "@/lib/stores/editorStore";
import { projectDurationUs } from "@/lib/editor/timeline/TimelineEngine";

function currentProject() {
  return useEditorStore.getState().project;
}

function videoTrackWithDuration(durationUs: number) {
  return {
    id: "trk-video",
    type: "video" as const,
    name: "Video",
    clips: [
      {
        id: "v1",
        startUs: 0,
        durationUs,
        sourceStartUs: 0,
        sourceDurationUs: durationUs,
        assetId: "asset-1",
      },
    ],
  };
}

beforeEach(() => {
  useEditorStore.setState({
    project: {
      ...useEditorStore.getState().project,
      tracks: [
        { id: "trk-hook", type: "hook", name: "Hook", clips: [] },
        { id: "trk-cta", type: "cta", name: "CTA", clips: [] },
        { id: "trk-caption", type: "caption", name: "Captions", clips: [] },
        videoTrackWithDuration(5_000_000),
        { id: "trk-audio", type: "audio", name: "Audio", clips: [] },
      ],
    },
    past: [],
    future: [],
    selectedClipId: null,
    playheadUs: 0,
  });
});

describe("undo/redo history", () => {
  it("execute applies the command and pushes previous state to history", () => {
    const before = currentProject();
    useEditorStore.getState().execute({
      label: "test",
      apply: (draft) => {
        draft.name = "changed";
      },
    });
    expect(currentProject().name).toBe("changed");
    expect(useEditorStore.getState().past).toHaveLength(1);
    expect(useEditorStore.getState().past[0].name).toBe(before.name);
    expect(useEditorStore.getState().future).toHaveLength(0);
  });

  it("undo restores the previous state; redo re-applies", () => {
    useEditorStore.getState().execute({ label: "a", apply: (d) => void (d.name = "v2") });
    useEditorStore.getState().undo();
    expect(currentProject().name).not.toBe("v2");
    expect(useEditorStore.getState().future).toHaveLength(1);

    useEditorStore.getState().redo();
    expect(currentProject().name).toBe("v2");
  });

  it("new edits clear the redo stack", () => {
    useEditorStore.getState().execute({ label: "a", apply: (d) => void (d.name = "v2") });
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().future).toHaveLength(1);
    useEditorStore.getState().execute({ label: "b", apply: (d) => void (d.name = "v3") });
    expect(useEditorStore.getState().future).toHaveLength(0);
    expect(currentProject().name).toBe("v3");
  });

  it("undo at the beginning and redo at the end are safe no-ops", () => {
    expect(() => useEditorStore.getState().undo()).not.toThrow();
    expect(() => useEditorStore.getState().redo()).not.toThrow();
    expect(useEditorStore.getState().past).toHaveLength(0);
  });

  it("renameProject does NOT pollute undo history (UI-only edit)", () => {
    useEditorStore.getState().renameProject("My film");
    expect(currentProject().name).toBe("My film");
    expect(useEditorStore.getState().past).toHaveLength(0);
  });
});

describe("hook placement", () => {
  it("adds a hook overlay clip at 0s with 3s duration on the hook track", () => {
    useEditorStore.getState().addHook("Stop scrolling!");
    const hookTrack = currentProject().tracks.find((t) => t.type === "hook")!;
    expect(hookTrack.clips).toHaveLength(1);
    const hook = hookTrack.clips[0];
    expect(hook.startUs).toBe(0);
    expect(hook.durationUs).toBe(3_000_000);
    expect(hook.overlay?.text).toBe("Stop scrolling!");
    // Hooks render near the top of the canvas.
    expect(hook.overlay?.position.y).toBeLessThan(0.5);
  });

  it("hook addition is undoable", () => {
    useEditorStore.getState().addHook("Hook");
    useEditorStore.getState().undo();
    expect(currentProject().tracks.find((t) => t.type === "hook")!.clips).toHaveLength(0);
  });
});

describe("CTA placement", () => {
  it("places the CTA at the end of the timeline (last 3 seconds)", () => {
    // Project currently has a 5s video clip.
    useEditorStore.getState().addCta("Buy now");
    const ctaTrack = currentProject().tracks.find((t) => t.type === "cta")!;
    expect(ctaTrack.clips).toHaveLength(1);
    const cta = ctaTrack.clips[0];
    expect(cta.startUs).toBe(2_000_000); // 5s - 3s
    expect(cta.durationUs).toBe(3_000_000);
    expect(cta.startUs + cta.durationUs).toBe(5_000_000);
  });

  it("clamps the CTA to start at 0 for videos shorter than 3s", () => {
    useEditorStore.setState({
      project: {
        ...currentProject(),
        tracks: currentProject().tracks.map((t) =>
          t.type === "video" ? videoTrackWithDuration(1_000_000) : t,
        ),
      },
    });
    useEditorStore.getState().addCta("Buy now");
    const cta = currentProject().tracks.find((t) => t.type === "cta")!.clips[0];
    expect(cta.startUs).toBe(0);
  });
});

describe("aspect ratio switching", () => {
  it("updates canvas dimensions and is undoable", () => {
    useEditorStore.getState().setAspectRatio("1:1");
    expect(currentProject().canvas.width).toBe(1080);
    expect(currentProject().canvas.height).toBe(1080);

    useEditorStore.getState().setAspectRatio("16:9");
    expect(currentProject().canvas.width).toBe(1920);
    expect(currentProject().canvas.height).toBe(1080);

    useEditorStore.getState().undo();
    expect(currentProject().canvas.height).toBe(1080); // back to 1:1
    useEditorStore.getState().undo();
    expect(currentProject().aspectRatio).toBe("9:16");
  });
});

describe("split at playhead", () => {
  it("splits the selected clip at the playhead position", () => {
    useEditorStore.setState({ selectedClipId: "v1", playheadUs: 2_000_000 });
    const before = currentProject().tracks.find((t) => t.type === "video")!.clips.length;
    useEditorStore.getState().splitSelectedAtPlayhead();
    const clips = currentProject().tracks.find((t) => t.type === "video")!.clips;
    expect(clips.length).toBe(before + 1);
  });

  it("does not corrupt history when there is no selection", () => {
    const pastLen = useEditorStore.getState().past.length;
    useEditorStore.getState().splitSelectedAtPlayhead();
    expect(useEditorStore.getState().past.length).toBe(pastLen);
  });
});

describe("duration consistency", () => {
  it("project duration reflects the video track", () => {
    expect(projectDurationUs(currentProject())).toBe(5_000_000);
  });
});
