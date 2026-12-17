import { create } from "zustand";
import { selectionWorkspace, type TextKind, type WorkspaceTool } from "./workspace";
import type {
  AspectRatioId, CaptionStyle, ClipTransform, EditorProject, MediaAsset,
  TextOverlayData, TextStyle, TimelineClip, TimelineTrack, TimelineTransition,
} from "../editor/model/types";
import { DEFAULT_TRANSFORM } from "../editor/model/types";
import { createEmptyProject, makeCanvas, uid, DEFAULT_IMAGE_DURATION_US } from "../editor/model/defaults";
import type { EditorCommand } from "../editor/commands";
import { PlaybackController } from "../editor/playback/PlaybackController";
import { CommandHistory } from "../editor/services/commandHistory";
import { mediaLibrary } from "../editor/services/mediaLibrary";
import { previewAudio } from "../editor/services/previewAudio";
import {
  addClipToTrack, addClipToTrackById, addTrack as opAddTrack, canMergeCaptions, canSplitAt,
  deleteClip as opDeleteClip, findFreeStartUs, mergeCaptionClips as opMergeCaptions,
  moveClip as opMoveClip, moveClipToTrack as opMoveClipToTrack, resolveGroupMoveUs,
  moveTrackWithinGroup as opMoveTrackWithinGroup, reconcileCaptionWords,
  removeTrack as opRemoveTrack, renameTrack as opRenameTrack, splitClipAt,
  trimClip as opTrimClip, trimClipToSide as opTrimClipToSide,
} from "../editor/timeline/TimelineOperations";
import { copyClips, pasteClips as opPasteClips, type TimelineClipboard } from "../editor/timeline/TimelineClipboard";
import { findClip, projectDurationUs, summarizeProject, type ProjectSummary } from "../editor/timeline/TimelineEngine";
export type { ProjectSummary };
import { clampZoom } from "../editor/timeline/TimelineViewport";
import { transcriptionProvider } from "../editor/ai/transcription";
import { contentProvider } from "../editor/ai/content";
import { mediaRepository, projectRepository } from "../editor/persistence/ProjectRepository";
import { detectCapabilities } from "../media/capability";
import {
  assetImportCompleted, assetImportFailed, assetImportStarted, captionsMerged, clipAdded,
  clipDeleted, clipSplit, filterApplied, registerProjectProvider, startEditorSession,
  textAdded, transitionSet, type ClipAddSource,
} from "../telemetry";

export type MobileSheetPanel = "workspace" | "filters" | "volume" | "timing" | "aspect" | null;
export type MobileSheetRequest = NonNullable<MobileSheetPanel> | WorkspaceTool | "inspector" | "hooks" | "cta";
export type LayoutMode = "flexible" | "preview" | "timeline";
export type SaveState = "idle" | "saving" | "saved" | "error";

export interface ToastAction { label: string; run(): void }
export interface Toast { id: string; message: string; action?: ToastAction }
export interface PhantomLane { trackType: "video" | "audio"; startUs: number; durationUs: number; label: string }
export interface TimelineDragPreview { clipId: string; sourceTrackId: string; targetTrackId: string; startUs: number; durationUs: number; label: string }

export type AppView = "home" | "editor";

export interface EditorUIState {
  view: AppView;
  selectedClipId: string | null;
  selectedClipIds: string[];
  playheadUs: number;
  zoom: number;
  isPlaying: boolean;
  workspaceOpen: boolean;
  inspectorOpen: boolean;
  activeTool: WorkspaceTool;
  textKind: TextKind;
  isExporting: boolean;
  toasts: Toast[];
  saveState: SaveState;
  lastSavedAt: number | null;
  layoutMode: LayoutMode;
  dropTargetTrackId: string | null;
  timelineDragPreview: TimelineDragPreview | null;
  groupDragDeltaUs: number | null;
  phantomLane: PhantomLane | null;
  importQueue: { total: number; done: number; names: string[] } | null;
  collapsedTrackIds: string[];
  draggingAssetId: string | null;
  snapEnabled: boolean;
  activeSnapUs: number | null;
  loopPlayback: boolean;
  mobileSheetPanel: MobileSheetPanel;
}

export interface EditorStore extends EditorUIState {
  project: EditorProject;
  past: EditorProject[];
  future: EditorProject[];
  projectSummaries: ProjectSummary[];
  loaded: boolean;
  browserSupported: boolean;
  generatingCaptions: boolean;
  captionMockNotice: boolean;
  filmstrips: Record<string, string[]>;
  waveforms: Record<string, Float32Array>;
  clipboard: TimelineClipboard | null;

  initialize(): Promise<void>;
  loadProject(id: string): Promise<void>;
  resetToNewProject(): void;
  replaceProject(project: EditorProject): void;
  refreshProjects(): Promise<void>;
  returnToProjects(): Promise<void>;
  createNewProject(options?: { name?: string; aspectRatio?: AspectRatioId }): Promise<string>;
  createProjectFromFiles(files: FileList | File[], aspectRatio?: AspectRatioId): Promise<string>;
  openProject(id: string): Promise<void>;
  duplicateProject(id: string, options?: { open?: boolean }): Promise<string | null>;
  deleteProject(id: string): Promise<void>;
  renameProjectById(id: string, name: string): Promise<void>;
  execute(command: EditorCommand): void;
  undo(): void;
  redo(): void;
  canUndo(): boolean;
  canRedo(): boolean;

  toggleWorkspace(): void;
  setWorkspaceOpen(open: boolean): void;
  toggleInspector(): void;
  setInspectorOpen(open: boolean): void;
  setActiveTool(tool: WorkspaceTool): void;
  setTextKind(kind: TextKind): void;
  setSelectedClip(clipId: string | null): void;
  toggleClipSelection(clipId: string): void;
  selectClips(clipIds: string[]): void;
  deleteSelectedClips(): void;
  moveClips(clipIds: string[], deltaUs: number): void;
  setGroupDragDelta(deltaUs: number | null): void;
  setZoom(zoom: number): void;
  setLayoutMode(mode: LayoutMode): void;
  showToast(message: string, action?: ToastAction): void;
  dismissToast(id: string): void;
  openMobileSheet(panel: MobileSheetRequest): void;
  closeMobileSheet(): void;
  _setPlayhead(us: number): void;
  _setIsPlaying(playing: boolean): void;

  importFiles(files: FileList | File[]): Promise<MediaAsset[]>;
  addAssetToTimeline(assetId: string): void;
  importFilesToTimeline(files: FileList | File[], target: { trackId?: string; startUs: number }): Promise<void>;
  dropAssetToTrack(assetId: string, trackId: string, startUs: number): void;
  dropAssetToNewTrack(assetId: string, startUs: number, source?: ClipAddSource): void;
  addMainVideo(files: FileList | File[]): Promise<void>;
  addOverlayAtPlayhead(assetId: string): void;
  removeAsset(assetId: string): void;

