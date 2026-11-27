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

// The registry is modelled rather than stubbed: INV-RES-004 is a statement
// about WHEN a file stops being registered, so a `remove: vi.fn()` that never
// changes `registeredAssetIds` could not tell a deferred teardown from an
// immediate one.
const registeredFiles = new Set<string>();

vi.mock("@/lib/editor/services/mediaLibrary", () => ({
  mediaLibrary: {
    importFile: vi.fn(async (file: File) => {
      registeredFiles.add(`asset-${file.name}`);
      return {
        id: `asset-${file.name}`,
        name: file.name,
        type: file.type.startsWith("audio") ? "audio" : "video",
        mimeType: file.type,
        sizeBytes: 1,
        metadata: { durationUs: 1e6, hasAudio: true },
      };
    }),
    getFile: vi.fn(),
    hasFile: vi.fn((id: string) => registeredFiles.has(id)),
    registeredAssetIds: vi.fn(() => [...registeredFiles]),
    enrich: vi.fn(async () => ({ waveform: new Float32Array(8) })),
    decodeAudio: vi.fn(),
    remove: vi.fn((id: string) => {
      registeredFiles.delete(id);
    }),
    persist: vi.fn(async () => {}),
    restoreAssets: vi.fn(async () => ({ assets: [], filmstrips: {}, waveforms: {} })),
    extractWavBlob: vi.fn(async () => null),
  },
}));

