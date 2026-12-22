/**
 * Dedicated Home ↔ Editor multi-project session invariants.
 *
 * Users manage all saved edits on the Projects Home screen and open one edit
 * at a time into a dedicated edit session (Instagram Edits style). Returning
 * home flushes edits and releases RAM decode sessions cleanly; deleting a
 * project never resurrects it or removes media blobs shared by a duplicate.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { EditorProject } from "@/lib/editor/model/types";
import { summarizeProject } from "@/lib/editor/timeline/TimelineEngine";

const savedProjects = new Map<string, EditorProject>();
const deletedMediaIds = new Set<string>();
const registeredFiles = new Set<string>();

vi.mock("@/lib/editor/services/mediaLibrary", () => ({
  mediaLibrary: {
    importFile: vi.fn(async (file: File) => {
      const id = `asset-${file.name}`;
      registeredFiles.add(id);
      return {
        id,
        name: file.name,
        type: file.type.startsWith("audio") ? "audio" : "video",
        mimeType: file.type,
        sizeBytes: 1,
        metadata: { durationUs: 2_000_000, hasAudio: true },
      };
    }),
    getFile: vi.fn(),
    hasFile: vi.fn((id: string) => registeredFiles.has(id)),
    registeredAssetIds: vi.fn(() => [...registeredFiles]),
    enrich: vi.fn(async () => ({
      filmstrip: ["data:image/jpeg;base64,thumb"],
      waveform: new Float32Array(8),
    })),
    decodeAudio: vi.fn(),
    remove: vi.fn((id: string) => {
      registeredFiles.delete(id);
    }),
    persist: vi.fn(async () => {}),
    restoreAssets: vi.fn(async (assets: EditorProject["mediaAssets"]) => ({
      assets,
      filmstrips: {},
      waveforms: {},
    })),
    extractSpeechPcm: vi.fn(async () => null),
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
    save: vi.fn(async (p: EditorProject) => {
      savedProjects.set(p.id, structuredClone(p));
    }),
    saveProjectOnly: vi.fn(async (p: EditorProject) => {
      savedProjects.set(p.id, structuredClone(p));
    }),
    load: vi.fn(async (id: string) => {
      const found = savedProjects.get(id);
      return found ? structuredClone(found) : null;
    }),
    delete: vi.fn(async (id: string) => {
      savedProjects.delete(id);
    }),
    listAll: vi.fn(async () => [...savedProjects.values()].map((p) => structuredClone(p))),
    listSummaries: vi.fn(async () =>
      [...savedProjects.values()].map(summarizeProject).sort((a, b) => b.updatedAt - a.updatedAt),
    ),
    getLastProjectId: vi.fn(async () => null),
    setLastProjectId: vi.fn(async () => {}),
    getOpenProjectIds: vi.fn(async () => []),
    saveOpenProjectIds: vi.fn(async () => {}),
  },
  mediaRepository: {
    putMedia: vi.fn(async () => {}),
    getMedia: vi.fn(async () => null),
    deleteMedia: vi.fn(async (id: string) => {
      deletedMediaIds.add(id);
    }),
  },
}));

import { useEditorStore } from "@/lib/stores/editorStore";
import { mediaLibrary } from "@/lib/editor/services/mediaLibrary";
import { projectRepository } from "@/lib/editor/persistence/ProjectRepository";
import { createEmptyProject } from "@/lib/editor/model/defaults";

beforeEach(() => {
  savedProjects.clear();
  deletedMediaIds.clear();
  registeredFiles.clear();
  const base = createEmptyProject("Project A", "9:16");
  savedProjects.set(base.id, structuredClone(base));
  useEditorStore.getState().replaceProject(base);
});

describe("Projects Home and dedicated edit sessions", () => {
  it("boots to the Projects Home screen with saved project summaries", async () => {
    const second = createEmptyProject("YouTube Cut", "16:9");
    savedProjects.set(second.id, structuredClone(second));

    await useEditorStore.getState().initialize();
    const state = useEditorStore.getState();
    expect(state.view).toBe("home");
    expect(state.loaded).toBe(true);
    expect(state.projectSummaries).toHaveLength(2);
    expect(state.projectSummaries.map((s) => s.name)).toEqual(
      expect.arrayContaining(["Project A", "YouTube Cut"]),
    );
  });

  it("flushes edits and releases RAM decode sessions on returnToProjects, then reopens cleanly", async () => {
    const idA = useEditorStore.getState().project.id;
    const file = new File(["bytes"], "clip-a.mp4", { type: "video/mp4" });
    await useEditorStore.getState().importFiles([file]);
    useEditorStore.getState().addHook("Opening Hook");

    expect(useEditorStore.getState().view).toBe("editor");
    expect(registeredFiles.has("asset-clip-a.mp4")).toBe(true);

    // Returning to Projects Home flushes edits to IndexedDB and releases RAM media.
    await useEditorStore.getState().returnToProjects();
    expect(useEditorStore.getState().view).toBe("home");
    expect(registeredFiles.has("asset-clip-a.mp4")).toBe(false);
    expect(savedProjects.get(idA)?.tracks.find((t) => t.type === "hook")?.clips).toHaveLength(1);

    // Opening the project re-enters a dedicated edit session with the saved hook.
    await useEditorStore.getState().openProject(idA);
    expect(useEditorStore.getState().view).toBe("editor");
    expect(useEditorStore.getState().project.id).toBe(idA);
    expect(
      useEditorStore.getState().project.tracks.find((t) => t.type === "hook")?.clips[0]?.overlay?.text,
    ).toBe("Opening Hook");
  });

  it("creates a project directly from dropped video files and captures its poster thumbnail", async () => {
    await useEditorStore.getState().returnToProjects();
    const file = new File(["bytes"], "summer_trip_cut.mp4", { type: "video/mp4" });
    const id = await useEditorStore.getState().createProjectFromFiles([file], "9:16");

    const state = useEditorStore.getState();
    expect(state.view).toBe("editor");
    expect(state.project.id).toBe(id);
    expect(state.project.name).toBe("summer trip cut");
    expect(state.project.tracks.find((t) => t.type === "video")?.clips).toHaveLength(1);
    expect(state.project.thumbnail).toBe("data:image/jpeg;base64,thumb");
    expect(state.projectSummaries.find((s) => s.id === id)?.thumbnail).toBe(
      "data:image/jpeg;base64,thumb",
    );
  });

  it("duplicates in-place from Home and protects shared media blobs when deleting", async () => {
    const idA = useEditorStore.getState().project.id;
    const file = new File(["bytes"], "shared.mp4", { type: "video/mp4" });
    await useEditorStore.getState().importFiles([file]);
    await useEditorStore.getState().returnToProjects();

    // Duplicate from Home stays on Home and adds the copy to the gallery.
    const copyId = await useEditorStore.getState().duplicateProject(idA, { open: false });
    expect(copyId).toBeTruthy();
    expect(useEditorStore.getState().view).toBe("home");
    expect(useEditorStore.getState().projectSummaries.map((s) => s.id)).toEqual(
      expect.arrayContaining([idA, copyId]),
    );

    // Deleting the copy must NOT delete the shared media blob still used by Project A.
    await useEditorStore.getState().deleteProject(copyId!);
    expect(deletedMediaIds.has("asset-shared.mp4")).toBe(false);
    expect(savedProjects.has(copyId!)).toBe(false);

    // Deleting the last referencing project cleans up the blob and stays on Home.
    await useEditorStore.getState().deleteProject(idA);
    expect(deletedMediaIds.has("asset-shared.mp4")).toBe(true);
    expect(useEditorStore.getState().view).toBe("home");
    expect(useEditorStore.getState().projectSummaries).toHaveLength(0);
  });

  it("renames a project from Home without opening the editor", async () => {
    const idA = useEditorStore.getState().project.id;
    await useEditorStore.getState().returnToProjects();

    await useEditorStore.getState().renameProjectById(idA, "Final Cut");
    expect(useEditorStore.getState().view).toBe("home");
    expect(savedProjects.get(idA)?.name).toBe("Final Cut");
    expect(useEditorStore.getState().projectSummaries.find((s) => s.id === idA)?.name).toBe(
      "Final Cut",
    );
  });

  it("sets canvas background color undoably and preserves it on aspect ratio switch", () => {
    const store = useEditorStore.getState();
    store.setCanvasBackground("#f4f1ea");
    expect(useEditorStore.getState().project.canvas.backgroundColor).toBe("#f4f1ea");

    useEditorStore.getState().setAspectRatio("16:9");
    expect(useEditorStore.getState().project.aspectRatio).toBe("16:9");
    expect(useEditorStore.getState().project.canvas.backgroundColor).toBe("#f4f1ea");

    useEditorStore.getState().undo();
    expect(useEditorStore.getState().project.aspectRatio).toBe("9:16");
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().project.canvas.backgroundColor).toBe("#000000");
  });
});

describe("work the browser could not store is never lost quietly (INV-PERSIST-002)", () => {
  const video = (name: string) => new File(["bytes"], name, { type: "video/mp4" });

  it("Projects does not throw away an edit whose save was refused, unless told to", async () => {
    useEditorStore.getState().addHook("Unsaved");
    vi.mocked(projectRepository.save).mockRejectedValueOnce(new Error("QuotaExceededError"));
    await useEditorStore.getState().returnToProjects();

    const s = useEditorStore.getState();
    expect(s.view).toBe("editor");
    expect(s.saveState).toBe("error");
    expect(s.toasts.at(-1)?.action?.label).toBe("Leave anyway");

    vi.mocked(projectRepository.save).mockRejectedValueOnce(new Error("QuotaExceededError"));
    await useEditorStore.getState().returnToProjects({ discardUnsaved: true });
    expect(useEditorStore.getState().view).toBe("home");
  });

  it("a video that didn't fit in storage is flagged, and ⌘S retries it", async () => {
    vi.mocked(mediaLibrary.persist).mockRejectedValueOnce(new Error("QuotaExceededError"));
    await useEditorStore.getState().importFiles([video("huge.mp4")]);
    await vi.waitFor(() => expect(useEditorStore.getState().unstoredAssetIds).toEqual(["asset-huge.mp4"]));
    expect(useEditorStore.getState().toasts.at(-1)?.message).toMatch(/storage is full/);

    await useEditorStore.getState().saveNow();
    expect(useEditorStore.getState().unstoredAssetIds).toEqual([]);
  });

  it("a file that can't be read back stays referenced by the project", async () => {
    const id = useEditorStore.getState().project.id;
    await useEditorStore.getState().importFiles([video("a.mp4")]);
    await useEditorStore.getState().returnToProjects();
    vi.mocked(mediaLibrary.restoreAssets).mockImplementationOnce(async (assets) => ({
      assets, missingIds: assets.map((a) => a.id), filmstrips: {}, waveforms: {},
    }));
    await useEditorStore.getState().openProject(id);
    expect(useEditorStore.getState().missingAssetIds).toEqual(["asset-a.mp4"]);
    await useEditorStore.getState().saveNow();
    expect(savedProjects.get(id)?.mediaAssets.map((a) => a.id)).toEqual(["asset-a.mp4"]);
  });
});

describe("slow work stays with the project that started it (INV-STORE-007)", () => {
  it("an import that finishes after leaving doesn't land in the next project", async () => {
    let finish!: () => void;
    const gate = new Promise<void>((r) => { finish = r; });
    vi.mocked(mediaLibrary.importFile).mockImplementationOnce(async (file) => {
      await gate;
      registeredFiles.add("asset-slow");
      return { id: "asset-slow", name: file.name, type: "video", mimeType: "video/mp4", sizeBytes: 1, metadata: { durationUs: 1e6, hasAudio: false } } as never;
    });
    const pending = useEditorStore.getState().addMainVideo([new File(["x"], "slow.mp4", { type: "video/mp4" })]);
    await useEditorStore.getState().returnToProjects();
    await useEditorStore.getState().createNewProject({ name: "Next" });
    finish();
    await pending;

    expect(useEditorStore.getState().project.name).toBe("Next");
    expect(useEditorStore.getState().project.mediaAssets).toHaveLength(0);
    expect(registeredFiles.has("asset-slow")).toBe(false);
  });
});

describe("a drop that can't be read leaves nothing behind (INV-STORE-008)", () => {
  it("removes the empty project and keeps the message saying why", async () => {
    await useEditorStore.getState().returnToProjects();
    const before = savedProjects.size;
    vi.mocked(mediaLibrary.importFile).mockRejectedValueOnce(new Error("This file can't be read."));

    const id = await useEditorStore.getState().createProjectFromFiles([new File(["x"], "broken.mp4", { type: "video/mp4" })]);

    expect(id).toBeNull();
    const s = useEditorStore.getState();
    expect(s.view).toBe("home");
    expect(savedProjects.size).toBe(before);
    expect(s.projectSummaries.some((p) => p.name === "broken")).toBe(false);
    expect(s.toasts.map((t) => t.message)).toContain("This file can't be read.");
  });
});