  splitSelectedAtPlayhead(): void;
  deleteClipById(clipId: string): void;
  moveClip(clipId: string, newStartUs: number): void;
  trimClip(clipId: string, opts: { newStartUs?: number; newDurationUs?: number }): void;
  mergeSelectedCaptions(clipAId: string, clipBId: string): void;
  updateCaptionText(clipId: string, text: string): void;
  updateOverlay(clipId: string, patch: Partial<TextOverlayData>): void;
  updateOverlayStyle(clipId: string, patch: Partial<TextStyle>): void;
  setClipGain(clipId: string, gain: number): void;
  updateClipTransform(clipId: string, patch: Partial<ClipTransform>): void;
  updateClipTransformsBatch(entries: Array<{ clipId: string; patch: Partial<ClipTransform> }>): void;
  setClipFilterPreset(clipId: string, presetId: string, intensity?: number): void;
  setClipFilterIntensity(clipId: string, intensity: number): void;
  upsertTransition(trackId: string, afterClipId: string, patch: Partial<Pick<TimelineTransition, "type" | "durationUs">>): void;
  removeTransition(trackId: string, transitionId: string): void;

  addTimelineTrack(type: TimelineTrack["type"]): void;
  removeTimelineTrack(trackId: string): void;
  moveTrackLayer(trackId: string, direction: -1 | 1): void;
  renameTrack(trackId: string, name: string): void;
  toggleTrackMuted(trackId: string): void;
  toggleTrackHidden(trackId: string): void;
  toggleTrackLocked(trackId: string): void;
  moveClipToTrack(clipId: string, targetTrackId: string, newStartUs?: number): void;
  setDropTargetTrack(trackId: string | null): void;
  setTimelineDragPreview(preview: TimelineDragPreview | null): void;
  setPhantomLane(lane: PhantomLane | null): void;
  setDraggingAsset(assetId: string | null): void;
  toggleTrackCollapsed(trackId: string): void;
  moveClipToNewTrack(clipId: string, startUs: number): void;
  toggleSnapping(): void;
  setActiveSnap(us: number | null): void;
  toggleLoop(): void;

  copySelectedClips(): void;
  cutSelectedClips(): void;
  pasteClips(): void;
  duplicateSelectedClips(): void;
  trimSelectionToSide(keep: "left" | "right"): void;

  generateCaptions(language?: string): Promise<void>;
  setCaptionStyle(styleId: string): void;
  updateCaptionStyle(patch: Partial<CaptionStyle>): void;

  addHook(text: string): void;
  addCta(text: string): void;
  addText(text: string): void;
  generateHooks(input?: { context?: string }): Promise<string[]>;
  generateCTAs(goal: string, customGoal?: string): Promise<string[]>;
  setAspectRatio(aspect: AspectRatioId): void;
  setCanvasBackground(color: string): void;
  renameProject(name: string): void;
}

const LOCKED_MSG = "Unlock the track to edit its clips.";
const PIP_TRANSFORM: ClipTransform = { x: 0, y: 0.22, scaleX: 0.5, scaleY: 0.5, rotation: 0, opacity: 1 };
const OVERLAY_PRESETS: Record<"hook" | "cta" | "text", { label: string; y: number; style: TextStyle }> = {
  hook: { label: "Add hook", y: 0.18, style: { fontFamily: "'Arial Black', Impact, sans-serif", fontSize: 0.055, fontWeight: 900, color: "#FFE81A", strokeColor: "#000000", strokeWidth: 8, textAlign: "center" } },
  cta: { label: "Add CTA", y: 0.82, style: { fontFamily: "'Inter', 'Helvetica Neue', Arial, sans-serif", fontSize: 0.042, fontWeight: 800, color: "#FFFFFF", backgroundColor: "#FF2D55E6", strokeColor: "#000000", strokeWidth: 4, textAlign: "center" } },
  text: { label: "Add text", y: 0.5, style: { fontFamily: "'Inter', 'Helvetica Neue', Arial, sans-serif", fontSize: 0.045, fontWeight: 700, color: "#FFFFFF", strokeColor: "#000000", strokeWidth: 6, textAlign: "center" } },
};

const history = new CommandHistory(createEmptyProject());
export const getFileForAsset = (assetId: string): File | undefined => mediaLibrary.getFile(assetId);

export const playbackController = new PlaybackController({
  getPlayheadUs: () => useEditorStore.getState().playheadUs,
  setPlayheadUs: (us) => useEditorStore.getState()._setPlayhead(us),
  getDurationUs: () => projectDurationUs(useEditorStore.getState().project),
  onPlaybackFrame: () => {},
  setIsPlaying: (playing) => useEditorStore.getState()._setIsPlaying(playing),
  onSeek: (us) => { const { project, isPlaying } = useEditorStore.getState(); if (isPlaying) void previewAudio.sync(project, us); },
  getAudioClockUs: () => previewAudio.nowUs(),
  getFps: () => useEditorStore.getState().project.canvas.fps,
  getLoop: () => useEditorStore.getState().loopPlayback,
});

const trackOfClip = (project: EditorProject, clipId: string) => findClip(project, clipId)?.track ?? null;
const hasMainVideo = (project: EditorProject) =>
  project.tracks.some((t) => t.type === "video" && t.clips.some((c) => c.assetId && project.mediaAssets.find((a) => a.id === c.assetId)?.type === "video"));
const assetDurationUs = (asset: MediaAsset) => asset.metadata.durationUs || (asset.type === "image" ? DEFAULT_IMAGE_DURATION_US : 0);
const assetClipProps = (asset: MediaAsset, startUs: number, pip = false) => ({
  startUs: Math.max(0, Math.round(startUs)),
  durationUs: assetDurationUs(asset),
  sourceStartUs: 0,
  sourceDurationUs: asset.type === "image" ? undefined : asset.metadata.durationUs,
  assetId: asset.id,
  transform: pip ? { ...PIP_TRANSFORM } : undefined,
});

function releaseUnreachableAssets(): void {
  const reachable = new Set<string>();
  for (const p of history.reachableProjects) for (const a of p.mediaAssets) reachable.add(a.id);
  for (const id of mediaLibrary.registeredAssetIds()) {
    if (!reachable.has(id)) { mediaLibrary.remove(id); previewAudio.forgetAsset(id); }
  }
}

let autosaveTimer: ReturnType<typeof setTimeout> | null = null;
function upsertSummary(summaries: ProjectSummary[], project: EditorProject): ProjectSummary[] {
  const next = summarizeProject(project);
  return [next, ...summaries.filter((s) => s.id !== project.id)].sort((a, b) => b.updatedAt - a.updatedAt);
}
async function flushAutosave(): Promise<void> {
  if (autosaveTimer) { clearTimeout(autosaveTimer); autosaveTimer = null; }
  const { project } = useEditorStore.getState();
  try {
    await projectRepository.save(project);
    useEditorStore.setState((s) => ({
      saveState: "saved",
      lastSavedAt: Date.now(),
      projectSummaries: upsertSummary(s.projectSummaries, project),
    }));
  } catch { /* non-fatal when IndexedDB is unavailable */ }
}
function scheduleAutosave(): void {
  if (autosaveTimer) clearTimeout(autosaveTimer);
  useEditorStore.setState({ saveState: "saving" });
  autosaveTimer = setTimeout(async () => {
    autosaveTimer = null;
    try {
      const { project } = useEditorStore.getState();
      await projectRepository.save(project);
      useEditorStore.setState((s) => ({
        saveState: "saved",
        lastSavedAt: Date.now(),
        projectSummaries: upsertSummary(s.projectSummaries, project),
      }));
    } catch (err) {
      console.warn("[autosave] failed", err);
      useEditorStore.setState({ saveState: "error" });
    }
  }, 900);
}