vi.mock("@/lib/editor/services/previewAudio", () => ({
  previewAudio: {
    sync: vi.fn(),
    stop: vi.fn(),
    decodeAsset: vi.fn(async () => {}),
    forgetAsset: vi.fn(),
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
import { mediaLibrary } from "@/lib/editor/services/mediaLibrary";
import { projectDurationUs } from "@/lib/editor/timeline/TimelineEngine";
import type { ClipTransform, MediaAsset } from "@/lib/editor/model/types";
import { DEFAULT_TRANSFORM } from "@/lib/editor/model/types";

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
  // replaceProject keeps the CommandHistory service in sync with the store —
  // setting state directly would desync them (the service owns undo/redo).
  const base = useEditorStore.getState().project;
  useEditorStore.getState().replaceProject({
    ...base,
    tracks: [
      { id: "trk-hook", type: "hook", name: "Hook", clips: [] },
      { id: "trk-cta", type: "cta", name: "CTA", clips: [] },
      { id: "trk-caption", type: "caption", name: "Captions", clips: [] },
      videoTrackWithDuration(5_000_000),
      { id: "trk-audio", type: "audio", name: "Audio", clips: [] },
    ],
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

describe("import reports progress", () => {
  const file = (name: string, size = 10, type = "video/mp4") =>
    new File([new Uint8Array(size)], name, { type });

  it("announces the queue before the first decode and clears it after", async () => {
    const seen: Array<{ total: number; done: number } | null> = [];
    const unsub = useEditorStore.subscribe((s, p) => {
      if (s.importQueue !== p.importQueue) {
        seen.push(s.importQueue ? { total: s.importQueue.total, done: s.importQueue.done } : null);
      }
    });

    await useEditorStore.getState().importFiles([file("a.mp4"), file("b.mp4")]);
    unsub();

    expect(seen[0]).toEqual({ total: 2, done: 0 });
    expect(seen.at(-1)).toBeNull();
    expect(useEditorStore.getState().importQueue).toBeNull();
  });

  it("imports smallest first, so a huge file cannot hold up the rest", async () => {
    const order: string[] = [];
    const spy = vi.mocked(mediaLibrary.importFile);
    spy.mockClear();

    await useEditorStore
      .getState()
      .importFiles([file("huge.mp4", 900), file("tiny.mp4", 2), file("mid.mp4", 50)]);

    for (const call of spy.mock.calls) order.push((call[0] as File).name);
    expect(order).toEqual(["tiny.mp4", "mid.mp4", "huge.mp4"]);
  });

  it("says something when files are skipped for being the wrong type", async () => {
    await useEditorStore
      .getState()
      .importFiles([file("ok.mp4"), file("notes.txt", 4, "text/plain")]);
    const messages = useEditorStore.getState().toasts.map((t) => t.message);
    expect(messages.some((m) => m.includes("skipped"))).toBe(true);
  });

  it("clears the queue even when every file fails", async () => {
    vi.mocked(mediaLibrary.importFile).mockRejectedValueOnce(new Error("nope"));
    await useEditorStore.getState().importFiles([file("bad.mp4")]);
    expect(useEditorStore.getState().importQueue).toBeNull();
  });
});

describe("dropping files on the timeline imports AND places them", () => {
  const file = (name: string, type = "video/mp4") =>
    new File([new Uint8Array([1])], name, { type });

  function lanesOfType(type: string) {
    return currentProject().tracks.filter((t) => t.type === type);
  }

  it("lays several files end to end on ONE new lane, not one lane each", async () => {
    const before = lanesOfType("video").length;

    await useEditorStore
      .getState()
      .importFilesToTimeline([file("a.mp4"), file("b.mp4"), file("c.mp4")], {
        startUs: 0,
      });

    expect(lanesOfType("video")).toHaveLength(before + 1);
    const lane = lanesOfType("video").at(-1)!;
    expect(lane.clips).toHaveLength(3);
    // End to end: the mock reports 1s per asset.
    expect(lane.clips.map((c) => c.startUs)).toEqual([0, 1e6, 2e6]);
  });

  it("separates audio onto its own lane", async () => {
    const videoBefore = lanesOfType("video").length;
    const audioBefore = lanesOfType("audio").length;

    await useEditorStore
      .getState()
      .importFilesToTimeline([file("shot.mp4"), file("music.mp3", "audio/mpeg")], {
        startUs: 0,
      });

    expect(lanesOfType("video")).toHaveLength(videoBefore + 1);
    expect(lanesOfType("audio")).toHaveLength(audioBefore + 1);
  });

  it("places onto an existing lane without creating one", async () => {
    const before = lanesOfType("video").length;

    await useEditorStore
      .getState()
      .importFilesToTimeline([file("a.mp4")], {
        trackId: "trk-video",
        startUs: 0,
      });

    expect(lanesOfType("video")).toHaveLength(before);
    expect(
      currentProject().tracks.find((t) => t.id === "trk-video")!.clips.length,
    ).toBeGreaterThan(1);
  });

  it("does nothing when every dropped file is rejected", async () => {
    const before = currentProject().tracks.length;
    await useEditorStore
      .getState()
      .importFilesToTimeline([file("notes.txt", "text/plain")], { startUs: 0 });
    expect(currentProject().tracks).toHaveLength(before);
  });
});

describe("destructive actions offer their own undo (INV-HIST-005)", () => {
  const clipIds = () =>
    currentProject().tracks.flatMap((t) => t.clips.map((c) => c.id));

  it("queues toasts instead of replacing them", () => {
    useEditorStore.getState().showToast("first");
    useEditorStore.getState().showToast("second");
    expect(useEditorStore.getState().toasts.map((t) => t.message)).toEqual([
      "first",
      "second",
    ]);
  });

  it("keeps the three newest, dropping the oldest", () => {
    for (const m of ["a", "b", "c", "d"]) useEditorStore.getState().showToast(m);
    expect(useEditorStore.getState().toasts.map((t) => t.message)).toEqual([
      "b",
      "c",
      "d",
    ]);
  });

  it("shows two identical messages as two toasts", () => {
    // The old timer keyed on message identity, so the second one's dismissal
    // cleared the first early and the pair read as a single event.
    useEditorStore.getState().showToast("Unlock the track to edit its clips.");
    useEditorStore.getState().showToast("Unlock the track to edit its clips.");
    expect(useEditorStore.getState().toasts).toHaveLength(2);
  });

  it("offers an Undo that restores a deleted clip", () => {
    useEditorStore.getState().setSelectedClip("v1");
    useEditorStore.getState().deleteSelectedClips();
    expect(clipIds()).not.toContain("v1");

    const toast = useEditorStore.getState().toasts.at(-1)!;
    expect(toast.action?.label).toBe("Undo");

    toast.action!.run();
    expect(clipIds()).toContain("v1");
  });

  it("refuses a stale Undo once history has moved on", () => {
    useEditorStore.getState().setSelectedClip("v1");
    useEditorStore.getState().deleteSelectedClips();
    const toast = useEditorStore.getState().toasts.at(-1)!;

    // The user carries on editing; the toast is still on screen.
    useEditorStore.getState().execute({
      label: "later edit",
      apply: (d) => void (d.name = "renamed"),
    });

    toast.action!.run();

    // Firing it would have reverted the rename, not the delete.
    expect(currentProject().name).toBe("renamed");
    expect(clipIds()).not.toContain("v1");
  });

  it("names the blast radius when an asset is still in use", () => {
    // trk-video's only clip references asset-1 (see the shared beforeEach).
    useEditorStore.getState().removeAsset("asset-1");
    const toast = useEditorStore.getState().toasts.at(-1)!;
    expect(toast.message).toContain("1 clip");
    expect(toast.action?.label).toBe("Undo");
  });
});

describe("moveClipToNewTrack — the phantom lane's commit (INV-STORE-005)", () => {
  function laneWithTwoClips() {
    const base = useEditorStore.getState().project;
    useEditorStore.getState().replaceProject({
      ...base,
      tracks: [
        {
          id: "trk-video",
          type: "video",
          name: "Video",
          clips: [
            { id: "a", startUs: 0, durationUs: 1e6, sourceStartUs: 0, sourceDurationUs: 1e6, assetId: "asset-1" },
            { id: "b", startUs: 1e6, durationUs: 1e6, sourceStartUs: 0, sourceDurationUs: 1e6, assetId: "asset-1" },
          ],
        },
      ],
    });
  }

  const trackOf = (clipId: string) =>
    currentProject().tracks.find((t) => t.clips.some((c) => c.id === clipId))!;

  it("creates the lane and moves the clip in ONE undoable command", () => {
    laneWithTwoClips();
    const before = currentProject().tracks.length;

    useEditorStore.getState().moveClipToNewTrack("b", 4e6);

    expect(currentProject().tracks).toHaveLength(before + 1);
    expect(trackOf("b").id).not.toBe("trk-video");
    expect(trackOf("b").type).toBe("video");
    expect(trackOf("b").clips.find((c) => c.id === "b")!.startUs).toBe(4e6);
    // The lane and the move undo together — a drop is one action to the user.
    expect(useEditorStore.getState().past).toHaveLength(1);

    useEditorStore.getState().undo();
    expect(currentProject().tracks).toHaveLength(before);
    expect(trackOf("b").id).toBe("trk-video");
  });

  it("keeps an audio clip on an audio lane", () => {
    const base = useEditorStore.getState().project;
    useEditorStore.getState().replaceProject({
      ...base,
      tracks: [
        {
          id: "trk-audio",
          type: "audio",
          name: "Audio",
          clips: [{ id: "m", startUs: 0, durationUs: 1e6, sourceStartUs: 0, sourceDurationUs: 1e6, assetId: "asset-1" }],
        },
      ],
    });

    useEditorStore.getState().moveClipToNewTrack("m", 2e6);
    expect(trackOf("m").type).toBe("audio");
  });

  it("refuses a clip on a locked lane", () => {
    const base = useEditorStore.getState().project;
    useEditorStore.getState().replaceProject({
      ...base,
      tracks: [
        {
          id: "trk-video",
          type: "video",
          name: "Video",
          locked: true,
          clips: [{ id: "a", startUs: 0, durationUs: 1e6, sourceStartUs: 0, sourceDurationUs: 1e6, assetId: "asset-1" }],
        },
      ],
    });

    useEditorStore.getState().moveClipToNewTrack("a", 3e6);

    expect(currentProject().tracks).toHaveLength(1);
    expect(useEditorStore.getState().past).toHaveLength(0);
  });

  it("does not stack lanes for a caption clip — only media lanes stack", () => {
    const base = useEditorStore.getState().project;
    useEditorStore.getState().replaceProject({
      ...base,
      tracks: [
        {
          id: "trk-caption",
          type: "caption",
          name: "Captions",
          clips: [{ id: "c", startUs: 0, durationUs: 1e6, caption: { text: "hi", words: [] } }],
        },
      ],
    });

    useEditorStore.getState().moveClipToNewTrack("c", 2e6);

    expect(currentProject().tracks).toHaveLength(1);
    expect(useEditorStore.getState().past).toHaveLength(0);
  });
});

describe("group move (INV-STORE-004)", () => {
  /** Two clips on the base video lane, with a gap and then a blocker. */
  function laneWithGroup() {
    const base = useEditorStore.getState().project;
    useEditorStore.getState().replaceProject({
      ...base,
      tracks: [
        {
          id: "trk-video",
          type: "video",
          name: "Video",
          clips: [
            { id: "a", startUs: 0, durationUs: 1e6, sourceStartUs: 0, sourceDurationUs: 1e6, assetId: "asset-1" },
            { id: "b", startUs: 2e6, durationUs: 1e6, sourceStartUs: 0, sourceDurationUs: 1e6, assetId: "asset-1" },
            { id: "blocker", startUs: 4e6, durationUs: 1e6, sourceStartUs: 0, sourceDurationUs: 1e6, assetId: "asset-1" },
          ],
        },
      ],
    });
  }

  const clipById = (id: string) =>
    currentProject().tracks.flatMap((t) => t.clips).find((c) => c.id === id)!;

  it("moves the whole selection by one delta, as ONE undoable command", () => {
    laneWithGroup();
    useEditorStore.getState().moveClips(["a", "b"], 500_000);

    expect(clipById("a").startUs).toBe(500_000);
    expect(clipById("b").startUs).toBe(2_500_000);
    // One entry, not one per clip — undo has to put the group back at once.
    expect(useEditorStore.getState().past).toHaveLength(1);

    useEditorStore.getState().undo();
    expect(clipById("a").startUs).toBe(0);
    expect(clipById("b").startUs).toBe(2e6);
  });

  it("clamps the group so the selection keeps its shape", () => {
    laneWithGroup();
    // `b` has 1s before the blocker even though `a` has room for 3s.
    useEditorStore.getState().moveClips(["a", "b"], 3e6);

    expect(clipById("b").startUs).toBe(3e6);
    expect(clipById("a").startUs).toBe(1e6);
    // The gap between them is the whole point of moving them together.
    expect(clipById("b").startUs - clipById("a").startUs).toBe(2e6);
  });

  it("does not touch history when the move resolves to nothing", () => {
    laneWithGroup();
    useEditorStore.getState().moveClips(["a", "b"], -5e6); // already at origin
    expect(clipById("a").startUs).toBe(0);
    expect(useEditorStore.getState().past).toHaveLength(0);
  });

  it("skips clips on locked lanes and moves the rest", () => {
    const base = useEditorStore.getState().project;
    useEditorStore.getState().replaceProject({
      ...base,
      tracks: [
        {
          id: "trk-video",
          type: "video",
          name: "Video",
          clips: [{ id: "free", startUs: 0, durationUs: 1e6, sourceStartUs: 0, sourceDurationUs: 1e6, assetId: "asset-1" }],
        },
        {
          id: "trk-audio",
          type: "audio",
          name: "Audio",
          locked: true,
          clips: [{ id: "pinned", startUs: 0, durationUs: 1e6, sourceStartUs: 0, sourceDurationUs: 1e6, assetId: "asset-1" }],
        },
      ],
    });

    useEditorStore.getState().moveClips(["free", "pinned"], 1e6);

    expect(clipById("free").startUs).toBe(1e6);
    expect(clipById("pinned").startUs).toBe(0);
  });
});

describe("asset removal keeps undo whole (INV-RES-004)", () => {
  beforeEach(() => {
    registeredFiles.clear();
    vi.mocked(mediaLibrary.remove).mockClear();
  });

  /** Imports one video and places it, so a removal has clips to take with it. */
  async function importAndPlaceVideo() {
    const file = new File([new Uint8Array([1])], "shot.mp4", { type: "video/mp4" });
    const [asset] = await useEditorStore.getState().importFiles([file]);
    useEditorStore.getState().addAssetToTimeline(asset.id);
    return asset;
  }

  function clipsUsing(assetId: string) {
    return currentProject()
      .tracks.flatMap((t) => t.clips)
      .filter((c) => c.assetId === assetId);
  }

  it("does not tear down media while the removal is still undoable", async () => {
    const asset = await importAndPlaceVideo();

    useEditorStore.getState().removeAsset(asset.id);

    expect(currentProject().mediaAssets.map((a) => a.id)).not.toContain(asset.id);
    // The file has to outlive the removal — ⌘Z can still bring the clips back.
    expect(mediaLibrary.remove).not.toHaveBeenCalled();
    expect(registeredFiles.has(asset.id)).toBe(true);
  });

  it("undo restores the clips AND the media they point at", async () => {
    const asset = await importAndPlaceVideo();
    const before = clipsUsing(asset.id).length;
    expect(before).toBeGreaterThan(0);

    useEditorStore.getState().removeAsset(asset.id);
    useEditorStore.getState().undo();

    expect(clipsUsing(asset.id)).toHaveLength(before);
    expect(currentProject().mediaAssets.map((a) => a.id)).toContain(asset.id);
    // Restoring clips whose file was already destroyed is the actual bug this
    // guards: they came back rendering black and vanished from the export.
    expect(registeredFiles.has(asset.id)).toBe(true);
  });

  it("releases media once no reachable history state names the asset", async () => {
    const asset = await importAndPlaceVideo();
    useEditorStore.getState().removeAsset(asset.id);
    expect(registeredFiles.has(asset.id)).toBe(true);

    // A new project drops the history that was keeping the asset alive.
    useEditorStore.getState().resetToNewProject();

    expect(mediaLibrary.remove).toHaveBeenCalledWith(asset.id);
    expect(registeredFiles.has(asset.id)).toBe(false);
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
    useEditorStore.getState().replaceProject({
      ...currentProject(),
      tracks: currentProject().tracks.map((t) =>
        t.type === "video" ? videoTrackWithDuration(1_000_000) : t,
      ),
    });
    useEditorStore.getState().addCta("Buy now");
    const cta = currentProject().tracks.find((t) => t.type === "cta")!.clips[0];
    expect(cta.startUs).toBe(0);
  });
});

describe("plain text placement", () => {
  // Symptom: the `text` lane existed in the model, renderer and timeline, but
  // no action could create one, so "Text" was a type users could never get.
  it("adds plain text at the playhead on a text lane, separate from hooks and CTAs", () => {
    useEditorStore.getState()._setPlayhead(1_500_000);
    useEditorStore.getState().addText("Wait for it");
    const textTrack = currentProject().tracks.find((t) => t.type === "text")!;
    expect(textTrack.clips).toHaveLength(1);
    const clip = textTrack.clips[0];
    expect(clip.startUs).toBe(1_500_000);
    expect(clip.durationUs).toBe(3_000_000);
    expect(clip.overlay?.text).toBe("Wait for it");
    expect(currentProject().tracks.some((t) => t.type === "hook" && t.clips.length > 0)).toBe(false);
  });

  it("selecting a plain text clip routes to the Text tool, and adding it is undoable", () => {
    useEditorStore.getState().addText("Note");
    const clip = currentProject().tracks.find((t) => t.type === "text")!.clips[0];
    useEditorStore.getState().setSelectedClip(clip.id);
    useEditorStore.getState().openMobileSheet("inspector");
    expect(useEditorStore.getState().activeTool).toBe("text");
    useEditorStore.getState().setSelectedClip(null);
    useEditorStore.getState().undo();
    expect(currentProject().tracks.find((t) => t.type === "text")?.clips ?? []).toHaveLength(0);
  });
});

describe("audio asset routing", () => {
  it("adds AUDIO assets to the audio track, not the video track", () => {
    const project = currentProject();
    useEditorStore.getState().replaceProject({
      ...project,
      mediaAssets: [
        {
          id: "music-1",
          name: "music.mp3",
          type: "audio",
          mimeType: "audio/mpeg",
          sizeBytes: 1,
          metadata: { durationUs: 2_000_000, hasAudio: true },
        },
      ],
    });

    useEditorStore.getState().addAssetToTimeline("music-1");

    const audioClips = currentProject().tracks.find((t) => t.type === "audio")!.clips;
    const videoClips = currentProject().tracks.find((t) => t.type === "video")!.clips;
    expect(audioClips).toHaveLength(1);
    expect(audioClips[0].assetId).toBe("music-1");
    expect(videoClips.every((c) => c.assetId !== "music-1")).toBe(true);
  });

  it("adds VIDEO assets to the video track", () => {
    const project = currentProject();
    useEditorStore.getState().replaceProject({
      ...project,
      mediaAssets: [
        {
          id: "vid-1",
          name: "clip.mp4",
          type: "video",
          mimeType: "video/mp4",
          sizeBytes: 1,
          metadata: { durationUs: 2_000_000, hasAudio: true },
        },
      ],
    });

    useEditorStore.getState().addAssetToTimeline("vid-1");

    const videoClips = currentProject().tracks.find((t) => t.type === "video")!.clips;
    const audioClips = currentProject().tracks.find((t) => t.type === "audio")!.clips;
    expect(videoClips).toHaveLength(2); // existing 5s clip + new one
    expect(videoClips.some((c) => c.assetId === "vid-1")).toBe(true);
    expect(audioClips).toHaveLength(0);
  });

  it("adds VIDEO assets to the main video layer when overlay layers exist", () => {
    const project = currentProject();
    useEditorStore.getState().replaceProject({
      ...project,
      mediaAssets: [
        {
          id: "vid-main",
          name: "main.mp4",
          type: "video",
          mimeType: "video/mp4",
          sizeBytes: 1,
          metadata: { durationUs: 2_000_000, hasAudio: true },
        },
      ],
      tracks: [
        ...project.tracks,
        { id: "trk-video-overlay", type: "video", name: "Video 2", clips: [] },
      ],
    });

    useEditorStore.getState().addAssetToTimeline("vid-main");

    const videoTracks = currentProject().tracks.filter((track) => track.type === "video");
    expect(videoTracks[0].clips.some((clip) => clip.assetId === "vid-main")).toBe(true);
    expect(videoTracks[1].clips.some((clip) => clip.assetId === "vid-main")).toBe(false);
  });
});

describe("drop-zone track assignment (Phase 0.1)", () => {
  function mediaAsset(id: string, type: "video" | "audio"): MediaAsset {
    return {
      id,
      name: `${id}.mp4`,
      type,
      mimeType: type === "video" ? "video/mp4" : "audio/mpeg",
      sizeBytes: 1,
      metadata: { durationUs: 2_000_000, hasAudio: true },
    };
  }

  function emptyTracks() {
    return [
      { id: "trk-hook", type: "hook" as const, name: "Hook", clips: [] },
      { id: "trk-cta", type: "cta" as const, name: "CTA", clips: [] },
      { id: "trk-caption", type: "caption" as const, name: "Captions", clips: [] },
      { id: "trk-video", type: "video" as const, name: "Main", clips: [] },
      { id: "trk-audio", type: "audio" as const, name: "Music", clips: [] },
    ];
  }

  it("creates a new content-typed lane when dropping on empty timeline space", () => {
    useEditorStore.getState().replaceProject({
      ...currentProject(),
      mediaAssets: [mediaAsset("vid-b", "video")],
      tracks: emptyTracks().map((t) =>
        t.id === "trk-video"
          ? {
              ...t,
              clips: [
                { id: "v1", startUs: 0, durationUs: 5_000_000, assetId: "vid-main" },
              ],
            }
          : t,
      ),
    });

    useEditorStore.getState().dropAssetToNewTrack("vid-b", 6_000_000);

    const videoTracks = currentProject().tracks.filter((t) => t.type === "video");
    expect(videoTracks).toHaveLength(2);
    expect(videoTracks[1].name).toBe("B-roll");
    expect(videoTracks[1].clips[0].assetId).toBe("vid-b");
    expect(videoTracks[1].clips[0].startUs).toBe(6_000_000);
  });

  it("bootstraps the hidden empty lane when no compatible lane has content", () => {
    useEditorStore.getState().replaceProject({
      ...currentProject(),
      mediaAssets: [mediaAsset("vid-a", "video")],
      tracks: emptyTracks(),
    });

    useEditorStore.getState().dropAssetToNewTrack("vid-a", 1_000_000);

    const videoTracks = currentProject().tracks.filter((t) => t.type === "video");
    expect(videoTracks).toHaveLength(1);
    expect(videoTracks[0].clips[0].assetId).toBe("vid-a");
  });

  it("names a second audio lane SFX when content already exists", () => {
    useEditorStore.getState().replaceProject({
      ...currentProject(),
      mediaAssets: [mediaAsset("aud-2", "audio")],
      tracks: emptyTracks().map((t) =>
        t.id === "trk-audio"
          ? {
              ...t,
              clips: [
                { id: "a1", startUs: 0, durationUs: 5_000_000, assetId: "aud-1" },
              ],
            }
          : t,
      ),
    });

    useEditorStore.getState().dropAssetToNewTrack("aud-2", 0);

    const audioTracks = currentProject().tracks.filter((t) => t.type === "audio");
    expect(audioTracks).toHaveLength(2);
    expect(audioTracks[1].name).toBe("SFX");
  });

  it("routes a row drop landing ON an existing clip to a new overlay lane", () => {
    useEditorStore.getState().replaceProject({
      ...currentProject(),
      mediaAssets: [mediaAsset("vid-b", "video")],
      tracks: emptyTracks().map((t) =>
        t.id === "trk-video"
          ? {
              ...t,
              clips: [
                { id: "v1", startUs: 0, durationUs: 5_000_000, assetId: "vid-main" },
              ],
            }
          : t,
      ),
    });

    // 2s is strictly inside the 0–5s clip → overlay intent.
    useEditorStore.getState().dropAssetToTrack("vid-b", "trk-video", 2_000_000);

    const videoTracks = currentProject().tracks.filter((t) => t.type === "video");
    expect(videoTracks).toHaveLength(2);
    expect(videoTracks[0].clips).toHaveLength(1); // main lane untouched
    expect(videoTracks[1].clips[0].startUs).toBe(2_000_000);
  });

  it("a row drop on free space stays on that row", () => {
    useEditorStore.getState().replaceProject({
      ...currentProject(),
      mediaAssets: [mediaAsset("vid-b", "video")],
      tracks: emptyTracks().map((t) =>
        t.id === "trk-video"
          ? {
              ...t,
              clips: [
                { id: "v1", startUs: 0, durationUs: 5_000_000, assetId: "vid-main" },
              ],
            }
          : t,
      ),
    });

    useEditorStore.getState().dropAssetToTrack("vid-b", "trk-video", 5_000_000);

    const videoTracks = currentProject().tracks.filter((t) => t.type === "video");
    expect(videoTracks).toHaveLength(1);
    expect(videoTracks[0].clips).toHaveLength(2);
    expect(videoTracks[0].clips[1].startUs).toBe(5_000_000);
  });
});

describe("track rename (Phase 0.3)", () => {
  it("renames a lane and the rename is undoable", () => {
    useEditorStore.getState().renameTrack("trk-video", "My Main");
    expect(currentProject().tracks.find((t) => t.id === "trk-video")!.name).toBe("My Main");

    useEditorStore.getState().undo();
    expect(currentProject().tracks.find((t) => t.id === "trk-video")!.name).not.toBe("My Main");
  });

  it("ignores blank names", () => {
    const before = currentProject().tracks.find((t) => t.id === "trk-video")!.name;
    useEditorStore.getState().renameTrack("trk-video", "   ");
    expect(currentProject().tracks.find((t) => t.id === "trk-video")!.name).toBe(before);
  });
});

describe("locked tracks are read-only", () => {
  function lockedSetup() {
    useEditorStore.getState().replaceProject({
      ...currentProject(),
      mediaAssets: [
        {
          id: "vid-l",
          name: "l.mp4",
          type: "video",
          mimeType: "video/mp4",
          sizeBytes: 1,
          metadata: { durationUs: 5_000_000, hasAudio: true },
        },
      ],
      tracks: [
        {
          id: "trk-video",
          type: "video" as const,
          name: "Main",
          locked: true,
          clips: [
            { id: "v1", startUs: 0, durationUs: 5_000_000, assetId: "vid-l" },
          ],
        },
        { id: "trk-video-2", type: "video" as const, name: "B-roll", clips: [] },
      ],
    });
  }

  it("blocks deleting clips on locked lanes", () => {
    lockedSetup();
    useEditorStore.setState({ selectedClipId: "v1", selectedClipIds: ["v1"] });
    useEditorStore.getState().deleteSelectedClips();
    expect(currentProject().tracks[0].clips).toHaveLength(1);

    useEditorStore.getState().deleteClipById("v1");
    expect(currentProject().tracks[0].clips).toHaveLength(1);
  });

  it("deletes only the editable part of a mixed selection, keeping locked clips selected", () => {
    lockedSetup();
    useEditorStore.getState().replaceProject({
      ...currentProject(),
      tracks: [
        ...currentProject().tracks,
        {
          id: "trk-video-3",
          type: "video" as const,
          name: "Overlay",
          clips: [
            { id: "v2", startUs: 0, durationUs: 5_000_000, assetId: "vid-l" },
          ],
        },
      ],
    });
    useEditorStore.setState({
      selectedClipId: "v2",
      selectedClipIds: ["v1", "v2"],
    });
    useEditorStore.getState().deleteSelectedClips();
    expect(currentProject().tracks.find((t) => t.id === "trk-video")!.clips).toHaveLength(1);
    expect(currentProject().tracks.find((t) => t.id === "trk-video-3")!.clips).toHaveLength(0);
    // The locked clip stays selected so the skip is visible.
    expect(useEditorStore.getState().selectedClipIds).toEqual(["v1"]);
  });

  it("blocks duplicating locked clips", () => {
    lockedSetup();
    useEditorStore.setState({ selectedClipId: "v1", selectedClipIds: ["v1"] });
    useEditorStore.getState().duplicateSelectedClips();
    expect(currentProject().tracks.flatMap((t) => t.clips)).toHaveLength(1);
  });

  it("blocks gizmo transforms on locked clips", () => {
    lockedSetup();
    useEditorStore.getState().updateClipTransform("v1", { x: 0.5 });
    expect(currentProject().tracks[0].clips[0].transform).toBeUndefined();
  });

  it("blocks moving clips into AND out of a locked lane", () => {
    lockedSetup();
    useEditorStore.getState().replaceProject({
      ...currentProject(),
      tracks: [
        {
          id: "trk-video",
          type: "video" as const,
          name: "Main",
          locked: true,
          clips: [
            { id: "v1", startUs: 0, durationUs: 5_000_000, assetId: "vid-l" },
          ],
        },
        {
          id: "trk-video-2",
          type: "video" as const,
          name: "B-roll",
          clips: [
            { id: "v2", startUs: 0, durationUs: 5_000_000, assetId: "vid-l" },
          ],
        },
      ],
    });

    // Into the locked lane.
    useEditorStore.getState().moveClipToTrack("v2", "trk-video");
    expect(currentProject().tracks.find((t) => t.id === "trk-video")!.clips).toHaveLength(1);
    expect(currentProject().tracks.find((t) => t.id === "trk-video-2")!.clips).toHaveLength(1);

    // Out of the locked lane.
    useEditorStore.getState().moveClipToTrack("v1", "trk-video-2");
    expect(currentProject().tracks.find((t) => t.id === "trk-video")!.clips).toHaveLength(1);
    expect(currentProject().tracks.find((t) => t.id === "trk-video-2")!.clips).toHaveLength(1);
  });

  it("allows everything again once the lane is unlocked", () => {
    lockedSetup();
    useEditorStore.getState().toggleTrackLocked("trk-video");
    useEditorStore.setState({ selectedClipId: "v1", selectedClipIds: ["v1"] });
    useEditorStore.getState().deleteSelectedClips();
    expect(currentProject().tracks[0].clips).toHaveLength(0);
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

describe("clip gain (audio level)", () => {
  function withAudioClip(gain?: number) {
    const base = currentProject();
    useEditorStore.getState().replaceProject({
      ...base,
      tracks: base.tracks.map((t) =>
        t.type === "audio"
          ? {
              ...t,
              clips: [
                {
                  id: "a1",
                  startUs: 0,
                  durationUs: 3_000_000,
                  sourceStartUs: 0,
                  sourceDurationUs: 3_000_000,
                  assetId: "asset-audio",
                  ...(gain === undefined ? {} : { gain }),
                },
              ],
            }
          : t,
      ),
    });
  }

  function audioClip() {
    return currentProject()
      .tracks.find((t) => t.type === "audio")!
      .clips.find((c) => c.id === "a1")!;
  }

  it("sets the gain on the addressed clip", () => {
    withAudioClip();
    useEditorStore.getState().setClipGain("a1", 0.4);
    expect(audioClip().gain).toBeCloseTo(0.4);
  });

  it("clamps out-of-range values — negative gain would invert phase downstream", () => {
    withAudioClip();
    useEditorStore.getState().setClipGain("a1", -3);
    expect(audioClip().gain).toBe(0);

    useEditorStore.getState().setClipGain("a1", 99);
    expect(audioClip().gain).toBe(2);
  });

  it("is undoable like any other edit", () => {
    withAudioClip(1);
    useEditorStore.getState().setClipGain("a1", 0);
    expect(audioClip().gain).toBe(0);

    useEditorStore.getState().undo();
    expect(audioClip().gain).toBe(1);

    useEditorStore.getState().redo();
    expect(audioClip().gain).toBe(0);
  });

  it("ignores an unknown clip id instead of throwing", () => {
    withAudioClip(1);
    expect(() => useEditorStore.getState().setClipGain("nope", 0.5)).not.toThrow();
    expect(audioClip().gain).toBe(1);
  });
});

describe("clip transform (overlay resize/reposition)", () => {
  function withVideoClip(transform?: Partial<ClipTransform>) {
    const base = currentProject();
    useEditorStore.getState().replaceProject({
      ...base,
      tracks: base.tracks.map((t) =>
        t.type === "video"
          ? {
              ...t,
              clips: [
                {
                  id: "v1",
                  startUs: 0,
                  durationUs: 5_000_000,
                  sourceStartUs: 0,
                  sourceDurationUs: 5_000_000,
                  assetId: "asset-1",
                  ...(transform ? { transform: { ...DEFAULT_TRANSFORM, ...transform } } : {}),
                },
              ],
            }
          : t,
      ),
    });
  }

  function videoTransform() {
    return currentProject().tracks.find((t) => t.type === "video")!.clips[0].transform!;
  }

  it("patches the transform, filling defaults for a clip without one", () => {
    withVideoClip();
    useEditorStore.getState().updateClipTransform("v1", { x: 0.25, scaleX: 0.5 });
    const t = videoTransform();
    expect(t.x).toBeCloseTo(0.25);
    expect(t.scaleX).toBeCloseTo(0.5);
    // Untouched fields come from DEFAULT_TRANSFORM, not the patch.
    expect(t.scaleY).toBe(1);
    expect(t.y).toBe(0);
    expect(t.opacity).toBe(1);
  });

  it("preserves untouched fields across successive patches", () => {
    withVideoClip();
    useEditorStore.getState().updateClipTransform("v1", { y: 0.1 });
    useEditorStore.getState().updateClipTransform("v1", { scaleX: 0.3, scaleY: 0.3 });
    const t = videoTransform();
    expect(t.y).toBeCloseTo(0.1);
    expect(t.scaleX).toBeCloseTo(0.3);
  });

  it("coalesces a drag into ONE undo step", () => {
    withVideoClip();
    const pastBefore = useEditorStore.getState().past.length;
    useEditorStore.getState().updateClipTransform("v1", { x: 0.1 });
    useEditorStore.getState().updateClipTransform("v1", { x: 0.2 });
    useEditorStore.getState().updateClipTransform("v1", { x: 0.3 });
    expect(useEditorStore.getState().past.length).toBe(pastBefore + 1);
    useEditorStore.getState().undo();
    // Undo lands on the pre-drag snapshot, where the clip had no transform.
    expect(currentProject().tracks.find((t) => t.type === "video")!.clips[0].transform).toBeUndefined();
  });
});

describe("working panel navigation — INV-UI-001", () => {
  it("switching or collapsing tools preserves selection, playhead and redo history", () => {
    const store = useEditorStore.getState();
    store.addHook("Keep this edit");
    store.undo();
    store.setSelectedClip("v1");
    store._setPlayhead(1_250_000);
    const before = useEditorStore.getState();
    const project = before.project;
    const past = before.past;
    const future = before.future;
    for (const tool of ["media", "text", "music"] as const) {
      store.setActiveTool(tool);
      store.toggleWorkspace();
      store.toggleWorkspace();
      const after = useEditorStore.getState();
      expect(after.activeTool).toBe(tool);
      expect(after.selectedClipId).toBe("v1");
      expect(after.playheadUs).toBe(1_250_000);
      expect(after.project).toBe(project);
      expect(after.past).toBe(past);
      expect(after.future).toBe(future);
    }
    store.setSelectedClip(null);
    expect(useEditorStore.getState().activeTool).toBe("music");
  });

  it("mobile text and caption actions open the intended workspace without clearing selection", () => {
    const store = useEditorStore.getState();
    store.addHook("Headline");
    const hook = useEditorStore.getState().project.tracks.find((t) => t.type === "hook")!.clips[0];
    store.setSelectedClip(hook.id);
    store.openMobileSheet("cta");
    expect(useEditorStore.getState()).toMatchObject({
      mobileSheetPanel: "workspace", activeTool: "text", textKind: "cta", selectedClipId: hook.id,
    });
    store.openMobileSheet("hooks");
    expect(useEditorStore.getState().textKind).toBe("headline");
    store.openMobileSheet("music");
    expect(useEditorStore.getState().activeTool).toBe("music");
    store.openMobileSheet("inspector");
    expect(useEditorStore.getState().activeTool).toBe("text");
    store.openMobileSheet("volume");
    expect(useEditorStore.getState().mobileSheetPanel).toBe("volume");
    // The header's aspect button opens this sheet; nothing else reaches it.
    store.openMobileSheet("aspect");
    expect(useEditorStore.getState().mobileSheetPanel).toBe("aspect");
    store.closeMobileSheet();
    expect(useEditorStore.getState().activeTool).toBe("text");
    expect(useEditorStore.getState().selectedClipId).toBe(hook.id);
  });
});

describe("captions live in the Text tool (D-010)", () => {
  // Symptom guarded: a separate Captions tool cost a slot in the phone's only
  // nav row; selecting a caption, or generating them, must land in Text.
  it("selecting a caption clip opens the Text tool", () => {
    useEditorStore.getState().replaceProject({
      ...currentProject(),
      tracks: currentProject().tracks.map((t) =>
        t.type === "caption"
          ? { ...t, clips: [{ id: "cap-1", startUs: 0, durationUs: 1_000_000, caption: { text: "hi", words: [] } }] }
          : t,
      ),
    });
    useEditorStore.getState().setActiveTool("media");
    useEditorStore.getState().setSelectedClip("cap-1");
    useEditorStore.getState().openMobileSheet("inspector");
    expect(useEditorStore.getState().activeTool).toBe("text");
  });

  it("generating captions shows them in the Text tool with nothing selected", async () => {
    useEditorStore.getState().setActiveTool("media");
    useEditorStore.getState().setSelectedClip("v1");
    await useEditorStore.getState().generateCaptions("auto");
    const state = useEditorStore.getState();
    expect(state.project.tracks.find((t) => t.type === "caption")!.clips.length).toBeGreaterThan(0);
    expect(state.activeTool).toBe("text");
    expect(state.selectedClipId).toBeNull();
  });
});

describe("media placement says where it lands (U3)", () => {
  const asset = (id: string, type: "video" | "image"): MediaAsset => ({
    id,
    name: id,
    type,
    mimeType: type === "video" ? "video/mp4" : "image/png",
    sizeBytes: 1,
    metadata: { durationUs: type === "video" ? 2_000_000 : 0, hasAudio: type === "video" },
  });
  const file = (name: string, type = "video/mp4") =>
    new File([new Uint8Array([1])], name, { type });

  function withAssets(...assets: MediaAsset[]) {
    // "asset-1" is the main clip the shared fixture already has on the timeline.
    useEditorStore.getState().replaceProject({ ...currentProject(), mediaAssets: [asset("asset-1", "video"), ...assets] });
  }

  it("puts an overlay on its own new layer at the playhead, not on the main video", () => {
    withAssets(asset("broll", "video"));
    useEditorStore.getState()._setPlayhead(2_000_000);

    useEditorStore.getState().addOverlayAtPlayhead("broll");

    const lanes = currentProject().tracks.filter((t) => t.type === "video");
    expect(lanes).toHaveLength(2);
    expect(lanes[0].clips.map((c) => c.assetId)).toEqual(["asset-1"]);
    expect(lanes[1].clips).toHaveLength(1);
    expect(lanes[1].clips[0]).toMatchObject({ assetId: "broll", startUs: 2_000_000 });
  });

  it("editing an overlay clip opens Media — there is no separate Overlays tool", () => {
    withAssets(asset("broll", "video"), asset("logo", "image"));
    useEditorStore.getState().addOverlayAtPlayhead("broll");
    useEditorStore.getState().addOverlayAtPlayhead("logo");
    const overlays = currentProject().tracks.filter((t) => t.type === "video").slice(1).flatMap((t) => t.clips);
    expect(overlays.length).toBeGreaterThanOrEqual(2);
    for (const clip of overlays) {
      useEditorStore.getState().setActiveTool("music");
      useEditorStore.getState().setSelectedClip(clip.id);
      useEditorStore.getState().openMobileSheet("inspector");
      expect(useEditorStore.getState().activeTool).toBe("media");
    }
  });

  it("undoes an overlay as one step, taking its layer with it", () => {
    withAssets(asset("broll", "video"));
    useEditorStore.getState()._setPlayhead(1_000_000);
    const lanesBefore = currentProject().tracks.length;

    useEditorStore.getState().addOverlayAtPlayhead("broll");
    useEditorStore.getState().undo();

    expect(currentProject().tracks).toHaveLength(lanesBefore);
  });

  it("drops an image overlay at the playhead, not back at 0s", () => {
    withAssets(asset("sticker", "image"));
    useEditorStore.getState()._setPlayhead(1_500_000);

    useEditorStore.getState().addAssetToTimeline("sticker");

    const placed = currentProject()
      .tracks.flatMap((t) => t.clips)
      .find((c) => c.assetId === "sticker");
    expect(placed?.startUs).toBe(1_500_000);
  });

  it("first-use 'Add your main video' imports and places on the main lane in one undo step", async () => {
    useEditorStore.getState().replaceProject({
      ...currentProject(),
      tracks: currentProject().tracks.map((t) => (t.type === "video" ? { ...t, clips: [] } : t)),
    });

    await useEditorStore.getState().addMainVideo([file("a.mp4"), file("b.mp4")]);

    const lanes = currentProject().tracks.filter((t) => t.type === "video");
    expect(lanes).toHaveLength(1);
    expect(lanes[0].clips.map((c) => c.startUs)).toEqual([0, 1e6]);
    expect(useEditorStore.getState().selectedClipId).toBe(lanes[0].clips[0].id);

    useEditorStore.getState().undo();
    expect(currentProject().tracks.find((t) => t.type === "video")!.clips).toHaveLength(0);
    // The files stay in the library: undo removes the placement, not the import.
    expect(currentProject().mediaAssets.map((a) => a.id)).toEqual(expect.arrayContaining(["asset-a.mp4", "asset-b.mp4"]));
  });

  it("a later main video continues the sequence instead of landing under the playhead", async () => {
    useEditorStore.getState()._setPlayhead(1_000_000);

    await useEditorStore.getState().addMainVideo([file("next.mp4")]);

    const main = currentProject().tracks.find((t) => t.type === "video")!;
    expect(main.clips.find((c) => c.assetId === "asset-next.mp4")?.startUs).toBe(5_000_000);
  });

  it("leaves non-video files in the library only", async () => {
    const before = currentProject().tracks.flatMap((t) => t.clips).length;

    await useEditorStore.getState().addMainVideo([file("song.mp3", "audio/mpeg")]);

    expect(currentProject().tracks.flatMap((t) => t.clips)).toHaveLength(before);
  });
});

describe("a volume drag is one undo step (INV-HIST-003)", () => {
  it("collapses a slider's stream of gain changes into a single history entry", () => {
    const depth = () => useEditorStore.getState().past.length;
    const before = depth();
    for (let i = 0; i <= 20; i++) useEditorStore.getState().setClipGain("v1", i / 10);

    expect(depth()).toBe(before + 1);
    useEditorStore.getState().undo();
    expect(currentProject().tracks.flatMap((t) => t.clips).find((c) => c.id === "v1")?.gain).toBeUndefined();
  });
});