const undoAction = (get: () => EditorStore): ToastAction => {
  const depth = get().past.length;
  return { label: "Undo", run: () => { if (get().past.length === depth) get().undo(); } };
};

export const useEditorStore = create<EditorStore>((set, get) => {
  const editClip = (clipId: string, label: string, apply: (draft: EditorProject, clip: TimelineClip) => void, coalesceKey?: string) => {
    if (trackOfClip(get().project, clipId)?.locked) return;
    get().execute({ label, coalesceKey, apply(draft) { const f = findClip(draft, clipId); if (f) apply(draft, f.clip); } });
  };
  const toggleTrackFlag = (trackId: string, flag: "muted" | "hidden" | "locked", label: string) =>
    get().execute({ label, apply(draft) { const t = draft.tracks.find((tr) => tr.id === trackId); if (t) t[flag] = !t[flag]; } });
  const addOverlay = (kind: "hook" | "cta" | "text", text: string) => {
    const preset = OVERLAY_PRESETS[kind];
    textAdded(kind);
    const playheadUs = get().playheadUs;
    get().execute({
      label: preset.label,
      apply(draft) {
        const startUs = kind === "hook" ? 0 : kind === "cta" ? Math.max(0, projectDurationUs(draft) - 3_000_000) : Math.max(0, Math.round(playheadUs));
        addClipToTrack(draft, kind, {
          id: uid(`${kind}-`), startUs, durationUs: 3_000_000,
          overlay: { text, position: { x: 0.5, y: preset.y }, style: { ...preset.style }, animation: "pop-in", maxWidth: 0.86 },
        });
      },
    });
  };
  const resetView = (project: EditorProject) => {
    history.reset(project);
    set({
      view: "editor",
      project: history.current,
      past: [],
      future: [],
      playheadUs: 0,
      selectedClipId: null,
      selectedClipIds: [],
      toasts: [],
      projectSummaries: upsertSummary(get().projectSummaries, history.current),
    });
  };

  return {
    view: "home",
    project: history.current, past: [], future: [], projectSummaries: [], loaded: false, browserSupported: true,
    selectedClipId: null, selectedClipIds: [], playheadUs: 0, zoom: 60, layoutMode: "flexible",
    isPlaying: false, workspaceOpen: true, inspectorOpen: true, activeTool: "media", textKind: "headline", isExporting: false,
    toasts: [], saveState: "idle", lastSavedAt: null, generatingCaptions: false, captionMockNotice: false,
    filmstrips: {}, waveforms: {}, dropTargetTrackId: null, timelineDragPreview: null, groupDragDeltaUs: null,
    phantomLane: null, draggingAssetId: null, collapsedTrackIds: [], importQueue: null,
    snapEnabled: true, activeSnapUs: null, clipboard: null, loopPlayback: false, mobileSheetPanel: null,

    async initialize() {
      startEditorSession(get().project);
      registerProjectProvider(() => get().project);
      try {
        const summaries = await projectRepository.listSummaries().catch(() => [] as ProjectSummary[]);
        set({ view: "home", projectSummaries: summaries, loaded: true, browserSupported: detectCapabilities().webCodecs });
        return;
      } catch (err) {
        console.warn("[init] restore failed", err);
      }
      set({ loaded: true, browserSupported: detectCapabilities().webCodecs });
    },

    async loadProject(id) { await get().openProject(id); },

    async refreshProjects() {
      try {
        const summaries = await projectRepository.listSummaries();
        set((s) => ({ projectSummaries: s.view === "editor" ? upsertSummary(summaries, s.project) : summaries }));
      } catch { /* ignore when IDB unavailable */ }
    },

    async returnToProjects() {
      playbackController.pause();
      previewAudio.stop();
      if (get().view === "editor") await flushAutosave();
      const summaries = await projectRepository.listSummaries().catch(() => get().projectSummaries);
      const updatedSummaries = get().view === "editor" ? upsertSummary(summaries, get().project) : summaries;
      history.reset(createEmptyProject());
      releaseUnreachableAssets();
      set({
        view: "home",
        projectSummaries: updatedSummaries,
        selectedClipId: null,
        selectedClipIds: [],
        playheadUs: 0,
        filmstrips: {},
        waveforms: {},
        toasts: [],
        mobileSheetPanel: null,
      });
    },

    async createNewProject(options) {
      playbackController.pause();
      previewAudio.stop();
      if (get().view === "editor") await flushAutosave();
      const existingNames = new Set(get().projectSummaries.map((s) => s.name));
      let defaultName = options?.name?.trim() || "Untitled edit";
      if (!options?.name?.trim() && existingNames.has(defaultName)) {
        let n = 2;
        while (existingNames.has(`Untitled edit ${n}`)) n++;
        defaultName = `Untitled edit ${n}`;
      }
      const nextProject = createEmptyProject(defaultName, options?.aspectRatio ?? "9:16");
      history.reset(nextProject);
      releaseUnreachableAssets();
      set((s) => ({
        view: "editor",
        project: history.current,
        past: [],
        future: [],
        playheadUs: 0,
        zoom: 60,
        selectedClipId: null,
        selectedClipIds: [],
        collapsedTrackIds: [],
        filmstrips: {},
        waveforms: {},
        toasts: [],
        projectSummaries: upsertSummary(s.projectSummaries, nextProject),
        saveState: "saving",
      }));
      try {
        await projectRepository.save(nextProject);
        set({ saveState: "saved", lastSavedAt: Date.now() });
      } catch { /* ignore when IDB unavailable */ }
      return nextProject.id;
    },

    async createProjectFromFiles(files, aspectRatio = "9:16") {
      const list = Array.from(files);
      const cleanName = list[0]?.name.replace(/\.[^/.]+$/, "").replace(/[_-]+/g, " ").trim().slice(0, 48);
      const id = await get().createNewProject({ name: cleanName || undefined, aspectRatio });
      if (list.length > 0) await get().addMainVideo(list);
      return id;
    },

    async openProject(id) {
      if (get().view === "editor" && get().project.id === id) return;
      playbackController.pause();
      previewAudio.stop();
      if (get().view === "editor") await flushAutosave();
      const saved = await projectRepository.load(id).catch(() => null);
      if (!saved) return;
      await hydrateFromSaved(saved, set);
      releaseUnreachableAssets();
      set((s) => ({
        view: "editor",
        projectSummaries: upsertSummary(s.projectSummaries, history.current),
        toasts: [],
      }));
      void projectRepository.setLastProjectId?.(id)?.catch?.(() => {});
    },

    async duplicateProject(id, options) {
      const state = get();
      const shouldOpen = options?.open ?? state.view === "editor";
      const source =
        state.view === "editor" && state.project.id === id
          ? state.project
          : await projectRepository.load(id).catch(() => null);
      if (!source) return null;
      if (shouldOpen) {
        playbackController.pause();
        previewAudio.stop();
        if (state.view === "editor") await flushAutosave();
      }
      const copy: EditorProject = structuredClone(source);
      const now = Date.now();
      copy.id = uid("proj-");
      copy.name = `${source.name.trim() || "Untitled edit"} (Copy)`;
      copy.createdAt = now;
      copy.updatedAt = now;
      if (!shouldOpen) {
        await projectRepository.saveProjectOnly(copy).catch(() => {});
        set((s) => ({ projectSummaries: upsertSummary(s.projectSummaries, copy) }));
        get().showToast(`Duplicated "${source.name}"`);
        return copy.id;
      }
      await projectRepository.save(copy).catch(() => {});
      await hydrateFromSaved(copy, set);
      releaseUnreachableAssets();
      set((s) => ({
        view: "editor",
        projectSummaries: upsertSummary(s.projectSummaries, history.current),
      }));
      get().showToast(`Duplicated "${source.name}"`);
      return copy.id;
    },

    async deleteProject(id) {
      const state = get();
      const isActiveInEditor = state.view === "editor" && state.project.id === id;
      const target = isActiveInEditor ? state.project : await projectRepository.load(id).catch(() => null);
      if (isActiveInEditor) {
        playbackController.pause();
        previewAudio.stop();
        if (autosaveTimer) { clearTimeout(autosaveTimer); autosaveTimer = null; }
      }
      const remainingSummaries = state.projectSummaries.filter((s) => s.id !== id);
      await projectRepository.delete(id).catch(() => {});
      if (target && target.mediaAssets.length > 0) {
        const allSaved = await projectRepository.listAll().catch(() => null);
        if (allSaved) {
          const referenced = new Set<string>();
          for (const p of allSaved) for (const a of p.mediaAssets) referenced.add(a.id);
          for (const a of target.mediaAssets) {
            if (!referenced.has(a.id)) void mediaRepository.deleteMedia(a.id).catch(() => {});
          }
        }
      }
      if (isActiveInEditor) {
        history.reset(createEmptyProject());
        set({
          view: "home",
          project: history.current,
          past: [],
          future: [],
          playheadUs: 0,
          selectedClipId: null,
          selectedClipIds: [],
          filmstrips: {},
          waveforms: {},
          toasts: [],
          projectSummaries: remainingSummaries,
        });
      } else {
        set({ projectSummaries: remainingSummaries });
      }
      releaseUnreachableAssets();
    },

    async renameProjectById(id, name) {
      if (get().view === "editor" && get().project.id === id) { get().renameProject(name); return; }
      const saved = await projectRepository.load(id).catch(() => null);
      if (!saved) {
        set((s) => ({ projectSummaries: s.projectSummaries.map((item) => (item.id === id ? { ...item, name, updatedAt: Date.now() } : item)) }));
        return;
      }
      const updated = { ...saved, name, updatedAt: Date.now() };
      set((s) => ({ projectSummaries: upsertSummary(s.projectSummaries, updated) }));
      await projectRepository.saveProjectOnly(updated).catch(() => {});
    },

    resetToNewProject() {
      resetView(createEmptyProject());
      releaseUnreachableAssets();
      previewAudio.stop();
      scheduleAutosave();
    },

    replaceProject(project) {
      history.reset(project);
      set({
        view: "editor",
        project: history.current,
        past: [],
        future: [],
        playheadUs: 0,
        selectedClipId: null,
        selectedClipIds: [],
        toasts: [],
        projectSummaries: [summarizeProject(history.current)],
      });
    },
    execute(command) {
      const next = history.execute(command);
      set((s) => ({ ...next, projectSummaries: upsertSummary(s.projectSummaries, next.project) }));
      scheduleAutosave();
    },
    undo() {
      const s = history.undo();
      if (s) set((prev) => ({ ...s, projectSummaries: upsertSummary(prev.projectSummaries, s.project) }));
      scheduleAutosave();
    },
    redo() {
      const s = history.redo();
      if (s) set((prev) => ({ ...s, projectSummaries: upsertSummary(prev.projectSummaries, s.project) }));
      scheduleAutosave();
    },
    canUndo: () => history.undoDepth > 0,
    canRedo: () => history.redoDepth > 0,

    toggleWorkspace: () => set((s) => ({ workspaceOpen: !s.workspaceOpen })),
    setWorkspaceOpen: (open) => set({ workspaceOpen: open }),
    toggleInspector: () => set((s) => ({ inspectorOpen: !s.inspectorOpen })),
    setInspectorOpen: (open) => set({ inspectorOpen: open }),
    setTextKind: (textKind) => set({ textKind }),
    setActiveTool: (tool) => set({ activeTool: tool, workspaceOpen: true }),
    setSelectedClip: (clipId) => set({ selectedClipId: clipId, selectedClipIds: clipId ? [clipId] : [] }),
    toggleClipSelection(clipId) {
      const ids = get().selectedClipIds;
      const next = ids.includes(clipId) ? ids.filter((id) => id !== clipId) : [...ids, clipId];
      set({ selectedClipIds: next, selectedClipId: next.at(-1) ?? null });
    },
    selectClips: (clipIds) => set({ selectedClipIds: clipIds, selectedClipId: clipIds.at(-1) ?? null }),
    setZoom: (zoom) => set({ zoom: clampZoom(zoom) }),
    setLayoutMode: (layoutMode) => set({ layoutMode }),
    showToast(message, action) {
      const id = uid("toast-");
      set({ toasts: [...get().toasts, { id, message, action }].slice(-3) });
      setTimeout(() => get().dismissToast(id), action ? 7000 : 3200);
    },
    dismissToast: (id) => set({ toasts: get().toasts.filter((t) => t.id !== id) }),
    openMobileSheet(panel) {
      const tool: WorkspaceTool | null = panel === "hooks" || panel === "cta" ? "text"
        : panel === "inspector" ? selectionWorkspace(get().project, get().selectedClipId) ?? get().activeTool
        : ["media", "text", "music"].includes(panel) ? panel as WorkspaceTool : null;
      if (panel === "hooks" || panel === "cta") set({ textKind: panel === "cta" ? "cta" : "headline" });
      set(tool ? { mobileSheetPanel: "workspace", activeTool: tool, workspaceOpen: true } : { mobileSheetPanel: panel as MobileSheetPanel });
    },
    closeMobileSheet: () => set({ mobileSheetPanel: null }),
    _setPlayhead: (playheadUs) => set({ playheadUs }),
    _setIsPlaying(isPlaying) {
      set({ isPlaying });
      if (isPlaying) void previewAudio.sync(get().project, get().playheadUs);
      else previewAudio.stop();
    },

    async importFiles(fileList) {
      const raw = Array.from(fileList);
      const files = raw.filter((f) => /^(video|audio|image)\//.test(f.type) || /\.(mp4|webm|mov|m4v|mp3|wav|m4a|aac|ogg|jpe?g|png|webp|gif|avif)$/i.test(f.name)).sort((a, b) => a.size - b.size);
      const imported: MediaAsset[] = [];
      if (!files.length) return imported;
      set({ importQueue: { total: files.length, done: 0, names: files.map((f) => f.name) } });
      for (const file of files) {
        const t0 = performance.now();
        assetImportStarted(file);
        try {
          const asset = await mediaLibrary.importFile(file);
          imported.push(asset);
          assetImportCompleted(asset, performance.now() - t0);
          get().execute({ label: `Import ${file.name}`, apply(draft) { draft.mediaAssets.push(asset); } });
          void mediaLibrary.persist(asset);
          if (asset.metadata.hasAudio) void previewAudio.decodeAsset(asset.id);
          void mediaLibrary.enrich(asset).then(({ filmstrip, waveform }) => {
            const patch: Partial<EditorStore> = {
              waveforms: { ...get().waveforms, [asset.id]: waveform },
              ...(filmstrip ? { filmstrips: { ...get().filmstrips, [asset.id]: filmstrip } } : {}),
            };
            if (filmstrip?.[0] && !get().project.thumbnail) {
              history.replace({ ...get().project, thumbnail: filmstrip[0] });
              patch.project = history.current;
              patch.projectSummaries = upsertSummary(get().projectSummaries, history.current);
              scheduleAutosave();
            }
            set(patch);
          }).catch((err) => console.warn("[enrich] failed", asset.name, err));
        } catch (err) {
          assetImportFailed(file, err, performance.now() - t0);
          console.error("[import] failed", file.name, err);
          get().showToast(err instanceof Error ? err.message : `Couldn't import ${file.name}`);
        } finally {
          const q = get().importQueue;
          if (q) set({ importQueue: { ...q, done: q.done + 1, names: q.names.filter((n) => n !== file.name) } });
        }
      }
      set({ importQueue: null });
      const rejected = raw.length - files.length;
      if (rejected > 0) get().showToast(rejected === 1 ? "One file was skipped — unsupported format" : `${rejected} files were skipped — unsupported format`);
      return imported;
    },

    async importFilesToTimeline(files, target) {
      const assets = await get().importFiles(files);
      if (!assets.length) return;
      const startUs = Math.max(0, Math.round(target.startUs));
      if (target.trackId) {
        for (const a of assets) get().dropAssetToTrack(a.id, target.trackId, startUs);
        return;
      }
      get().execute({
        label: assets.length > 1 ? `Add ${assets.length} clips` : "Add clip",
        apply(draft) {
          for (const [kind, group] of [["video", assets.filter((a) => a.type !== "audio")], ["audio", assets.filter((a) => a.type === "audio")]] as const) {
            if (!group.length) continue;
            const track = opAddTrack(draft, kind);
            let cursor = startUs;
            for (const a of group) {
              const props = assetClipProps(a, cursor);
              addClipToTrackById(draft, track.id, props);
              cursor += props.durationUs;
            }
          }
        },
      });
    },

    addAssetToTimeline(assetId) {
      const { project, playheadUs } = get();
      const asset = project.mediaAssets.find((a) => a.id === assetId);
      if (!asset) return;
      const prevDur = projectDurationUs(project);
      let newClipId: string | null = null;
      let placedStartUs = 0;
      get().execute({
        label: "Add clip",
        apply(draft) {
          if (asset.type === "image" && hasMainVideo(draft)) {
            const overlay = opAddTrack(draft, "video");
            newClipId = addClipToTrackById(draft, overlay.id, assetClipProps(asset, playheadUs, true));
            placedStartUs = playheadUs;
            return;
          }
          const trackType = asset.type === "audio" ? "audio" : "video";
          const matching = draft.tracks.filter((t) => t.type === trackType);
          const track = (asset.type === "video" ? matching[0] : matching.at(-1)) ?? opAddTrack(draft, trackType);
          const dur = assetDurationUs(asset);
          placedStartUs = findFreeStartUs(track.clips, playheadUs, dur);
          newClipId = addClipToTrackById(draft, track.id, assetClipProps(asset, placedStartUs));
        },
      });
      if (newClipId) set({ selectedClipId: newClipId, selectedClipIds: [newClipId] });
      clipAdded(asset.type, "panel");
      if (placedStartUs >= prevDur && placedStartUs > playheadUs) playbackController.seekTo(placedStartUs);
    },

    dropAssetToTrack(assetId, trackId, startUs) {
      const { project } = get();
      const asset = project.mediaAssets.find((a) => a.id === assetId);
      const track = project.tracks.find((t) => t.id === trackId);
      if (!asset || !track) return;
      if (track.locked) { get().showToast(LOCKED_MSG); return; }
      if (track.clips.some((c) => startUs > c.startUs && startUs < c.startUs + c.durationUs)) {
        get().dropAssetToNewTrack(assetId, startUs);
        return;
      }
      if (asset.type === "audio" && track.type !== "audio") { get().showToast("Audio goes on an audio lane."); return; }
      if (asset.type !== "audio" && track.type !== "video") { get().showToast("Video and images go on a video layer."); return; }
      const dur = assetDurationUs(asset);
      if (dur <= 0) return;
      const placed = findFreeStartUs(track.clips, startUs, dur);
      const pip = asset.type === "image" && track.clips.some((c) => c.assetId && project.mediaAssets.find((a) => a.id === c.assetId)?.type === "video");
      let newClipId: string | null = null;
      get().execute({ label: "Add clip", apply(draft) { newClipId = addClipToTrackById(draft, trackId, assetClipProps(asset, placed, pip)); } });
      if (newClipId) set({ selectedClipId: newClipId, selectedClipIds: [newClipId] });
      clipAdded(asset.type, "lane-drop");
    },

    dropAssetToNewTrack(assetId, startUs, source = "canvas-drop-new-lane") {
      const { project } = get();
      const asset = project.mediaAssets.find((a) => a.id === assetId);
      if (!asset || assetDurationUs(asset) <= 0) return;
      const trackType = asset.type === "audio" ? "audio" : "video";
      const hasContent = project.tracks.some((t) => t.type === trackType && t.clips.length > 0);
      if (!hasContent && project.tracks.some((t) => t.type === trackType && t.locked)) { get().showToast(LOCKED_MSG); return; }
      const pip = asset.type === "image" && hasMainVideo(project);
      let newClipId: string | null = null;
      get().execute({
        label: "Add clip on new lane",
        apply(draft) {
          const target = hasContent ? opAddTrack(draft, trackType) : (draft.tracks.find((t) => t.type === trackType) ?? opAddTrack(draft, trackType));
          newClipId = addClipToTrackById(draft, target.id, assetClipProps(asset, startUs, pip));
        },
      });
      if (newClipId) set({ selectedClipId: newClipId, selectedClipIds: [newClipId] });
      clipAdded(asset.type, source);
    },

    async addMainVideo(files) {
      const assets = (await get().importFiles(files)).filter((a) => a.type === "video");
      if (!assets.length) return;
      if (get().project.tracks.find((t) => t.type === "video")?.locked) { get().showToast(LOCKED_MSG); return; }
      let firstId: string | null = null;
      let firstStartUs = 0;
      get().execute({
        label: assets.length > 1 ? `Add ${assets.length} videos` : "Add main video",
        apply(draft) {
          const lane = draft.tracks.find((t) => t.type === "video") ?? opAddTrack(draft, "video");
          let cursor = lane.clips.reduce((end, c) => Math.max(end, c.startUs + c.durationUs), 0);
          for (const a of assets) {
            const id = addClipToTrackById(draft, lane.id, assetClipProps(a, cursor));
            if (!firstId) { firstId = id; firstStartUs = cursor; }
            cursor += a.metadata.durationUs;
          }
        },
      });
      if (firstId) { set({ selectedClipId: firstId, selectedClipIds: [firstId] }); playbackController.seekTo(firstStartUs); }
      for (const a of assets) clipAdded(a.type, "main-video");
    },

    addOverlayAtPlayhead(assetId) {
      const asset = get().project.mediaAssets.find((a) => a.id === assetId);
      if (asset && asset.type !== "audio") get().dropAssetToNewTrack(assetId, get().playheadUs, "overlay-here");
    },

    removeAsset(assetId) {
      const asset = get().project.mediaAssets.find((a) => a.id === assetId);
      const usedBy = get().project.tracks.reduce((n, t) => n + t.clips.filter((c) => c.assetId === assetId).length, 0);
      get().execute({
        label: "Remove asset",
        apply(draft) {
          draft.mediaAssets = draft.mediaAssets.filter((a) => a.id !== assetId);
          for (const t of draft.tracks) t.clips = t.clips.filter((c) => c.assetId !== assetId);
        },
      });
      get().showToast(usedBy > 0 ? `Removed ${asset?.name ?? "asset"} — ${usedBy} ${usedBy === 1 ? "clip" : "clips"} deleted` : `Removed ${asset?.name ?? "asset"}`, undoAction(get));
      releaseUnreachableAssets();
    },

    splitSelectedAtPlayhead() {
      const { selectedClipId, playheadUs, project } = get();
      if (!selectedClipId) return;
      if (trackOfClip(project, selectedClipId)?.locked) { get().showToast(LOCKED_MSG); return; }
      if (!canSplitAt(project, selectedClipId, playheadUs)) { get().showToast("Move the playhead inside the selected clip to split it."); return; }
      get().execute({ label: "Split clip", apply(draft) { splitClipAt(draft, selectedClipId, playheadUs); } });
      clipSplit();
    },

    deleteClipById(clipId) {
      if (trackOfClip(get().project, clipId)?.locked) { get().showToast(LOCKED_MSG); return; }
      get().execute({ label: "Delete clip", apply(draft) { opDeleteClip(draft, clipId); } });
      clipDeleted(1);
      get().showToast("Clip deleted", undoAction(get));
      set((s) => ({ selectedClipId: s.selectedClipId === clipId ? null : s.selectedClipId, selectedClipIds: s.selectedClipIds.filter((id) => id !== clipId) }));
    },

    deleteSelectedClips() {
      const { selectedClipIds: ids, project } = get();
      if (!ids.length) return;
      const deletable = ids.filter((id) => !trackOfClip(project, id)?.locked);
      if (!deletable.length) { get().showToast(LOCKED_MSG); return; }
      const idSet = new Set(deletable);
      get().execute({
        label: deletable.length > 1 ? `Delete ${deletable.length} clips` : "Delete clip",
        apply(draft) { for (const t of draft.tracks) t.clips = t.clips.filter((c) => !idSet.has(c.id)); },
      });
      const skipped = ids.filter((id) => !idSet.has(id));
      clipDeleted(deletable.length, skipped.length);
      get().showToast(deletable.length > 1 ? `${deletable.length} clips deleted` : "Clip deleted", undoAction(get));
      set(skipped.length ? { selectedClipIds: skipped, selectedClipId: skipped[0] } : { selectedClipIds: [], selectedClipId: null });
    },

    moveClips(clipIds, deltaUs) {
      const { project } = get();
      const movable = clipIds.filter((id) => !trackOfClip(project, id)?.locked);
      if (!movable.length) return;
      const delta = resolveGroupMoveUs(project, movable, deltaUs);
      if (delta === 0) return;
      const ids = new Set(movable);
      get().execute({
        label: movable.length > 1 ? `Move ${movable.length} clips` : "Move clip",
        apply(draft) { for (const t of draft.tracks) for (const c of t.clips) if (ids.has(c.id)) c.startUs += delta; },
      });
    },

    moveClip: (clipId, newStartUs) => editClip(clipId, "Move clip", (d) => { opMoveClip(d, clipId, newStartUs); }),
    trimClip: (clipId, opts) => editClip(clipId, "Trim clip", (d) => { opTrimClip(d, clipId, opts); }),
    mergeSelectedCaptions(a, b) {
      if (!canMergeCaptions(get().project, a, b)) return;
      captionsMerged();
      get().execute({ label: "Merge captions", apply(d) { opMergeCaptions(d, a, b); } });
    },
    updateCaptionText: (clipId, text) => editClip(clipId, "Edit caption", (_d, c) => {
      if (!c.caption) return;
      c.caption.text = text;
      c.caption.words = reconcileCaptionWords(c.caption.words, text);
    }, `caption-text:${clipId}`),
    updateOverlay: (clipId, patch) => editClip(clipId, "Edit overlay", (_d, c) => { if (c.overlay) Object.assign(c.overlay, patch); }, `overlay:${clipId}`),
    updateOverlayStyle: (clipId, patch) => editClip(clipId, "Style overlay", (_d, c) => { if (c.overlay) Object.assign(c.overlay.style, patch); }, `overlay-style:${clipId}`),
    setClipGain: (clipId, gain) => editClip(clipId, "Adjust clip volume", (_d, c) => { c.gain = Math.max(0, Math.min(2, gain)); }, `gain:${clipId}`),
    updateClipTransform: (clipId, patch) => editClip(clipId, "Transform clip", (_d, c) => { c.transform = { ...DEFAULT_TRANSFORM, ...c.transform, ...patch }; }, `transform:${clipId}`),

    updateClipTransformsBatch(entries) {
      const editable = entries.filter(({ clipId }) => !trackOfClip(get().project, clipId)?.locked);
      if (!editable.length) return;
      get().execute({
        label: editable.length > 1 ? `Transform ${editable.length} clips` : "Transform clip",
        coalesceKey: "transform-group",
        apply(draft) {
          for (const { clipId, patch } of editable) {
            const f = findClip(draft, clipId);
            if (f) f.clip.transform = { ...DEFAULT_TRANSFORM, ...f.clip.transform, ...patch };
          }
        },
      });
    },

    setClipFilterPreset(clipId, presetId, intensity) {
      if (trackOfClip(get().project, clipId)?.locked) return;
      filterApplied(presetId === "none" ? null : presetId);
      editClip(clipId, presetId === "none" ? "Remove filter" : "Apply filter", (_d, c) => {
        if (presetId === "none") { delete c.filterId; delete c.filterIntensity; }
        else { c.filterId = presetId; if (intensity !== undefined) c.filterIntensity = Math.min(1, Math.max(0, intensity)); }
      }, `filter:${clipId}`);
    },
    setClipFilterIntensity: (clipId, intensity) => editClip(clipId, "Adjust filter strength", (_d, c) => { c.filterIntensity = Math.min(1, Math.max(0, intensity)); }, `filter-intensity:${clipId}`),

    upsertTransition(trackId, afterClipId, patch) {
      const existing = get().project.tracks.find((tr) => tr.id === trackId)?.transitions?.find((tr) => tr.afterClipId === afterClipId);
      transitionSet(patch.type ?? existing?.type, !existing);
      get().execute({
        label: "Set transition", coalesceKey: `transition:${trackId}:${afterClipId}`,
        apply(draft) {
          const t = draft.tracks.find((tr) => tr.id === trackId);
          if (!t) return;
          t.transitions ??= [];
          const cur = t.transitions.find((tr) => tr.afterClipId === afterClipId);
          if (cur) Object.assign(cur, patch);
          else t.transitions.push({ id: uid("trans-"), afterClipId, type: "crossfade", durationUs: 500_000, ...patch });
        },
      });
    },
    removeTransition: (trackId, transitionId) => get().execute({
      label: "Remove transition",
      apply(draft) { const t = draft.tracks.find((tr) => tr.id === trackId); if (t?.transitions) t.transitions = t.transitions.filter((tr) => tr.id !== transitionId); },
    }),

    addTimelineTrack: (type) => get().execute({ label: "Add track", apply(d) { opAddTrack(d, type); } }),
    removeTimelineTrack(trackId) {
      if (get().project.tracks.length <= 1) { get().showToast("The timeline needs at least one track."); return; }
      get().execute({ label: "Remove track", apply(d) { opRemoveTrack(d, trackId); } });
      get().showToast("Layer removed", undoAction(get));
      if (get().dropTargetTrackId === trackId) set({ dropTargetTrackId: null });
    },
    moveTrackLayer: (trackId, dir) => get().execute({ label: dir > 0 ? "Raise layer" : "Lower layer", apply(d) { opMoveTrackWithinGroup(d, trackId, dir); } }),
    renameTrack(trackId, name) {
      const trimmed = name.trim();
      const track = get().project.tracks.find((t) => t.id === trackId);
      if (!trimmed || !track || track.name === trimmed) return;
      get().execute({ label: "Rename track", apply(d) { opRenameTrack(d, trackId, name); } });
    },
    toggleTrackMuted: (id) => toggleTrackFlag(id, "muted", "Toggle track mute"),
    toggleTrackHidden: (id) => toggleTrackFlag(id, "hidden", "Toggle track visibility"),
    toggleTrackLocked: (id) => toggleTrackFlag(id, "locked", "Toggle track lock"),

    moveClipToTrack(clipId, targetTrackId, newStartUs) {
      const { project } = get();
      const src = trackOfClip(project, clipId);
      const dst = project.tracks.find((t) => t.id === targetTrackId);
      if (!src || !dst) return;
      if (src.locked || dst.locked) { get().showToast("Unlock the track to move clips in or out of it."); return; }
      get().execute({ label: "Move clip to track", apply(d) { opMoveClipToTrack(d, clipId, targetTrackId, newStartUs); } });
    },
    setDropTargetTrack: (id) => { if (get().dropTargetTrackId !== id) set({ dropTargetTrackId: id }); },
    setGroupDragDelta: (groupDragDeltaUs) => set({ groupDragDeltaUs }),
    setPhantomLane: (phantomLane) => set({ phantomLane }),
    setDraggingAsset: (draggingAssetId) => set({ draggingAssetId }),
    toggleTrackCollapsed: (id) => set((s) => ({ collapsedTrackIds: s.collapsedTrackIds.includes(id) ? s.collapsedTrackIds.filter((x) => x !== id) : [...s.collapsedTrackIds, id] })),
    moveClipToNewTrack(clipId, startUs) {
      const src = findClip(get().project, clipId);
      if (!src) return;
      if (src.track.locked) { get().showToast(LOCKED_MSG); return; }
      if (src.track.type !== "video" && src.track.type !== "audio") return;
      const trackType = src.track.type;
      get().execute({
        label: "Move clip to new layer",
        apply(d) { if (findClip(d, clipId)) opMoveClipToTrack(d, clipId, opAddTrack(d, trackType).id, Math.max(0, Math.round(startUs))); },
      });
    },
    setTimelineDragPreview(preview) {
      const c = get().timelineDragPreview;
      if (c?.clipId === preview?.clipId && c?.sourceTrackId === preview?.sourceTrackId && c?.targetTrackId === preview?.targetTrackId && c?.startUs === preview?.startUs && c?.durationUs === preview?.durationUs && c?.label === preview?.label) return;
      set({ timelineDragPreview: preview });
    },
    toggleSnapping() { const next = !get().snapEnabled; set({ snapEnabled: next, activeSnapUs: null }); get().showToast(next ? "Snapping on" : "Snapping off"); },
    setActiveSnap: (us) => { if (get().activeSnapUs !== us) set({ activeSnapUs: us }); },
    toggleLoop() { const next = !get().loopPlayback; set({ loopPlayback: next }); playbackController.setLoop(next); },

    copySelectedClips() {
      const { project, selectedClipIds } = get();
      const clipboard = selectedClipIds.length ? copyClips(project, selectedClipIds) : null;
      if (!clipboard) return;
      set({ clipboard });
      get().showToast(clipboard.clips.length > 1 ? `Copied ${clipboard.clips.length} clips` : "Copied clip");
    },
    cutSelectedClips() {
      const { project, selectedClipIds } = get();
      const clipboard = selectedClipIds.length ? copyClips(project, selectedClipIds) : null;
      if (!clipboard) return;
      set({ clipboard });
      const idSet = new Set(selectedClipIds);
      get().execute({
        label: selectedClipIds.length > 1 ? `Cut ${selectedClipIds.length} clips` : "Cut clip",
        apply(d) { for (const t of d.tracks) t.clips = t.clips.filter((c) => !idSet.has(c.id)); },
      });
      set({ selectedClipIds: [], selectedClipId: null });
    },
    pasteClips() {
      const { clipboard, playheadUs, project } = get();
      if (!clipboard) return;
      const locked = new Set(project.tracks.filter((t) => t.locked).map((t) => t.id));
      const editable = clipboard.clips.filter((c) => !locked.has(c.sourceTrackId));
      if (!editable.length) { get().showToast("Unlock the track to paste into it."); return; }
      const effective = editable.length === clipboard.clips.length ? clipboard : { ...clipboard, clips: editable };
      let pasted: string[] = [];
      get().execute({ label: effective.clips.length > 1 ? `Paste ${effective.clips.length} clips` : "Paste clip", apply(d) { pasted = opPasteClips(d, effective, playheadUs); } });
      if (pasted.length) set({ selectedClipIds: pasted, selectedClipId: pasted[0] });
    },
    duplicateSelectedClips() {
      const { project, selectedClipIds } = get();
      if (!selectedClipIds.length) return;
      const duplicable = selectedClipIds.filter((id) => !trackOfClip(project, id)?.locked);
      if (!duplicable.length) { get().showToast(LOCKED_MSG); return; }
      const snap = copyClips(project, duplicable);
      if (!snap) return;
      const anchorUs = Math.max(...snap.clips.map((c) => c.offsetUs + c.clip.durationUs));
      const earliest = Math.min(...project.tracks.flatMap((t) => t.clips.filter((c) => duplicable.includes(c.id)).map((c) => c.startUs)));
      let pasted: string[] = [];
      get().execute({ label: duplicable.length > 1 ? `Duplicate ${duplicable.length} clips` : "Duplicate clip", apply(d) { pasted = opPasteClips(d, snap, earliest + anchorUs); } });
      if (pasted.length) set({ selectedClipIds: pasted, selectedClipId: pasted[0] });
    },
    trimSelectionToSide(keep) {
      const { selectedClipIds, playheadUs, project } = get();
      if (!selectedClipIds.length) return;
      const lockedSel = selectedClipIds.some((id) => trackOfClip(project, id)?.locked);
      const actionable = selectedClipIds.filter((id) => {
        const f = findClip(project, id);
        if (!f || f.track.locked) return false;
        const off = playheadUs - f.clip.startUs;
        return off > 0 && off < f.clip.durationUs;
      });
      if (!actionable.length) { get().showToast(lockedSel ? LOCKED_MSG : "Move the playhead inside the selected clip first."); return; }
      get().execute({ label: keep === "left" ? "Trim to left of playhead" : "Trim to right of playhead", apply(d) { for (const id of actionable) opTrimClipToSide(d, id, playheadUs, keep); } });
    },

    async generateCaptions(language = "auto") {
      const { project } = get();
      const videoTrack = project.tracks.find((t) => t.type === "video");
      const totalUs = Math.max(projectDurationUs(project), 1);
      if (!videoTrack?.clips.length) { get().showToast("Add a video to the timeline first."); return; }
      set({ generatingCaptions: true });
      try {
        const first = videoTrack.clips[0];
        let blob: Blob | undefined, fileName: string | undefined;
        if (first?.assetId && mediaLibrary.hasFile(first.assetId)) {
          const wav = await mediaLibrary.extractWavBlob(first.assetId, first.sourceStartUs ?? 0, first.durationUs).catch(() => null);
          if (wav) { blob = wav.blob; fileName = wav.fileName; }
        }
        const transcript = await transcriptionProvider.transcribe({ blob, fileName, durationUs: Math.min(totalUs, blob ? first.durationUs : totalUs), language });
        set({ captionMockNotice: !blob });
        get().execute({
          label: "Generate captions",
          apply(draft) {
            const ct = draft.tracks.find((t) => t.type === "caption");
            if (!ct) return;
            ct.clips = [];
            for (const seg of transcript.segments) {
              if (!seg.text.trim()) continue;
              addClipToTrack(draft, "caption", {
                id: seg.id.startsWith("seg-") ? seg.id : uid("clip-"),
                startUs: seg.startUs,
                durationUs: Math.max(200_000, seg.endUs - seg.startUs),
                caption: { text: seg.text, words: (seg.words ?? []).map((w) => ({ text: w.text, startUs: Math.max(0, w.startUs - seg.startUs), endUs: Math.max(0, w.endUs - seg.startUs) })) },
              });
            }
          },
        });
        set({ selectedClipId: null, selectedClipIds: [], activeTool: "text", workspaceOpen: true });
      } catch (err) {
        console.error("[captions] generation failed", err);
        get().showToast("Caption generation failed. Please try again.");
      } finally {
        set({ generatingCaptions: false });
      }
    },
    setCaptionStyle: (styleId) => get().execute({ label: "Change caption style", apply(d) { if (d.captionStyles.some((s) => s.id === styleId)) d.captionStyleId = styleId; } }),
    updateCaptionStyle: (patch) => get().execute({ label: "Customize caption style", apply(d) { const s = d.captionStyles.find((x) => x.id === d.captionStyleId); if (s) Object.assign(s, patch); } }),

    addHook: (text) => addOverlay("hook", text),
    addCta: (text) => addOverlay("cta", text),
    addText: (text) => addOverlay("text", text),
    async generateHooks(input) {
      try { return await contentProvider.generateHooks({ transcript: transcriptOf(get().project), count: 5, ...input }); }
      catch (err) { console.error("[hooks] failed", err); get().showToast("Hook generation failed."); return []; }
    },
    async generateCTAs(goal, customGoal) {
      try { return await contentProvider.generateCTAs({ goal: goal as never, customGoal, transcript: transcriptOf(get().project), count: 4 }); }
      catch (err) { console.error("[cta] failed", err); get().showToast("CTA generation failed."); return []; }
    },
    setAspectRatio: (aspect) => get().execute({
      label: "Change aspect ratio",
      apply(d) {
        d.aspectRatio = aspect;
        const next = makeCanvas(aspect, d.canvas.fps);
        d.canvas = { ...next, backgroundColor: d.canvas.backgroundColor || next.backgroundColor };
      },
    }),
    setCanvasBackground: (color) => get().execute({
      label: "Change canvas background",
      coalesceKey: "canvas-bg",
      apply(d) { d.canvas = { ...d.canvas, backgroundColor: color }; },
    }),
    renameProject(name) {
      history.replace({ ...get().project, name, updatedAt: Date.now() });
      set((s) => ({ project: history.current, projectSummaries: upsertSummary(s.projectSummaries, history.current) }));
      scheduleAutosave();
    },
  };
});

async function hydrateFromSaved(saved: EditorProject, set: (partial: Partial<EditorStore>) => void): Promise<void> {
  const { assets, filmstrips, waveforms } = await mediaLibrary.restoreAssets(saved.mediaAssets);
  const firstThumb = saved.thumbnail ?? Object.values(filmstrips).find((s) => s.length > 0)?.[0];
  const restored = { ...saved, mediaAssets: assets, ...(firstThumb ? { thumbnail: firstThumb } : {}) };
  for (const t of restored.tracks) {
    if (t.type !== "caption") continue;
    for (const c of t.clips) {
      if (c.caption?.words.length && c.caption.words[0].startUs >= c.startUs && c.startUs > 0) {
        c.caption.words = c.caption.words.map((w) => ({ ...w, startUs: Math.max(0, w.startUs - c.startUs), endUs: Math.max(0, w.endUs - c.startUs) }));
      }
    }
  }
  history.reset(restored);
  set({ project: history.current, past: [], future: [], filmstrips, waveforms, playheadUs: 0, selectedClipId: null, selectedClipIds: [] });
  for (const a of assets) if (a.metadata.hasAudio) void previewAudio.decodeAsset(a.id);
}

function transcriptOf(project: EditorProject): string | undefined {
  const texts = (project.tracks.find((t) => t.type === "caption")?.clips ?? []).map((c) => c.caption?.text ?? "").filter(Boolean);
  return texts.length ? texts.join(" ") : undefined;
}
