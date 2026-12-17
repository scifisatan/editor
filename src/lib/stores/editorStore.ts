import { selectionWorkspace, type TextKind, type WorkspaceTool } from "./workspace";
/**
 * Editor store (Zustand) — a THIN façade.
 *
 * Responsibility split (addressing the "god façade" concern):
 *  - CommandHistory        (services/commandHistory.ts) — project + undo/redo
 *  - MediaLibraryService   (services/mediaLibrary.ts)    — files, import,
 *                            enrichment, persistence of media, WAV extract
 *  - PreviewAudioController(services/previewAudio.ts)  — timeline audio
 *                            playback in sync with the playhead
 *  - This store            — transient UI state + delegation only
 *
 * The public API is unchanged; components never touch services directly.
 */
import { create } from "zustand";
import type {
  AspectRatioId,
  CaptionStyle,
  ClipTransform,
  EditorProject,
  MediaAsset,
  TextOverlayData,
  TextStyle,
  TimelineClip,
  TimelineTransition,
} from "../editor/model/types";
import { DEFAULT_TRANSFORM } from "../editor/model/types";
import { createEmptyProject, makeCanvas, uid, DEFAULT_IMAGE_DURATION_US } from "../editor/model/defaults";
import type { EditorCommand } from "../editor/commands";
import { PlaybackController } from "../editor/playback/PlaybackController";
import { CommandHistory } from "../editor/services/commandHistory";
import { mediaLibrary } from "../editor/services/mediaLibrary";
import { previewAudio } from "../editor/services/previewAudio";
import {
  addClipToTrack,
  addClipToTrackById,
  addTrack as opAddTrack,
  canMergeCaptions,
  canSplitAt,
  deleteClip as opDeleteClip,
  findFreeStartUs,
  mergeCaptionClips as opMergeCaptions,
  moveClip as opMoveClip,
  moveClipToTrack as opMoveClipToTrack,
  resolveGroupMoveUs,
  moveTrackWithinGroup as opMoveTrackWithinGroup,
  reconcileCaptionWords,
  removeTrack as opRemoveTrack,
  renameTrack as opRenameTrack,
  splitClipAt,
  trimClip as opTrimClip,
  trimClipToSide as opTrimClipToSide,
} from "../editor/timeline/TimelineOperations";
import {
  copyClips,
  pasteClips as opPasteClips,
  type TimelineClipboard,
} from "../editor/timeline/TimelineClipboard";
import {
  findClip,
  projectDurationUs,
  summarizeProject,
  type ProjectSummary,
} from "../editor/timeline/TimelineEngine";
export type { ProjectSummary };
import { clampZoom } from "../editor/timeline/TimelineViewport";
import { transcriptionProvider } from "../editor/ai/transcription";
import { contentProvider } from "../editor/ai/content";
import {
  mediaRepository,
  projectRepository,
} from "../editor/persistence/ProjectRepository";
import { detectCapabilities } from "../media/capability";
import {
  assetImportCompleted,
  assetImportFailed,
  assetImportStarted,
  captionsMerged,
  clipAdded,
  clipDeleted,
  clipSplit,
  filterApplied,
  registerProjectProvider,
  startEditorSession,
  textAdded,
  transitionSet,
} from "../telemetry";
import type { ClipAddSource } from "../telemetry";


/** Which panel the mobile bottom sheet is showing (null = closed). */
export type MobileSheetPanel =
  | "workspace"
  | "filters"
  | "volume"
  | "timing"
  | "aspect"
  | null;

export type MobileSheetRequest = NonNullable<MobileSheetPanel> | WorkspaceTool | "inspector" | "hooks" | "cta";

/** How vertical space is split between preview and timeline. */
export type LayoutMode = "flexible" | "preview" | "timeline";

/** A thing the user can do about a toast — in practice, undo what caused it. */
export interface ToastAction {
  label: string;
  run(): void;
}

export interface Toast {
  id: string;
  message: string;
  action?: ToastAction;
}

/** How the project's persistence is doing, for the header's save readout. */
export type SaveState = "idle" | "saving" | "saved" | "error";

/**
 * A lane that does not exist yet, shown while a drag is heading somewhere that
 * would create one. It is drawn, it is never in the project, and it becomes
 * real only if the drop is finalised.
 */
export interface PhantomLane {
  trackType: "video" | "audio";
  startUs: number;
  durationUs: number;
  label: string;
}

/** A non-persistent visual stand-in for a clip being dragged across tracks. */
export interface TimelineDragPreview {
  clipId: string;
  sourceTrackId: string;
  targetTrackId: string;
  startUs: number;
  durationUs: number;
  label: string;
}

/**
 * Locked lanes reject clip mutations from ANY path — the row's drag handlers
 * are only one route in. Every clip-mutating action consults the clip's
 * track so a lock is actually a lock: gizmo transforms, inspector edits and
 * clipboard flows all reach the same clips. Returns the clip's track, or
 * null when the clip doesn't exist.
 */
function trackOfClip(project: EditorProject, clipId: string) {
  return findClip(project, clipId)?.track ?? null;
}

/** Top-level screen: dedicated Projects Home gallery vs focused edit session. */
export type AppView = "home" | "editor";

export interface EditorUIState {
  /** Dedicated home gallery vs single-project edit session. */
  view: AppView;
  /** Primary selection — drives the inspector panels. */
  selectedClipId: string | null;
  /** Full selection (multi-select). Always contains selectedClipId when non-empty. */
  selectedClipIds: string[];
  playheadUs: number;
  zoom: number; // pixels per second on the timeline
  isPlaying: boolean;
  /** One working panel; task choice is independent of clip selection. */
  workspaceOpen: boolean;
  /** Desktop right-hand contextual inspector visibility. */
  inspectorOpen: boolean;
  /** Legacy hub toggle (no-op / returns to home view). */
  projectsHubOpen: boolean;
  activeTool: WorkspaceTool;
  textKind: TextKind;
  isExporting: boolean;
  /** Newest last. A queue, not a slot: importing five files where three fail
   *  used to show one message and drop the rest. */
  toasts: Toast[];
  saveState: SaveState;
  lastSavedAt: number | null;
  /** Preview/timeline space split. */
  layoutMode: LayoutMode;
  /** Transient cross-lane drag feedback — never persisted. */
  dropTargetTrackId: string | null;
  /** Ghost clip rendered on a compatible destination lane during a drag. */
  timelineDragPreview: TimelineDragPreview | null;
  /** Offset every SELECTED clip is currently being dragged by, while a
   *  multi-clip drag is in flight. Transient — null at rest. */
  groupDragDeltaUs: number | null;
  /** Lane-to-be, rendered while a drag would land on a new layer. Transient. */
  phantomLane: PhantomLane | null;
  /** In-flight import, so the library can show what is coming and how far
   *  along it is. Null when nothing is importing. */
  importQueue: { total: number; done: number; names: string[] } | null;
  /** Lanes collapsed to a reference strip. UI-only: which lanes you want thin
   *  on a small screen is a view preference, not a property of the edit. */
  collapsedTrackIds: string[];
  /** Asset currently being dragged out of the Media panel. HTML5 drag data is
   *  not readable during `dragover` in every engine, so the id is parked here
   *  on `dragstart` — that is what lets the drop preview be truthful. */
  draggingAssetId: string | null;
  /** Whether clip drags latch onto neighbouring edges and the playhead. */
  snapEnabled: boolean;
  /** Timeline position of the snap currently holding a drag, for the
   *  indicator line. Transient — set during a drag, cleared on drop. */
  activeSnapUs: number | null;
  /** Loop playback: wrap to 0 at the end of the timeline instead of stopping. */
  loopPlayback: boolean;
  /** Which panel the mobile bottom sheet is showing (null = closed). */
  mobileSheetPanel: MobileSheetPanel;
}

export interface EditorStore extends EditorUIState {
  project: EditorProject;
  past: EditorProject[];
  future: EditorProject[];
  /** All known saved projects (sorted newest first), kept in sync with edits. */
  projectSummaries: ProjectSummary[];
  /** Ordered list of project IDs currently open as workspace tabs. */
  openProjectIds: string[];
  loaded: boolean;
  browserSupported: boolean;
  generatingCaptions: boolean;
  captionMockNotice: boolean;

  // --- lifecycle ---
  initialize(): Promise<void>;
  loadProject(id: string): Promise<void>;
  resetToNewProject(): void;
  /** Replaces the project wholesale (import/restore) — resets history. */
  replaceProject(project: EditorProject): void;

  // --- multi-project workspace ---
  refreshProjects(): Promise<void>;
  returnToProjects(): Promise<void>;
  createNewProject(options?: { name?: string; aspectRatio?: AspectRatioId }): Promise<string>;
  createProjectFromFiles(
    files: FileList | File[],
    aspectRatio?: AspectRatioId,
  ): Promise<string>;
  openProject(id: string): Promise<void>;
  closeProjectTab(id: string): Promise<void>;
  duplicateProject(id: string, options?: { open?: boolean }): Promise<string | null>;
  deleteProject(id: string): Promise<void>;
  renameProjectById(id: string, name: string): Promise<void>;

  // --- history ---
  execute(command: EditorCommand): void;
  undo(): void;
  redo(): void;
  canUndo(): boolean;
  canRedo(): boolean;

  // --- ui state ---
  toggleWorkspace(): void;
  /** Explicit working-panel visibility. */
  setWorkspaceOpen(open: boolean): void;
  toggleInspector(): void;
  setInspectorOpen(open: boolean): void;
  setProjectsHubOpen(open: boolean): void;
  setActiveTool(tool: WorkspaceTool): void;
  setTextKind(kind: TextKind): void;
  setSelectedClip(clipId: string | null): void;
  /** Add/remove a clip from the selection (shift/cmd-click). */
  toggleClipSelection(clipId: string): void;
  /** Replace the selection with a set of clips. */
  selectClips(clipIds: string[]): void;
  /** Delete every clip in the current selection as one undoable command. */
  deleteSelectedClips(): void;
  /** Offset every selected clip by one delta, as ONE undoable command. The
   *  delta is clamped so the whole selection keeps its shape. */
  moveClips(clipIds: string[], deltaUs: number): void;
  /** Transient multi-drag offset the track rows render against. */
  setGroupDragDelta(deltaUs: number | null): void;
  setZoom(zoom: number): void;
  setLayoutMode(mode: LayoutMode): void;
  /** `action` is rendered as a button in the toast — the only place a
   *  destructive action can offer its own undo. */
  showToast(message: string, action?: ToastAction): void;
  dismissToast(id: string): void;
  /** Open the mobile bottom sheet to a specific panel. */
  openMobileSheet(panel: MobileSheetRequest): void;
  /** Close the mobile bottom sheet. */
  closeMobileSheet(): void;

  // --- playback (driven by PlaybackController) ---
  _setPlayhead(us: number): void;
  _setIsPlaying(playing: boolean): void;

  // --- media ---
  importFiles(files: FileList | File[]): Promise<MediaAsset[]>;
  /** Adds an asset to the timeline: at the playhead when it fits without
   *  overlapping, otherwise the next free gap / end of the lane. */
  addAssetToTimeline(assetId: string): void;
  /** Imports dropped FILES and places them, which is what dropping a file on
   *  the timeline plainly means. */
  importFilesToTimeline(
    files: FileList | File[],
    target: { trackId?: string; startUs: number },
  ): Promise<void>;
  /** Drops an asset onto a specific track row at a timeline position
   *  (drag-and-drop from the Media panel). Landing directly ON an existing
   *  clip routes to a NEW lane (overlay/B-roll intent) instead of nudging. */
  dropAssetToTrack(assetId: string, trackId: string, startUs: number): void;
  /** Drops an asset onto empty timeline space — creates a new content-typed
   *  lane (B-roll / Overlay / Music…) and places the clip there. */
  dropAssetToNewTrack(assetId: string, startUs: number, source?: ClipAddSource): void;
  /** First-use entry: imports video files and places them end to end on the
   *  MAIN video lane after its existing content, as ONE undoable command.
   *  Distinct from `importFiles`, which only fills the library. */
  addMainVideo(files: FileList | File[]): Promise<void>;
  /** "Add overlay here": a video or image on its own NEW visual layer at the
   *  playhead — never appended to the main video. With no visual content yet
   *  it bootstraps the base lane instead (there is nothing to overlay). */
  addOverlayAtPlayhead(assetId: string): void;
  removeAsset(assetId: string): void;
  filmstrips: Record<string, string[]>;
  waveforms: Record<string, Float32Array>;

  // --- timeline ops ---
  splitSelectedAtPlayhead(): void;
  deleteClipById(clipId: string): void;
  moveClip(clipId: string, newStartUs: number): void;
  trimClip(clipId: string, opts: { newStartUs?: number; newDurationUs?: number }): void;
  mergeSelectedCaptions(clipAId: string, clipBId: string): void;
  updateCaptionText(clipId: string, text: string): void;
  updateOverlay(clipId: string, patch: Partial<TextOverlayData>): void;
  updateOverlayStyle(clipId: string, patch: Partial<TextStyle>): void;
  /** Linear playback gain for an audio clip (1 = unity, 0 = silent). */
  setClipGain(clipId: string, gain: number): void;
  /** Spatial transform (position/scale/rotation) for visual asset clips. */
  updateClipTransform(clipId: string, patch: Partial<ClipTransform>): void;
  /**
   * Group transform: applies each patch to its clip as ONE undoable command
   * (preview multi-select drag). Entries for missing clips are skipped.
   */
  updateClipTransformsBatch(
    entries: Array<{ clipId: string; patch: Partial<ClipTransform> }>,
  ): void;
  /** Camera-style filter preset for a media clip (registry in
   *  render/filterPresets.ts); intensity 0..1 scales the look. */
  setClipFilterPreset(clipId: string, presetId: string, intensity?: number): void;
  /** Adjust the strength of the clip's current filter preset. */
  setClipFilterIntensity(clipId: string, intensity: number): void;
  /** Create or update the transition sitting after `afterClipId` on a track. */
  upsertTransition(
    trackId: string,
    afterClipId: string,
    patch: Partial<Pick<TimelineTransition, "type" | "durationUs">>,
  ): void;
  /** Remove the junction transition with the given id. */
  removeTransition(trackId: string, transitionId: string): void;

  // --- track management (multi-layer timeline) ---
  addTimelineTrack(type: EditorProject["tracks"][number]["type"]): void;
  removeTimelineTrack(trackId: string): void;
  moveTrackLayer(trackId: string, direction: -1 | 1): void;
  /** User rename of a lane label (double-click in the gutter). Undoable. */
  renameTrack(trackId: string, name: string): void;
  toggleTrackMuted(trackId: string): void;
  toggleTrackHidden(trackId: string): void;
  toggleTrackLocked(trackId: string): void;
  /** Cross-lane clip move (drag a clip onto another track row). */
  moveClipToTrack(clipId: string, targetTrackId: string, newStartUs?: number): void;
  setDropTargetTrack(trackId: string | null): void;
  setTimelineDragPreview(preview: TimelineDragPreview | null): void;
  setPhantomLane(lane: PhantomLane | null): void;
  setDraggingAsset(assetId: string | null): void;
  toggleTrackCollapsed(trackId: string): void;
  /** Moves an existing clip onto a NEW lane of its own kind, as one command. */
  moveClipToNewTrack(clipId: string, startUs: number): void;
  toggleSnapping(): void;
  setActiveSnap(us: number | null): void;
  toggleLoop(): void;

  // --- clipboard ---
  /** Last copied/cut selection. Lives in memory only — the system clipboard
   *  cannot carry a timeline clip, and reading it needs a permission prompt. */
  clipboard: TimelineClipboard | null;
  copySelectedClips(): void;
  cutSelectedClips(): void;
  /** Pastes at the playhead, selecting what landed. */
  pasteClips(): void;
  duplicateSelectedClips(): void;
  /** Split-and-remove-one-side (Q / W): trims the selection down to the part
   *  on `keep`'s side of the playhead. */
  trimSelectionToSide(keep: "left" | "right"): void;

  // --- captions ---
  generateCaptions(language?: string): Promise<void>;
  setCaptionStyle(styleId: string): void;
  updateCaptionStyle(patch: Partial<CaptionStyle>): void;

  // --- AI overlays ---
  addHook(text: string): void;
  addCta(text: string): void;
  /** Plain on-screen text at the playhead, on a `text` lane. */
  addText(text: string): void;
  generateHooks(input?: { context?: string }): Promise<string[]>;
  generateCTAs(goal: string, customGoal?: string): Promise<string[]>;

  // --- canvas ---
  setAspectRatio(aspect: AspectRatioId): void;
  setCanvasBackground(color: string): void;
  renameProject(name: string): void;
}

// ---------------------------------------------------------------------------
// Services (module singletons)
// ---------------------------------------------------------------------------

interface ProjectSession {
  history: CommandHistory;
  playheadUs: number;
  zoom: number;
  selectedClipId: string | null;
  selectedClipIds: string[];
  collapsedTrackIds: string[];
  filmstrips: Record<string, string[]>;
  waveforms: Record<string, Float32Array>;
}

const initialProject = createEmptyProject();
let history = new CommandHistory(initialProject);
const projectSessions = new Map<string, ProjectSession>([
  [
    initialProject.id,
    {
      history,
      playheadUs: 0,
      zoom: 60,
      selectedClipId: null,
      selectedClipIds: [],
      collapsedTrackIds: [],
      filmstrips: {},
      waveforms: {},
    },
  ],
]);

function makeSession(
  proj: EditorProject,
  overrides?: Partial<Omit<ProjectSession, "history">>,
): ProjectSession {
  return {
    history: new CommandHistory(proj),
    playheadUs: 0,
    zoom: 60,
    selectedClipId: null,
    selectedClipIds: [],
    collapsedTrackIds: [],
    filmstrips: {},
    waveforms: {},
    ...overrides,
  };
}

function upsertProjectSummary(
  summaries: ProjectSummary[],
  project: EditorProject,
): ProjectSummary[] {
  const next = summarizeProject(project);
  const filtered = summaries.filter((s) => s.id !== project.id);
  return [next, ...filtered].sort((a, b) => b.updatedAt - a.updatedAt);
}

/** Back-compat accessor used by exportBridge / export dialog. */
export function getFileForAsset(assetId: string): File | undefined {
  return mediaLibrary.getFile(assetId);
}

// ---------------------------------------------------------------------------
// Playback controller singleton — wires playhead + preview audio
// ---------------------------------------------------------------------------

export const playbackController = new PlaybackController({
  getPlayheadUs: () => useEditorStore.getState().playheadUs,
  setPlayheadUs: (us) => useEditorStore.getState()._setPlayhead(us),
  getDurationUs: () => projectDurationUs(useEditorStore.getState().project),
  onPlaybackFrame: () => {
    /* preview component subscribes to playheadUs changes */
  },
  setIsPlaying: (playing) => useEditorStore.getState()._setIsPlaying(playing),
  // Re-schedule preview audio when seeking while playing.
  onSeek: (us) => {
    const { project, isPlaying } = useEditorStore.getState();
    if (isPlaying) void previewAudio.sync(project, us);
  },
   // C2: the AudioContext hardware clock is the playback time source —
   // rAF delta accumulation drifts under load and desyncs preview audio.
   getAudioClockUs: () => previewAudio.nowUs(),
   getFps: () => useEditorStore.getState().project.canvas.fps,
   getLoop: () => useEditorStore.getState().loopPlayback,
 });

// ---------------------------------------------------------------------------
// Autosave
// ---------------------------------------------------------------------------

/**
 * Releases media for assets no reachable history state references any more.
 *
 * Tearing media down inside `removeAsset` is what made undo a lie: the clip
 * removal went through `execute()` and was undoable, but the two lines after
 * it — dropping the File and destroying the decode session — were not. Undo
 * restored clips whose `assetId` no longer resolved, so they rendered black
 * and `getFileForAsset` silently omitted them from the export.
 *
 * A resource may only be released once undo can no longer bring its asset
 * back. Sweeping is cheap (≤51 snapshots × a handful of assets) but it runs
 * only where assets actually leave the project — removal and project
 * replacement — not on every `execute()`, which fires per keystroke in the
 * caption inspector. → INV-RES-004
 */
function releaseUnreachableAssets(): void {
  const reachable = new Set<string>();
  // Sweep across ALL open project tabs so switching between tabs never tears
  // down decode sessions or files needed by another open project (INV-RES-004).
  for (const session of projectSessions.values()) {
    for (const project of session.history.reachableProjects) {
      for (const asset of project.mediaAssets) reachable.add(asset.id);
    }
  }
  for (const project of history.reachableProjects) {
    for (const asset of project.mediaAssets) reachable.add(asset.id);
  }
  for (const assetId of mediaLibrary.registeredAssetIds()) {
    if (reachable.has(assetId)) continue;
    mediaLibrary.remove(assetId);
    previewAudio.forgetAsset(assetId);
  }
}

let autosaveTimer: ReturnType<typeof setTimeout> | null = null;

async function flushAutosave(): Promise<void> {
  if (autosaveTimer) {
    clearTimeout(autosaveTimer);
    autosaveTimer = null;
  }
  const { project } = useEditorStore.getState();
  try {
    await projectRepository.save(project);
    useEditorStore.setState({ saveState: "saved", lastSavedAt: Date.now() });
  } catch {
    // Non-fatal in environments without IndexedDB (e.g. unit tests) or quota full.
  }
}

function scheduleAutosave(): void {
  if (autosaveTimer) clearTimeout(autosaveTimer);
  // "saving" covers the debounce window too, deliberately: for the 900ms
  // before the write starts the edit is real and unsaved, and that is exactly
  // the window in which closing the tab used to lose it silently.
  useEditorStore.setState({ saveState: "saving" });
  autosaveTimer = setTimeout(async () => {
    autosaveTimer = null;
    const { project } = useEditorStore.getState();
    try {
      await projectRepository.save(project);
      useEditorStore.setState((s) => ({
        saveState: "saved",
        lastSavedAt: Date.now(),
        projectSummaries: upsertProjectSummary(s.projectSummaries, project),
      }));
    } catch (err) {
      // A failed save is the one message the user must not miss — quota
      // exceeded is the realistic one once a project holds several videos.
      console.warn("[autosave] failed", err);
      useEditorStore.setState({ saveState: "error" });
    }
  }, 900);
}

function snapshotActiveSession(state: EditorStore): void {
  const existing = projectSessions.get(state.project.id);
  if (existing) {
    existing.playheadUs = state.playheadUs;
    existing.zoom = state.zoom;
    existing.selectedClipId = state.selectedClipId;
    existing.selectedClipIds = state.selectedClipIds;
    existing.collapsedTrackIds = state.collapsedTrackIds;
    existing.filmstrips = state.filmstrips;
    existing.waveforms = state.waveforms;
  } else {
    projectSessions.set(state.project.id, {
      history,
      playheadUs: state.playheadUs,
      zoom: state.zoom,
      selectedClipId: state.selectedClipId,
      selectedClipIds: state.selectedClipIds,
      collapsedTrackIds: state.collapsedTrackIds,
      filmstrips: state.filmstrips,
      waveforms: state.waveforms,
    });
  }
}

function persistOpenProjectIds(ids: string[]): void {
  void projectRepository.saveOpenProjectIds?.(ids)?.catch(() => {});
}

/**
 * An Undo action for a toast, which refuses to fire once history has moved on.
 *
 * Without the depth check a stale toast is a trap: delete a clip, make two
 * more edits, then hit the Undo still sitting on screen and you revert the
 * wrong thing.
 */
function undoAction(get: () => EditorStore): ToastAction {
  const depth = get().past.length;
  return {
    label: "Undo",
    run: () => {
      if (get().past.length === depth) get().undo();
    },
  };
}

// ---------------------------------------------------------------------------
// Store
// ---------------------------------------------------------------------------

export const useEditorStore = create<EditorStore>((set, get) => ({
  view: "home",
  project: history.current,
  past: [],
  future: [],
  projectSummaries: [],
  openProjectIds: [history.current.id],
  loaded: false,
  browserSupported: true,

  selectedClipId: null,
  selectedClipIds: [],
  playheadUs: 0,
  zoom: 60,
  layoutMode: "flexible",
  isPlaying: false,
  workspaceOpen: true,
  inspectorOpen: true,
  projectsHubOpen: false,
  activeTool: "media",
  textKind: "headline",
  isExporting: false,
  toasts: [],
  saveState: "idle",
  lastSavedAt: null,

  generatingCaptions: false,
  captionMockNotice: false,
  filmstrips: {},
  waveforms: {},
  dropTargetTrackId: null,
  timelineDragPreview: null,
  groupDragDeltaUs: null,
  phantomLane: null,
  draggingAssetId: null,
  collapsedTrackIds: [],
  importQueue: null,
  snapEnabled: true,
  activeSnapUs: null,
  clipboard: null,
  loopPlayback: false,
  mobileSheetPanel: null,

  async initialize() {
    // Editor session telemetry — one session per page load, ended on
    // pagehide/backgrounding (see telemetry/session.ts).
    startEditorSession(get().project);
    registerProjectProvider(() => get().project);
    try {
      const summaries = await projectRepository
        .listSummaries()
        .catch(() => [] as ProjectSummary[]);
      set({
        view: "home",
        projectSummaries: summaries,
        loaded: true,
        browserSupported: detectCapabilities().webCodecs,
      });
      return;
    } catch (err) {
      console.warn("[init] restore failed", err);
    }
    set({ loaded: true, browserSupported: detectCapabilities().webCodecs });
  },

  async loadProject(id) {
    await get().openProject(id);
  },

  async refreshProjects() {
    try {
      const summaries = await projectRepository.listSummaries();
      set((s) => ({
        projectSummaries:
          s.view === "editor"
            ? upsertProjectSummary(summaries, s.project)
            : summaries,
      }));
    } catch {
      // IndexedDB unavailable (e.g. unit test environment).
    }
  },

  async returnToProjects() {
    playbackController.pause();
    previewAudio.stop();
    if (get().view === "editor") {
      await flushAutosave();
    }
    const summaries = await projectRepository
      .listSummaries()
      .catch(() => get().projectSummaries);
    const updatedSummaries =
      get().view === "editor"
        ? upsertProjectSummary(summaries, get().project)
        : summaries;
    // Release active decode sessions while resting on the Projects Home screen
    // so browsing projects holds zero WebCodecs decoders in RAM.
    projectSessions.clear();
    history = new CommandHistory(createEmptyProject());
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
    if (get().view === "editor") {
      snapshotActiveSession(get());
      await flushAutosave();
    }

    const existingNames = new Set(get().projectSummaries.map((s) => s.name));
    let defaultName = options?.name?.trim() || "Untitled edit";
    if (!options?.name?.trim() && existingNames.has(defaultName)) {
      let n = 2;
      while (existingNames.has(`Untitled edit ${n}`)) n++;
      defaultName = `Untitled edit ${n}`;
    }

    const nextProject = createEmptyProject(defaultName, options?.aspectRatio ?? "9:16");
    const session = makeSession(nextProject);
    projectSessions.clear();
    projectSessions.set(nextProject.id, session);
    history = session.history;
    releaseUnreachableAssets();

    const nextOpen = [nextProject.id];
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
      openProjectIds: nextOpen,
      projectSummaries: upsertProjectSummary(s.projectSummaries, nextProject),
      saveState: "saving",
    }));

    try {
      await projectRepository.save(nextProject);
      persistOpenProjectIds(nextOpen);
      set({ saveState: "saved", lastSavedAt: Date.now() });
    } catch {
      // Keep working in memory when storage is unavailable.
    }

    return nextProject.id;
  },

  async createProjectFromFiles(files, aspectRatio = "9:16") {
    const list = Array.from(files);
    const first = list[0];
    const cleanName = first
      ? first.name.replace(/\.[^/.]+$/, "").replace(/[_-]+/g, " ").trim().slice(0, 48)
      : undefined;
    const id = await get().createNewProject({
      name: cleanName || undefined,
      aspectRatio,
    });
    if (list.length > 0) {
      await get().addMainVideo(list);
    }
    return id;
  },

  async openProject(id) {
    await activateProject(id, set, get);
  },

  async closeProjectTab(id) {
    const state = get();
    const openIds = state.openProjectIds;
    if (!openIds.includes(id)) return;

    const isActive = state.project.id === id;
    if (isActive) {
      playbackController.pause();
      previewAudio.stop();
      await flushAutosave();
    }

    const idx = openIds.indexOf(id);
    const remaining = openIds.filter((tabId) => tabId !== id);
    projectSessions.delete(id);

    if (remaining.length === 0) {
      // Closing the last tab creates a clean new project so the editor always
      // has an active canvas to work in.
      const fresh = createEmptyProject();
      const session = makeSession(fresh);
      projectSessions.set(fresh.id, session);
      history = session.history;
      releaseUnreachableAssets();
      const nextOpen = [fresh.id];
      set((s) => ({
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
        openProjectIds: nextOpen,
        projectSummaries: upsertProjectSummary(s.projectSummaries, fresh),
      }));
      await projectRepository.save(fresh).catch(() => {});
      persistOpenProjectIds(nextOpen);
      return;
    }

    set({ openProjectIds: remaining });
    persistOpenProjectIds(remaining);

    if (isActive) {
      const nextId = remaining[Math.min(idx, remaining.length - 1)];
      await activateProject(nextId, set, get, { skipSaveOutgoing: true });
    }

    releaseUnreachableAssets();
  },

  async duplicateProject(id, options) {
    const state = get();
    const shouldOpen = options?.open ?? state.view === "editor";
    const active = state.project;
    let source: EditorProject | null =
      state.view === "editor" && active.id === id
        ? active
        : (projectSessions.get(id)?.history.current ?? null);
    if (!source) {
      source = await projectRepository.load(id).catch(() => null);
    }
    if (!source) return null;

    if (shouldOpen) {
      playbackController.pause();
      previewAudio.stop();
      if (state.view === "editor") {
        snapshotActiveSession(state);
        await flushAutosave();
      }
    }

    const copy: EditorProject = structuredClone(source);
    const now = Date.now();
    copy.id = uid("proj-");
    copy.name = `${source.name.trim() || "Untitled edit"} (Copy)`;
    copy.createdAt = now;
    copy.updatedAt = now;

    if (!shouldOpen) {
      await projectRepository.saveProjectOnly(copy).catch(() => {});
      set((s) => ({
        projectSummaries: upsertProjectSummary(s.projectSummaries, copy),
      }));
      get().showToast(`Duplicated "${source.name}"`);
      return copy.id;
    }

    const sourceSession = projectSessions.get(id);
    const session = makeSession(copy, {
      filmstrips: sourceSession ? { ...sourceSession.filmstrips } : {},
      waveforms: sourceSession ? { ...sourceSession.waveforms } : {},
    });
    projectSessions.clear();
    projectSessions.set(copy.id, session);
    history = session.history;

    const nextOpen = [copy.id];
    set((s) => ({
      view: "editor",
      project: history.current,
      past: [],
      future: [],
      playheadUs: 0,
      zoom: sourceSession?.zoom ?? 60,
      selectedClipId: null,
      selectedClipIds: [],
      collapsedTrackIds: [],
      filmstrips: session.filmstrips,
      waveforms: session.waveforms,
      toasts: [],
      openProjectIds: nextOpen,
      projectSummaries: upsertProjectSummary(s.projectSummaries, copy),
    }));

    await projectRepository.save(copy).catch(() => {});
    persistOpenProjectIds(nextOpen);

    if (!sourceSession && copy.mediaAssets.length > 0) {
      await hydrateFromSaved(copy, set);
      set((s) => ({
        view: "editor",
        openProjectIds: nextOpen,
        projectSummaries: upsertProjectSummary(s.projectSummaries, history.current),
      }));
    }

    releaseUnreachableAssets();
    get().showToast(`Duplicated "${source.name}"`);
    return copy.id;
  },

  async deleteProject(id) {
    const state = get();
    const isActiveInEditor = state.view === "editor" && state.project.id === id;
    const targetProject =
      (isActiveInEditor ? state.project : projectSessions.get(id)?.history.current) ??
      (await projectRepository.load(id).catch(() => null));

    if (isActiveInEditor) {
      playbackController.pause();
      previewAudio.stop();
      if (autosaveTimer) {
        clearTimeout(autosaveTimer);
        autosaveTimer = null;
      }
    }

    const remainingOpen = state.openProjectIds.filter((tabId) => tabId !== id);
    const remainingSummaries = state.projectSummaries.filter((s) => s.id !== id);
    projectSessions.delete(id);

    await projectRepository.delete(id).catch(() => {});

    // Sweep IndexedDB media blobs only if no remaining saved project uses them
    // (duplicated projects may share assetIds).
    if (targetProject && targetProject.mediaAssets.length > 0) {
      const allSaved = await projectRepository.listAll().catch(() => null);
      if (allSaved) {
        const referenced = new Set<string>();
        for (const p of allSaved) {
          for (const a of p.mediaAssets) referenced.add(a.id);
        }
        for (const asset of targetProject.mediaAssets) {
          if (!referenced.has(asset.id)) {
            void mediaRepository.deleteMedia(asset.id).catch(() => {});
          }
        }
      }
    }

    if (isActiveInEditor) {
      projectSessions.clear();
      history = new CommandHistory(createEmptyProject());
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
        openProjectIds: remainingOpen,
        projectSummaries: remainingSummaries,
      });
    } else {
      set({
        openProjectIds: remainingOpen,
        projectSummaries: remainingSummaries,
      });
    }
    persistOpenProjectIds(remainingOpen);
    releaseUnreachableAssets();
  },

  async renameProjectById(id, name) {
    if (get().view === "editor" && get().project.id === id) {
      get().renameProject(name);
      return;
    }
    const saved = await projectRepository.load(id).catch(() => null);
    if (!saved) {
      // Fallback for in-memory summary when storage is mocked.
      set((s) => ({
        projectSummaries: s.projectSummaries.map((item) =>
          item.id === id ? { ...item, name, updatedAt: Date.now() } : item,
        ),
      }));
      return;
    }
    const updated = { ...saved, name, updatedAt: Date.now() };
    set((s) => ({
      projectSummaries: upsertProjectSummary(s.projectSummaries, updated),
    }));
    await projectRepository.saveProjectOnly(updated).catch(() => {});
  },

  resetToNewProject() {
    const fresh = createEmptyProject();
    const session = makeSession(fresh);
    projectSessions.clear();
    projectSessions.set(fresh.id, session);
    history = session.history;
    // History is gone, so nothing can reach the old project's media any more.
    releaseUnreachableAssets();
    set((s) => ({
      view: "editor",
      project: history.current,
      past: [],
      future: [],
      playheadUs: 0,
      selectedClipId: null,
      selectedClipIds: [],
      toasts: [],
      openProjectIds: [fresh.id],
      projectSummaries: upsertProjectSummary(s.projectSummaries, fresh),
    }));
    previewAudio.stop();
    scheduleAutosave();
  },

  replaceProject(project) {
    // Keep the history service and store state in lockstep — never let them
    // desync (the history service is the source of truth for execute/undo).
    const session = makeSession(project);
    projectSessions.clear();
    projectSessions.set(project.id, session);
    history = session.history;
    set({
      view: "editor",
      project: history.current,
      past: [],
      future: [],
      playheadUs: 0,
      selectedClipId: null,
      selectedClipIds: [],
      openProjectIds: [project.id],
      projectSummaries: [summarizeProject(history.current)],
      // A toast outliving the project it referred to is a trap: its Undo
      // would act on history that no longer exists.
      toasts: [],
    });
  },

  execute(command) {
    // NOTE: media blobs are persisted on import/removal ONLY (mediaLibrary),
    // never here — persisting source files on every keystroke was a 2GB-per-
    // -10-keystrokes IndexedDB write amplification bug.
    const next = history.execute(command);
    set((s) => ({
      ...next,
      projectSummaries: upsertProjectSummary(s.projectSummaries, next.project),
    }));
    scheduleAutosave();
  },

  undo() {
    const snapshot = history.undo();
    if (snapshot) {
      set((s) => ({
        ...snapshot,
        projectSummaries: upsertProjectSummary(s.projectSummaries, snapshot.project),
      }));
    }
    scheduleAutosave();
  },

  redo() {
    const snapshot = history.redo();
    if (snapshot) {
      set((s) => ({
        ...snapshot,
        projectSummaries: upsertProjectSummary(s.projectSummaries, snapshot.project),
      }));
    }
    scheduleAutosave();
  },

  canUndo: () => history.undoDepth > 0,
  canRedo: () => history.redoDepth > 0,

  toggleWorkspace: () => set((s) => ({ workspaceOpen: !s.workspaceOpen })),
  setWorkspaceOpen: (open) => set({ workspaceOpen: open }),
  toggleInspector: () => set((s) => ({ inspectorOpen: !s.inspectorOpen })),
  setInspectorOpen: (open) => set({ inspectorOpen: open }),
  setProjectsHubOpen: (open) => set({ projectsHubOpen: open }),
  setTextKind: (textKind) => set({ textKind }),
  setActiveTool: (tool) => set({ activeTool: tool, workspaceOpen: true }),
  setSelectedClip: (clipId) =>
    set({ selectedClipId: clipId, selectedClipIds: clipId ? [clipId] : [] }),
  toggleClipSelection: (clipId) => {
    const ids = get().selectedClipIds;
    const next = ids.includes(clipId)
      ? ids.filter((id) => id !== clipId)
      : [...ids, clipId];
    set({
      selectedClipIds: next,
      selectedClipId: next.length > 0 ? next[next.length - 1] : null,
    });
  },
  selectClips: (clipIds) =>
    set({
      selectedClipIds: clipIds,
      selectedClipId: clipIds.length > 0 ? clipIds[clipIds.length - 1] : null,
    }),
  setZoom: (zoom) => set({ zoom: clampZoom(zoom) }),
  setLayoutMode: (mode) => set({ layoutMode: mode }),
  showToast(message, action) {
    const id = uid("toast-");
    // Three at once is the point where a stack stops being readable; the
    // oldest goes rather than the newest being dropped.
    set({ toasts: [...get().toasts, { id, message, action }].slice(-3) });
    // An actionable toast has to outlast the moment of surprise — you cannot
    // reach for Undo in the same 3.2s you spent realising you needed it.
    setTimeout(() => get().dismissToast(id), action ? 7000 : 3200);
  },

  dismissToast(id) {
    set({ toasts: get().toasts.filter((t) => t.id !== id) });
  },
  openMobileSheet: (panel) => {
    const tool: WorkspaceTool | null = panel === "hooks" || panel === "cta" ? "text"
      : panel === "inspector" ? selectionWorkspace(get().project, get().selectedClipId) ?? get().activeTool
      : ["media", "text", "music"].includes(panel) ? panel as WorkspaceTool : null;
    if (panel === "hooks" || panel === "cta") set({ textKind: panel === "cta" ? "cta" : "headline" });
    set(tool ? { mobileSheetPanel: "workspace", activeTool: tool, workspaceOpen: true }
      : { mobileSheetPanel: panel as MobileSheetPanel });
  },
  closeMobileSheet: () => set({ mobileSheetPanel: null }),

  _setPlayhead: (us) => set({ playheadUs: us }),

  _setIsPlaying: (playing) => {
    set({ isPlaying: playing });
    const { project, playheadUs } = get();
    if (playing) {
      // Decode pending audio first so playback isn't silent on first play.
      void previewAudio.sync(project, playheadUs);
    } else {
      previewAudio.stop();
    }
  },

  // -------------------------------------------------------------------------
  // Media (delegates to MediaLibraryService)
  // -------------------------------------------------------------------------

  async importFiles(fileList) {
    const files = Array.from(fileList).filter(
      (f) =>
        f.type.startsWith("video/") ||
        f.type.startsWith("audio/") ||
        f.type.startsWith("image/") ||
        /\.(mp4|webm|mov|m4v|mp3|wav|m4a|aac|ogg|jpe?g|png|webp|gif|avif)$/i.test(f.name),
    );
    const imported: MediaAsset[] = [];
    if (files.length === 0) return imported;
    // Smallest first: a 4GB video should not hold up the three stills behind
    // it, and the user can start working the moment anything lands.
    files.sort((a, b) => a.size - b.size);
    // Announced BEFORE the first decode. Import is serial and can take tens of
    // seconds; with no state at all the panel simply sat there and people
    // clicked Import a second time.
    set({
      importQueue: { total: files.length, done: 0, names: files.map((f) => f.name) },
    });
    for (const file of files) {
      const importStartedMs = performance.now();
      assetImportStarted(file);
      try {
        const asset = await mediaLibrary.importFile(file);
        imported.push(asset);
        assetImportCompleted(asset, performance.now() - importStartedMs);

        get().execute({
          label: `Import ${file.name}`,
          apply(draft) {
            draft.mediaAssets.push(asset);
          },
        });

        // Persist the source file once, at import time.
        void mediaLibrary.persist(asset);
        // Decode audio in the background for preview playback.
        if (asset.metadata.hasAudio) {
          void previewAudio.decodeAsset(asset.id);
        }
        // Background enrichment: filmstrip/thumbnail + waveform.
        void enrichAsset(asset, set, get);
      } catch (err) {
        assetImportFailed(file, err, performance.now() - importStartedMs);
        console.error("[import] failed", file.name, err);
        get().showToast(
          err instanceof Error ? err.message : `Couldn't import ${file.name}`,
        );
      } finally {
        const q = get().importQueue;
        if (q) {
          set({
            importQueue: {
              ...q,
              done: q.done + 1,
              names: q.names.filter((n) => n !== file.name),
            },
          });
        }
      }
    }
    set({ importQueue: null });
    // Files the type filter rejected used to vanish without a word.
    const rejected = Array.from(fileList).length - files.length;
    if (rejected > 0) {
      get().showToast(
        rejected === 1
          ? "One file was skipped — unsupported format"
          : `${rejected} files were skipped — unsupported format`,
      );
    }
    return imported;
  },

  async importFilesToTimeline(files, target) {
    const assets = await get().importFiles(files);
    if (assets.length === 0) return;
    const startUs = Math.max(0, Math.round(target.startUs));

    // Onto an existing lane: reuse the single-asset path, which already knows
    // about lane compatibility, overlay intent and gap-finding. Each asset
    // asks for the same spot and `findFreeStartUs` lays them out in sequence.
    if (target.trackId) {
      for (const asset of assets) {
        get().dropAssetToTrack(asset.id, target.trackId, startUs);
      }
      return;
    }

    // Onto empty canvas: ONE new lane per kind, clips end to end, one command.
    // Looping `dropAssetToNewTrack` would give three files three layers.
    const video = assets.filter((a) => a.type !== "audio");
    const audio = assets.filter((a) => a.type === "audio");
    get().execute({
      label: assets.length > 1 ? `Add ${assets.length} clips` : "Add clip",
      apply(draft) {
        for (const [kind, group] of [
          ["video", video],
          ["audio", audio],
        ] as const) {
          if (group.length === 0) continue;
          const track = opAddTrack(draft, kind);
          let cursorUs = startUs;
          for (const asset of group) {
            const durationUs =
              asset.metadata.durationUs || DEFAULT_IMAGE_DURATION_US;
            addClipToTrackById(draft, track.id, {
              startUs: cursorUs,
              durationUs,
              sourceStartUs: 0,
              // Stills have no intrinsic length: omit sourceDurationUs so
              // trim-end can extend them arbitrarily.
              sourceDurationUs:
                asset.type === "image" ? undefined : asset.metadata.durationUs,
              assetId: asset.id,
            });
            cursorUs += durationUs;
          }
        }
      },
    });
  },

  addAssetToTimeline(assetId) {
    const { project, playheadUs } = get();
    const asset = project.mediaAssets.find((a) => a.id === assetId);
    if (!asset) return;
    const prevDurationUs = projectDurationUs(project);
    let newClipId: string | null = null;
    let placedStartUs = 0;

    get().execute({
      label: "Add clip",
      apply(draft) {
        if (asset.type === "audio") {
          const placed = appendAssetClip(draft, asset, "audio", {}, playheadUs);
          newClipId = placed.id;
          placedStartUs = placed.startUs;
          return;
        }
        if (asset.type === "image") {
          // Images are overlays: when main-video content already exists they
          // land PiP-style on a NEW topmost visual lane; otherwise they go
          // full-frame on the base lane.
          const hasMainVideo = draft.tracks.some((t) =>
            t.type === "video" && t.clips.some((c) => c.assetId &&
              draft.mediaAssets.find((a) => a.id === c.assetId)?.type === "video"));
          if (hasMainVideo) {
            const overlay = opAddTrack(draft, "video");
            // At the playhead, like every other "add": pinning overlays to
            // 0s sent them off-screen whenever the user was mid-edit.
            newClipId = addClipToTrackById(draft, overlay.id, {
              startUs: playheadUs,
              durationUs: asset.metadata.durationUs || DEFAULT_IMAGE_DURATION_US,
              sourceStartUs: 0,
              assetId: asset.id,
              transform: { x: 0, y: 0.22, scaleX: 0.5, scaleY: 0.5, rotation: 0, opacity: 1 },
            });
            placedStartUs = playheadUs;
          } else {
            const placed = appendAssetClip(draft, asset, "video", {
              durationUs: asset.metadata.durationUs || DEFAULT_IMAGE_DURATION_US,
              // Stills have no intrinsic length: omit sourceDurationUs so
              // trim-end can extend them arbitrarily.
              sourceStartUs: 0,
            }, playheadUs);
            newClipId = placed.id;
            placedStartUs = placed.startUs;
          }
          return;
        }
        // Videos always join the base video lane. Extra video lanes are
        // deliberate compositing layers, so only an explicit drag should put
        // footage on one of them.
        const placed = appendAssetClip(draft, asset, "video", {}, playheadUs, "first");
        newClipId = placed.id;
        placedStartUs = placed.startUs;
      },
    });

    // Selecting (and, for end-appends, seeking to) the new clip is what
    // makes "add" visibly land: without it a clip appended past the viewport
    // looks like the click did nothing.
    if (newClipId) {
      set({ selectedClipId: newClipId, selectedClipIds: [newClipId] });
    }
    clipAdded(asset.type, "panel");
    if (placedStartUs >= prevDurationUs && placedStartUs > playheadUs) {
      playbackController.seekTo(placedStartUs);
    }
  },

  dropAssetToTrack(assetId, trackId, startUs) {
    const { project } = get();
    const asset = project.mediaAssets.find((a) => a.id === assetId);
    const track = project.tracks.find((t) => t.id === trackId);
    if (!asset || !track) return;
    if (track.locked) {
      get().showToast("Unlock the track to edit its clips.");
      return;
    }

    // Drop-zone semantics (Phase 0.1): landing directly ON an existing clip
    // signals overlay intent — the clip goes to a NEW lane instead of
    // nudging the running sequence forward.
    const landsOnClip = track.clips.some(
      (c) => startUs > c.startUs && startUs < c.startUs + c.durationUs,
    );
    if (landsOnClip) {
      get().dropAssetToNewTrack(assetId, startUs);
      return;
    }

    // Lane compatibility mirrors canPlaceClipOnTrack for fresh assets.
    const wantsAudioLane = asset.type === "audio";
    if (wantsAudioLane && track.type !== "audio") {
      get().showToast("Audio goes on an audio lane.");
      return;
    }
    if (!wantsAudioLane && track.type !== "video") {
      get().showToast("Video and images go on a video layer.");
      return;
    }

    const durationUs =
      asset.metadata.durationUs || (asset.type === "image" ? DEFAULT_IMAGE_DURATION_US : 0);
    if (durationUs <= 0) return;

    // Never stack on what's already there — nudge to the next free gap.
    const placedStartUs = findFreeStartUs(track.clips, startUs, durationUs);
    const hasMainVideo =
      asset.type === "image" &&
      track.clips.some((c) => c.assetId &&
        project.mediaAssets.find((a) => a.id === c.assetId)?.type === "video");

    let newClipId: string | null = null;
    get().execute({
      label: "Add clip",
      apply(draft) {
        const t = draft.tracks.find((tr) => tr.id === trackId);
        if (!t) return;
        newClipId = addClipToTrackById(draft, trackId, {
          startUs: placedStartUs,
          durationUs,
          sourceStartUs: 0,
          // Stills have no intrinsic length: omit sourceDurationUs so
          // trim-end can extend them arbitrarily.
          sourceDurationUs: asset.type === "image" ? undefined : asset.metadata.durationUs,
          assetId: asset.id,
          transform:
            asset.type === "image" && hasMainVideo
              ? { x: 0, y: 0.22, scaleX: 0.5, scaleY: 0.5, rotation: 0, opacity: 1 }
              : undefined,
        });
      },
    });
    if (newClipId) {
      set({ selectedClipId: newClipId, selectedClipIds: [newClipId] });
    }
    clipAdded(asset.type, "lane-drop");
  },

  dropAssetToNewTrack(assetId, startUs, source = "canvas-drop-new-lane") {
    const { project } = get();
    const asset = project.mediaAssets.find((a) => a.id === assetId);
    if (!asset) return;
    const durationUs =
      asset.metadata.durationUs || (asset.type === "image" ? DEFAULT_IMAGE_DURATION_US : 0);
    if (durationUs <= 0) return;

    const trackType = asset.type === "audio" ? "audio" : "video";
    // A compatible lane with no clips is invisible (empty lanes are hidden),
    // so dropping "onto the canvas" bootstraps THAT lane instead of stacking
    // up anonymous B-roll lanes when the edit hasn't started yet.
    const hasContent = project.tracks.some(
      (t) => t.type === trackType && t.clips.length > 0,
    );
    // A locked lane can't be bootstrapped into, even when empty.
    const emptyCompatibleLocked =
      !hasContent &&
      project.tracks.some((t) => t.type === trackType && t.locked);
    if (emptyCompatibleLocked) {
      get().showToast("Unlock the track to edit its clips.");
      return;
    }
    // PiP-still semantics match dropAssetToTrack: an image dropped onto a NEW
    // lane while main footage exists becomes a centered picture-in-picture.
    const hasMainVideo =
      asset.type === "image" &&
      project.tracks.some((t) =>
        t.type === "video" &&
        t.clips.some((c) => c.assetId &&
          project.mediaAssets.find((a) => a.id === c.assetId)?.type === "video"));

    let newClipId: string | null = null;
    get().execute({
      label: "Add clip on new lane",
      apply(draft) {
        let targetTrackId: string;
        if (hasContent) {
          // Phase 0.1: empty canvas space below existing content → new track,
          // auto-named by content type ("B-roll", "Overlay", "SFX"…).
          targetTrackId = opAddTrack(draft, trackType).id;
        } else {
          const existing = draft.tracks.find((t) => t.type === trackType);
          targetTrackId = existing?.id ?? opAddTrack(draft, trackType).id;
        }
        const track = draft.tracks.find((t) => t.id === targetTrackId);
        if (!track) return;
        newClipId = addClipToTrackById(draft, targetTrackId, {
          // addClipToTrackById nudges to the next free gap on the lane.
          startUs: Math.max(0, Math.round(startUs)),
          durationUs,
          sourceStartUs: 0,
          // Stills have no intrinsic length: omit sourceDurationUs so
          // trim-end can extend them arbitrarily.
          sourceDurationUs: asset.type === "image" ? undefined : asset.metadata.durationUs,
          assetId: asset.id,
          transform: hasMainVideo
            ? { x: 0, y: 0.22, scaleX: 0.5, scaleY: 0.5, rotation: 0, opacity: 1 }
            : undefined,
        });
      },
    });
    if (newClipId) {
      set({ selectedClipId: newClipId, selectedClipIds: [newClipId] });
    }
    clipAdded(asset.type, source);
  },

  async addMainVideo(files) {
    const assets = (await get().importFiles(files)).filter((a) => a.type === "video");
    if (assets.length === 0) return;
    const firstVideoLane = get().project.tracks.find((t) => t.type === "video");
    if (firstVideoLane?.locked) {
      get().showToast("Unlock the track to edit its clips.");
      return;
    }
    let firstId: string | null = null;
    let firstStartUs = 0;
    get().execute({
      label: assets.length > 1 ? `Add ${assets.length} videos` : "Add main video",
      apply(draft) {
        const lane =
          draft.tracks.find((t) => t.type === "video") ?? opAddTrack(draft, "video");
        // After the lane's last clip: "main video" is a sequence, so a second
        // import continues the story instead of landing under the playhead.
        let cursorUs = lane.clips.reduce((end, c) => Math.max(end, c.startUs + c.durationUs), 0);
        for (const asset of assets) {
          const id = addClipToTrackById(draft, lane.id, {
            startUs: cursorUs,
            durationUs: asset.metadata.durationUs,
            sourceStartUs: 0,
            sourceDurationUs: asset.metadata.durationUs,
            assetId: asset.id,
          });
          if (!firstId) {
            firstId = id;
            firstStartUs = cursorUs;
          }
          cursorUs += asset.metadata.durationUs;
        }
      },
    });
    if (firstId) {
      set({ selectedClipId: firstId, selectedClipIds: [firstId] });
      playbackController.seekTo(firstStartUs);
    }
    for (const asset of assets) clipAdded(asset.type, "main-video");
  },

  addOverlayAtPlayhead(assetId) {
    const asset = get().project.mediaAssets.find((a) => a.id === assetId);
    if (!asset || asset.type === "audio") return;
    get().dropAssetToNewTrack(assetId, get().playheadUs, "overlay-here");
  },

  removeAsset(assetId) {
    const asset = get().project.mediaAssets.find((a) => a.id === assetId);
    // Counted BEFORE the removal: the blast radius is the thing the card
    // never told anyone about.
    const usedBy = get().project.tracks.reduce(
      (n, t) => n + t.clips.filter((c) => c.assetId === assetId).length,
      0,
    );
    get().execute({
      label: "Remove asset",
      apply(draft) {
        draft.mediaAssets = draft.mediaAssets.filter((a) => a.id !== assetId);
        for (const track of draft.tracks) {
          track.clips = track.clips.filter((c) => c.assetId !== assetId);
        }
      },
    });
    get().showToast(
      usedBy > 0
        ? `Removed ${asset?.name ?? "asset"} — ${usedBy} ${usedBy === 1 ? "clip" : "clips"} deleted`
        : `Removed ${asset?.name ?? "asset"}`,
      undoAction(get),
    );
    // NOT `mediaLibrary.remove(assetId)`: the asset is still one ⌘Z away, so
    // its file and decode session have to outlive this call. The sweep frees
    // it only once no reachable history state names it. → INV-RES-004
    releaseUnreachableAssets();
  },

  // -------------------------------------------------------------------------
  // Timeline operations
  // -------------------------------------------------------------------------

  splitSelectedAtPlayhead() {
    const { selectedClipId, playheadUs, project } = get();
    if (!selectedClipId) return;
    // H3: validate BEFORE executing — execute() clears the redo stack, so
    // the old execute-then-undo rollback destroyed redo history on failure.
    if (trackOfClip(project, selectedClipId)?.locked) {
      get().showToast("Unlock the track to edit its clips.");
      return;
    }
    if (!canSplitAt(project, selectedClipId, playheadUs)) {
      get().showToast("Move the playhead inside the selected clip to split it.");
      return;
    }
    get().execute({
      label: "Split clip",
      apply(draft) {
        splitClipAt(draft, selectedClipId, playheadUs);
      },
    });
    clipSplit();
  },

  deleteClipById(clipId) {
    if (trackOfClip(get().project, clipId)?.locked) {
      get().showToast("Unlock the track to edit its clips.");
      return;
    }
    get().execute({
      label: "Delete clip",
      apply(draft) {
        opDeleteClip(draft, clipId);
      },
    });
    clipDeleted(1);
    get().showToast("Clip deleted", undoAction(get));
    if (get().selectedClipId === clipId) set({ selectedClipId: null });
    set({ selectedClipIds: get().selectedClipIds.filter((id) => id !== clipId) });
  },

  deleteSelectedClips() {
    const ids = get().selectedClipIds;
    if (ids.length === 0) return;
    // Locked lanes are read-only: delete what's editable, keep the rest
    // selected so the user can see what was skipped.
    const { project } = get();
    const deletable = ids.filter((id) => !trackOfClip(project, id)?.locked);
    if (deletable.length === 0) {
      get().showToast("Unlock the track to edit its clips.");
      return;
    }
    const idSet = new Set(deletable);
    get().execute({
      label: deletable.length > 1 ? `Delete ${deletable.length} clips` : "Delete clip",
      apply(draft) {
        for (const track of draft.tracks) {
          track.clips = track.clips.filter((c) => !idSet.has(c.id));
        }
      },
    });
    const skipped = ids.filter((id) => !idSet.has(id));
    clipDeleted(deletable.length, skipped.length);
    get().showToast(
      deletable.length > 1 ? `${deletable.length} clips deleted` : "Clip deleted",
      undoAction(get),
    );
    set(
      skipped.length > 0
        ? { selectedClipIds: skipped, selectedClipId: skipped[0] }
        : { selectedClipIds: [], selectedClipId: null },
    );
  },

  moveClips(clipIds, deltaUs) {
    const { project } = get();
    // Locked lanes are read-only on every path (INV-STORE-002). A selection
    // that spans one moves the rest rather than refusing outright.
    const movable = clipIds.filter((id) => !trackOfClip(project, id)?.locked);
    if (movable.length === 0) return;
    // Validate BEFORE executing — execute() clears the redo stack, so a move
    // that resolves to nothing must never reach it. → INV-HIST-002
    const delta = resolveGroupMoveUs(project, movable, deltaUs);
    if (delta === 0) return;
    const ids = new Set(movable);
    get().execute({
      label: movable.length > 1 ? `Move ${movable.length} clips` : "Move clip",
      apply(draft) {
        for (const track of draft.tracks) {
          for (const clip of track.clips) {
            // Caption words are clip-relative, so they ride along untouched.
            // → INV-CAPTION-001
            if (ids.has(clip.id)) clip.startUs += delta;
          }
        }
      },
    });
  },

  moveClip(clipId, newStartUs) {
    if (trackOfClip(get().project, clipId)?.locked) return;
    get().execute({
      label: "Move clip",
      apply(draft) {
        opMoveClip(draft, clipId, newStartUs);
      },
    });
  },

  trimClip(clipId, opts) {
    if (trackOfClip(get().project, clipId)?.locked) return;
    get().execute({
      label: "Trim clip",
      apply(draft) {
        opTrimClip(draft, clipId, opts);
      },
    });
  },

  mergeSelectedCaptions(clipAId, clipBId) {
    if (!canMergeCaptions(get().project, clipAId, clipBId)) return;
    captionsMerged();
    get().execute({
      label: "Merge captions",
      apply(draft) {
        opMergeCaptions(draft, clipAId, clipBId);
      },
    });
  },

  updateCaptionText(clipId, text) {
    if (trackOfClip(get().project, clipId)?.locked) return;
    get().execute({
      label: "Edit caption",
      coalesceKey: `caption-text:${clipId}`,
      apply(draft) {
        const found = findClip(draft, clipId);
        if (!found?.clip.caption) return;
        found.clip.caption.text = text;
        // M5: re-tokenized text must not inherit stale positional timings.
        found.clip.caption.words = reconcileCaptionWords(
          found.clip.caption.words,
          text,
        );
      },
    });
  },

  updateOverlay(clipId, patch) {
    if (trackOfClip(get().project, clipId)?.locked) return;
    get().execute({
      label: "Edit overlay",
      coalesceKey: `overlay:${clipId}`,
      apply(draft) {
        const found = findClip(draft, clipId);
        if (found?.clip.overlay) Object.assign(found.clip.overlay, patch);
      },
    });
  },

  updateOverlayStyle(clipId, patch) {
    if (trackOfClip(get().project, clipId)?.locked) return;
    get().execute({
      label: "Style overlay",
      coalesceKey: `overlay-style:${clipId}`,
      apply(draft) {
        const found = findClip(draft, clipId);
        if (found?.clip.overlay) Object.assign(found.clip.overlay.style, patch);
      },
    });
  },

  setClipGain(clipId, gain) {
    if (trackOfClip(get().project, clipId)?.locked) return;
    get().execute({
      label: "Adjust clip volume",
      // Volume is set from sliders that fire per pixel; one drag must be one
      // undo step, not fifty (INV-HIST-003).
      coalesceKey: `gain:${clipId}`,
      apply(draft) {
        const found = findClip(draft, clipId);
        // Clamp rather than trust the caller: gain reaches the Web Audio graph
        // and the export mixer, where a negative value inverts phase.
        if (found) found.clip.gain = Math.max(0, Math.min(2, gain));
      },
    });
  },

  updateClipTransform(clipId, patch) {
    // Silent guard: the gizmo also refuses to engage on locked clips, so no
    // toast is needed here — this is a backstop for direct API callers.
    if (trackOfClip(get().project, clipId)?.locked) return;
    get().execute({
      label: "Transform clip",
      // Coalesced: a drag produces dozens of micro-updates that must undo as
      // ONE gesture, exactly like caption/overlay text editing.
      coalesceKey: `transform:${clipId}`,
      apply(draft) {
        const found = findClip(draft, clipId);
        if (!found) return;
        found.clip.transform = {
          ...DEFAULT_TRANSFORM,
          ...found.clip.transform,
          ...patch,
        };
      },
    });
  },

  updateClipTransformsBatch(entries) {
    if (entries.length === 0) return;
    // Locked lanes are excluded from group drags (the gizmo filters them out
    // too); if nothing remains there is nothing to commit.
    const { project } = get();
    const editable = entries.filter(({ clipId }) => !trackOfClip(project, clipId)?.locked);
    if (editable.length === 0) return;
    get().execute({
      label: editable.length > 1 ? `Transform ${editable.length} clips` : "Transform clip",
      // One coalesce key across the whole group: a multi-select drag must
      // undo as a single gesture, not one entry per clip.
      coalesceKey: "transform-group",
      apply(draft) {
        for (const { clipId, patch } of editable) {
          const found = findClip(draft, clipId);
          if (!found) continue;
          found.clip.transform = {
            ...DEFAULT_TRANSFORM,
            ...found.clip.transform,
            ...patch,
          };
        }
      },
    });
  },

  setClipFilterPreset(clipId, presetId, intensity) {
    if (trackOfClip(get().project, clipId)?.locked) return;
    filterApplied(presetId === "none" ? null : presetId);
    get().execute({
      label: presetId === "none" ? "Remove filter" : "Apply filter",
      coalesceKey: `filter:${clipId}`,
      apply(draft) {
        const found = findClip(draft, clipId);
        if (!found) return;
        if (presetId === "none") {
          delete found.clip.filterId;
          delete found.clip.filterIntensity;
        } else {
          found.clip.filterId = presetId;
          if (intensity !== undefined) {
            found.clip.filterIntensity = Math.min(1, Math.max(0, intensity));
          }
        }
      },
    });
  },

  setClipFilterIntensity(clipId, intensity) {
    if (trackOfClip(get().project, clipId)?.locked) return;
    get().execute({
      label: "Adjust filter strength",
      coalesceKey: `filter-intensity:${clipId}`,
      apply(draft) {
        const found = findClip(draft, clipId);
        if (!found) return;
        found.clip.filterIntensity = Math.min(1, Math.max(0, intensity));
      },
    });
  },

  upsertTransition(trackId, afterClipId, patch) {
    // `created` distinguishes transition_added from transition_updated.
    const existing = get()
      .project.tracks.find((tr) => tr.id === trackId)
      ?.transitions?.find((tr) => tr.afterClipId === afterClipId);
    transitionSet(patch.type ?? existing?.type, !existing);
    get().execute({
      label: "Set transition",
      coalesceKey: `transition:${trackId}:${afterClipId}`,
      apply(draft) {
        const t = draft.tracks.find((tr) => tr.id === trackId);
        if (!t) return;
        if (!t.transitions) t.transitions = [];
        const current = t.transitions.find((tr) => tr.afterClipId === afterClipId);
        if (current) {
          Object.assign(current, patch);
        } else {
          t.transitions.push({
            id: uid("trans-"),
            afterClipId,
            type: "crossfade",
            durationUs: 500_000,
            ...patch,
          });
        }
      },
    });
  },

  removeTransition(trackId, transitionId) {
    get().execute({
      label: "Remove transition",
      apply(draft) {
        const t = draft.tracks.find((tr) => tr.id === trackId);
        if (!t?.transitions) return;
        t.transitions = t.transitions.filter((tr) => tr.id !== transitionId);
      },
    });
  },

  // -------------------------------------------------------------------------
  // Track management (multi-layer timeline)
  // -------------------------------------------------------------------------

  addTimelineTrack(type) {
    get().execute({
      label: "Add track",
      apply(draft) {
        opAddTrack(draft, type);
      },
    });
  },

  removeTimelineTrack(trackId) {
    if (get().project.tracks.length <= 1) {
      get().showToast("The timeline needs at least one track.");
      return;
    }
    get().execute({
      label: "Remove track",
      apply(draft) {
        opRemoveTrack(draft, trackId);
      },
    });
    get().showToast("Layer removed", undoAction(get));
    if (get().dropTargetTrackId === trackId) set({ dropTargetTrackId: null });
  },

  moveTrackLayer(trackId, direction) {
    get().execute({
      label: direction > 0 ? "Raise layer" : "Lower layer",
      apply(draft) {
        opMoveTrackWithinGroup(draft, trackId, direction);
      },
    });
  },

  renameTrack(trackId, name) {
    // Read-only pre-check: mutating the live project here would corrupt
    // history (the "past" snapshot would already contain the rename).
    const trimmed = name.trim();
    if (!trimmed) return;
    const track = get().project.tracks.find((t) => t.id === trackId);
    if (!track || track.name === trimmed) return;
    get().execute({
      label: "Rename track",
      apply(draft) {
        opRenameTrack(draft, trackId, name);
      },
    });
  },

  toggleTrackMuted(trackId) {
    get().execute({
      label: "Toggle track mute",
      apply(draft) {
        const track = draft.tracks.find((t) => t.id === trackId);
        if (track) track.muted = !track.muted;
      },
    });
  },

  toggleTrackHidden(trackId) {
    get().execute({
      label: "Toggle track visibility",
      apply(draft) {
        const track = draft.tracks.find((t) => t.id === trackId);
        if (track) track.hidden = !track.hidden;
      },
    });
  },

  toggleTrackLocked(trackId) {
    get().execute({
      label: "Toggle track lock",
      apply(draft) {
        const track = draft.tracks.find((t) => t.id === trackId);
        if (track) track.locked = !track.locked;
      },
    });
  },

  moveClipToTrack(clipId, targetTrackId, newStartUs) {
    const { project } = get();
    const sourceTrack = trackOfClip(project, clipId);
    if (!sourceTrack) return;
    const targetTrack = project.tracks.find((t) => t.id === targetTrackId);
    if (!targetTrack) return;
    // A locked lane is impermeable in BOTH directions: nothing moves out of
    // it, and nothing lands in it.
    if (sourceTrack.locked || targetTrack.locked) {
      get().showToast("Unlock the track to move clips in or out of it.");
      return;
    }
    get().execute({
      label: "Move clip to track",
      apply(draft) {
        opMoveClipToTrack(draft, clipId, targetTrackId, newStartUs);
      },
    });
  },

  setDropTargetTrack(trackId) {
    if (get().dropTargetTrackId !== trackId) set({ dropTargetTrackId: trackId });
  },

  setGroupDragDelta(deltaUs) {
    set({ groupDragDeltaUs: deltaUs });
  },

  setPhantomLane(lane) {
    set({ phantomLane: lane });
  },

  setDraggingAsset(assetId) {
    set({ draggingAssetId: assetId });
  },

  toggleTrackCollapsed(trackId) {
    const ids = get().collapsedTrackIds;
    set({
      collapsedTrackIds: ids.includes(trackId)
        ? ids.filter((id) => id !== trackId)
        : [...ids, trackId],
    });
  },

  moveClipToNewTrack(clipId, startUs) {
    const { project } = get();
    const source = findClip(project, clipId);
    if (!source) return;
    if (source.track.locked) {
      get().showToast("Unlock the track to edit its clips.");
      return;
    }
    // Only media lanes stack; a caption or CTA lane has one meaning each.
    const trackType = source.track.type === "audio" ? "audio" : "video";
    if (source.track.type !== "video" && source.track.type !== "audio") return;
    get().execute({
      label: "Move clip to new layer",
      apply(draft) {
        const found = findClip(draft, clipId);
        if (!found) return;
        const target = opAddTrack(draft, trackType);
        opMoveClipToTrack(draft, clipId, target.id, Math.max(0, Math.round(startUs)));
      },
    });
  },

  setTimelineDragPreview(preview) {
    const current = get().timelineDragPreview;
    if (
      current?.clipId === preview?.clipId &&
      current?.sourceTrackId === preview?.sourceTrackId &&
      current?.targetTrackId === preview?.targetTrackId &&
      current?.startUs === preview?.startUs &&
      current?.durationUs === preview?.durationUs &&
      current?.label === preview?.label
    ) return;
    set({ timelineDragPreview: preview });
  },

  toggleSnapping() {
    const next = !get().snapEnabled;
    set({ snapEnabled: next, activeSnapUs: null });
    get().showToast(next ? "Snapping on" : "Snapping off");
  },

  setActiveSnap(us) {
    if (get().activeSnapUs !== us) set({ activeSnapUs: us });
  },

  toggleLoop() {
    const next = !get().loopPlayback;
    set({ loopPlayback: next });
    playbackController.setLoop(next);
  },

  // -------------------------------------------------------------------------
  // Clipboard
  // -------------------------------------------------------------------------

  copySelectedClips() {
    const { project, selectedClipIds } = get();
    if (selectedClipIds.length === 0) return;
    const clipboard = copyClips(project, selectedClipIds);
    if (!clipboard) return;
    set({ clipboard });
    get().showToast(
      clipboard.clips.length > 1
        ? `Copied ${clipboard.clips.length} clips`
        : "Copied clip",
    );
  },

  cutSelectedClips() {
    const { selectedClipIds } = get();
    if (selectedClipIds.length === 0) return;
    const clipboard = copyClips(get().project, selectedClipIds);
    if (!clipboard) return;
    // Set the clipboard BEFORE deleting: if the delete command throws, a cut
    // that lost the clips without capturing them would be unrecoverable.
    set({ clipboard });
    const idSet = new Set(selectedClipIds);
    get().execute({
      label: selectedClipIds.length > 1 ? `Cut ${selectedClipIds.length} clips` : "Cut clip",
      apply(draft) {
        for (const track of draft.tracks) {
          track.clips = track.clips.filter((c) => !idSet.has(c.id));
        }
      },
    });
    set({ selectedClipIds: [], selectedClipId: null });
  },

  pasteClips() {
    const { clipboard, playheadUs, project } = get();
    if (!clipboard) return;
    // Clips copied from lanes that are (now) locked cannot paste back into
    // them — paste targets the source lane first, so a locked source means a
    // locked destination. Skip those clips; paste what remains.
    const lockedSourceIds = new Set(
      project.tracks.filter((t) => t.locked).map((t) => t.id),
    );
    const editableClips = clipboard.clips.filter(
      (c) => !lockedSourceIds.has(c.sourceTrackId),
    );
    if (editableClips.length === 0) {
      get().showToast("Unlock the track to paste into it.");
      return;
    }
    const effective =
      editableClips.length === clipboard.clips.length
        ? clipboard
        : { ...clipboard, clips: editableClips };
    let pasted: string[] = [];
    get().execute({
      label: effective.clips.length > 1 ? `Paste ${effective.clips.length} clips` : "Paste clip",
      apply(draft) {
        pasted = opPasteClips(draft, effective, playheadUs);
      },
    });
    // Selecting the result is what makes paste-then-nudge work without a
    // hunt for where the clips landed.
    if (pasted.length > 0) {
      set({ selectedClipIds: pasted, selectedClipId: pasted[0] });
    }
  },

  duplicateSelectedClips() {
    const { project, selectedClipIds } = get();
    if (selectedClipIds.length === 0) return;
    // Locked lanes are read-only: duplicate what's editable, skip the rest.
    const duplicable = selectedClipIds.filter(
      (id) => !trackOfClip(project, id)?.locked,
    );
    if (duplicable.length === 0) {
      get().showToast("Unlock the track to edit its clips.");
      return;
    }
    const snapshot = copyClips(project, duplicable);
    if (!snapshot) return;
    // A duplicate lands immediately after the original rather than at the
    // playhead — that is what makes it a duplicate and not a paste.
    const anchorUs = Math.max(
      ...snapshot.clips.map((c) => c.offsetUs + c.clip.durationUs),
    );
    const earliest = Math.min(
      ...project.tracks.flatMap((t) =>
        t.clips.filter((c) => duplicable.includes(c.id)).map((c) => c.startUs),
      ),
    );
    let pasted: string[] = [];
    get().execute({
      label: duplicable.length > 1 ? `Duplicate ${duplicable.length} clips` : "Duplicate clip",
      apply(draft) {
        pasted = opPasteClips(draft, snapshot, earliest + anchorUs);
      },
    });
    if (pasted.length > 0) {
      set({ selectedClipIds: pasted, selectedClipId: pasted[0] });
    }
  },

  trimSelectionToSide(keep) {
    const { selectedClipIds, playheadUs, project } = get();
    if (selectedClipIds.length === 0) return;
    // Validate before executing — execute() clears the redo stack, so an
    // op that trims nothing must not reach it. Locked lanes never trim.
    const lockedSelected = selectedClipIds.some(
      (id) => trackOfClip(project, id)?.locked,
    );
    const actionable = selectedClipIds.filter((id) => {
      const found = findClip(project, id);
      if (!found || found.track.locked) return false;
      const offset = playheadUs - found.clip.startUs;
      return offset > 0 && offset < found.clip.durationUs;
    });
    if (actionable.length === 0) {
      get().showToast(
        lockedSelected
          ? "Unlock the track to edit its clips."
          : "Move the playhead inside the selected clip first.",
      );
      return;
    }
    get().execute({
      label: keep === "left" ? "Trim to left of playhead" : "Trim to right of playhead",
      apply(draft) {
        for (const id of actionable) opTrimClipToSide(draft, id, playheadUs, keep);
      },
    });
  },

  // -------------------------------------------------------------------------
  // Captions
  // -------------------------------------------------------------------------

  async generateCaptions(language = "auto") {
    const { project } = get();
    const videoTrack = project.tracks.find((t) => t.type === "video");
    const totalUs = Math.max(projectDurationUs(project), 1);
    if (!videoTrack || videoTrack.clips.length === 0) {
      get().showToast("Add a video to the timeline first.");
      return;
    }

    set({ generatingCaptions: true });
    try {
      // Encode the first video clip's audio to WAV when available so real
      // providers receive audio; mock mode only needs the duration.
      const firstClip = videoTrack.clips[0];
      let blob: Blob | undefined;
      let fileName: string | undefined;
      if (firstClip?.assetId && mediaLibrary.hasFile(firstClip.assetId)) {
        try {
          const wav = await mediaLibrary.extractWavBlob(
            firstClip.assetId,
            firstClip.sourceStartUs ?? 0,
            firstClip.durationUs,
          );
          if (wav) {
            blob = wav.blob;
            fileName = wav.fileName;
          }
        } catch {
          // fall back to duration-only (mock) transcription
        }
      }

      const transcript = await transcriptionProvider.transcribe({
        blob,
        fileName,
        durationUs: Math.min(totalUs, blob ? firstClip.durationUs : totalUs),
        language,
      });

      set({ captionMockNotice: !blob });

      get().execute({
        label: "Generate captions",
        apply(draft) {
          const captionTrack = draft.tracks.find((t) => t.type === "caption");
          if (!captionTrack) return;
          captionTrack.clips = [];
          for (const segment of transcript.segments) {
            if (!segment.text.trim()) continue;
            addClipToTrack(draft, "caption", {
              id: segment.id.startsWith("seg-") ? segment.id : uid("clip-"),
              startUs: segment.startUs,
              durationUs: Math.max(200_000, segment.endUs - segment.startUs),
              caption: {
                text: segment.text,
                // Word timings are CLIP-RELATIVE to the caption clip start.
                words: (segment.words ?? []).map((w) => ({
                  text: w.text,
                  startUs: Math.max(0, w.startUs - segment.startUs),
                  endUs: Math.max(0, w.endUs - segment.startUs),
                })),
              },
            });
          }
        },
      });
      // Surface the result where captions live: the Text tool's Captions
      // section, with nothing selected so the section is what the user sees.
      get().setSelectedClip(null);
      get().setActiveTool("text");
      set({ workspaceOpen: true });
    } catch (err) {
      console.error("[captions] generation failed", err);
      get().showToast("Caption generation failed. Please try again.");
    } finally {
      set({ generatingCaptions: false });
    }
  },

  setCaptionStyle(styleId) {
    get().execute({
      label: "Change caption style",
      apply(draft) {
        if (draft.captionStyles.some((s) => s.id === styleId)) {
          draft.captionStyleId = styleId;
        }
      },
    });
  },

  updateCaptionStyle(patch) {
    get().execute({
      label: "Customize caption style",
      apply(draft) {
        const style = draft.captionStyles.find((s) => s.id === draft.captionStyleId);
        if (style) Object.assign(style, patch);
      },
    });
  },

  // -------------------------------------------------------------------------
  // AI hooks & CTAs
  // -------------------------------------------------------------------------

  addHook(text) {
    textAdded("hook");
    get().execute({
      label: "Add hook",
      apply(draft) {
        const overlay = defaultOverlay(text, 0.5, 0.18, hookTextStyle());
        addClipToTrack(draft, "hook", {
          id: uid("hook-"),
          startUs: 0,
          durationUs: 3_000_000,
          overlay,
        });
      },
    });
  },

  addCta(text) {
    textAdded("cta");
    get().execute({
      label: "Add CTA",
      apply(draft) {
        const durUs = projectDurationUs(draft);
        const ctaDur = 3_000_000;
        const startUs = Math.max(0, durUs - ctaDur);
        const overlay = defaultOverlay(text, 0.5, 0.82, ctaTextStyle());
        addClipToTrack(draft, "cta", {
          id: uid("cta-"),
          startUs,
          durationUs: ctaDur,
          overlay,
        });
      },
    });
  },

  addText(text) {
    textAdded("text");
    const atUs = get().playheadUs;
    get().execute({
      label: "Add text",
      apply(draft) {
        // Unlike a headline (pinned to 0) or a CTA (pinned to the end), plain
        // text has no fixed slot in the story, so it goes where the user is.
        const overlay = defaultOverlay(text, 0.5, 0.5, plainTextStyle());
        addClipToTrack(draft, "text", {
          id: uid("text-"),
          startUs: Math.max(0, Math.round(atUs)),
          durationUs: 3_000_000,
          overlay,
        });
      },
    });
  },

  async generateHooks(input) {
    const transcript = transcriptOf(get().project);
    try {
      const suggestions = await contentProvider.generateHooks({
        transcript,
        count: 5,
        ...input,
      });
      return suggestions;
    } catch (err) {
      console.error("[hooks] failed", err);
      get().showToast("Hook generation failed.");
      return [];
    }
  },

  async generateCTAs(goal, customGoal) {
    const transcript = transcriptOf(get().project);
    try {
      const suggestions = await contentProvider.generateCTAs({
        goal: goal as never,
        customGoal,
        transcript,
        count: 4,
      });
      return suggestions;
    } catch (err) {
      console.error("[cta] failed", err);
      get().showToast("CTA generation failed.");
      return [];
    }
  },

  // -------------------------------------------------------------------------
  // Canvas
  // -------------------------------------------------------------------------

  setAspectRatio(aspect) {
    get().execute({
      label: "Change aspect ratio",
      apply(draft) {
        draft.aspectRatio = aspect;
        const nextCanvas = makeCanvas(aspect, draft.canvas.fps);
        draft.canvas = {
          ...nextCanvas,
          backgroundColor: draft.canvas.backgroundColor || nextCanvas.backgroundColor,
        };
      },
    });
  },

  setCanvasBackground(color) {
    get().execute({
      label: "Change canvas background",
      coalesceKey: "canvas-bg",
      apply(draft) {
        draft.canvas = { ...draft.canvas, backgroundColor: color };
      },
    });
  },

  renameProject(name) {
    // Renaming is a lightweight UI edit — mutate without flooding history.
    history.replace({ ...get().project, name, updatedAt: Date.now() });
    set((s) => ({
      project: history.current,
      projectSummaries: upsertProjectSummary(s.projectSummaries, history.current),
    }));
    scheduleAutosave();
  },
}));

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

async function activateProject(
  id: string,
  set: (partial: Partial<EditorStore> | ((s: EditorStore) => Partial<EditorStore>)) => void,
  get: () => EditorStore,
  options?: { skipSaveOutgoing?: boolean },
): Promise<void> {
  if (get().view === "editor" && get().project.id === id) {
    return;
  }

  playbackController.pause();
  previewAudio.stop();
  if (!options?.skipSaveOutgoing && get().view === "editor") {
    snapshotActiveSession(get());
    await flushAutosave();
  }

  const cached = projectSessions.get(id);
  if (cached) {
    projectSessions.clear();
    projectSessions.set(id, cached);
    history = cached.history;
    const snap = history.snapshot();
    releaseUnreachableAssets();
    set((s) => ({
      view: "editor",
      project: snap.project,
      past: snap.past,
      future: snap.future,
      playheadUs: cached.playheadUs,
      zoom: cached.zoom,
      selectedClipId: cached.selectedClipId,
      selectedClipIds: cached.selectedClipIds,
      collapsedTrackIds: cached.collapsedTrackIds,
      filmstrips: cached.filmstrips,
      waveforms: cached.waveforms,
      toasts: [],
      openProjectIds: [id],
      projectSummaries: upsertProjectSummary(s.projectSummaries, history.current),
    }));
    persistOpenProjectIds([id]);
    void projectRepository.setLastProjectId(id).catch(() => {});
    return;
  }

  const saved = await projectRepository.load(id).catch(() => null);
  if (!saved) return;
  projectSessions.clear();
  await hydrateFromSaved(saved, set);
  releaseUnreachableAssets();
  const activeId = history.current.id;
  set((s) => ({
    view: "editor",
    openProjectIds: [activeId],
    projectSummaries: upsertProjectSummary(s.projectSummaries, history.current),
    toasts: [],
  }));
  persistOpenProjectIds([activeId]);
  void projectRepository.setLastProjectId(activeId).catch(() => {});
}

async function hydrateFromSaved(
  saved: EditorProject,
  set: (partial: Partial<EditorStore>) => void,
): Promise<void> {
  const { assets, filmstrips, waveforms } =
    await mediaLibrary.restoreAssets(saved.mediaAssets);

  const firstThumb =
    saved.thumbnail ??
    Object.values(filmstrips).find((strip) => strip.length > 0)?.[0];
  const restored = migrateWordTimings({
    ...saved,
    mediaAssets: assets,
    ...(firstThumb ? { thumbnail: firstThumb } : {}),
  });
  const session = makeSession(restored, { filmstrips, waveforms });
  projectSessions.set(restored.id, session);
  history = session.history;
  set({
    project: history.current,
    past: [],
    future: [],
    filmstrips,
    waveforms,
    playheadUs: 0,
    zoom: 60,
    selectedClipId: null,
    selectedClipIds: [],
    collapsedTrackIds: [],
  });

  // Decode audio for preview playback.
  for (const asset of assets) {
    if (asset.metadata.hasAudio) void previewAudio.decodeAsset(asset.id);
  }
}

async function enrichAsset(
  asset: MediaAsset,
  set: (partial: Partial<EditorStore> | ((s: EditorStore) => Partial<EditorStore>)) => void,
  get: () => EditorStore,
): Promise<void> {
  try {
    const { filmstrip, waveform } = await mediaLibrary.enrich(asset);
    const patch: Partial<EditorStore> = {
      waveforms: { ...get().waveforms, [asset.id]: waveform },
    };
    if (filmstrip) {
      patch.filmstrips = { ...get().filmstrips, [asset.id]: filmstrip };
      // Stamp the first visual thumbnail onto the project metadata (without
      // pushing onto undo history) so the Projects Home card shows a real frame.
      if (filmstrip[0] && !get().project.thumbnail) {
        const withThumb = { ...get().project, thumbnail: filmstrip[0] };
        history.replace(withThumb);
        patch.project = history.current;
        patch.projectSummaries = upsertProjectSummary(get().projectSummaries, history.current);
        scheduleAutosave();
      }
    }
    set(patch);
  } catch (err) {
    console.warn("[enrich] failed", asset.name, err);
  }
}

/**
 * One-time migration: projects saved before H2 stored caption word timings
 * in ABSOLUTE timeline time. Convert to clip-relative on restore. Heuristic:
 * with the old encoding the first word starts at/after the clip start; with
 * the new encoding it's always < clip.durationUs (and equal when clip
 * starts at 0, where both encodings coincide).
 */
function migrateWordTimings(project: EditorProject): EditorProject {
  for (const track of project.tracks) {
    if (track.type !== "caption") continue;
    for (const clip of track.clips) {
      const cap = clip.caption;
      if (!cap || cap.words.length === 0) continue;
      if (cap.words[0].startUs >= clip.startUs && clip.startUs > 0) {
        cap.words = cap.words.map((w) => ({
          ...w,
          startUs: Math.max(0, w.startUs - clip.startUs),
          endUs: Math.max(0, w.endUs - clip.startUs),
        }));
      }
    }
  }
  return project;
}

function transcriptOf(project: EditorProject): string | undefined {
  const captionTrack = project.tracks.find((t) => t.type === "caption");
  const texts = (captionTrack?.clips ?? [])
    .map((c) => c.caption?.text ?? "")
    .filter(Boolean);
  return texts.length ? texts.join(" ") : undefined;
}

function hookTextStyle(): TextStyle {
  return {
    fontFamily: "'Arial Black', Impact, sans-serif",
    fontSize: 0.055,
    fontWeight: 900,
    color: "#FFE81A",
    strokeColor: "#000000",
    strokeWidth: 8,
    textAlign: "center",
  };
}

function ctaTextStyle(): TextStyle {
  return {
    fontFamily: "'Inter', 'Helvetica Neue', Arial, sans-serif",
    fontSize: 0.042,
    fontWeight: 800,
    color: "#FFFFFF",
    backgroundColor: "#FF2D55E6",
    strokeColor: "#000000",
    strokeWidth: 4,
    textAlign: "center",
  };
}

function plainTextStyle(): TextStyle {
  return {
    fontFamily: "'Inter', 'Helvetica Neue', Arial, sans-serif",
    fontSize: 0.045,
    fontWeight: 700,
    color: "#FFFFFF",
    strokeColor: "#000000",
    strokeWidth: 6,
    textAlign: "center",
  };
}

function defaultOverlay(
  text: string,
  x: number,
  y: number,
  style: TextStyle,
): TextOverlayData {
  return {
    text,
    position: { x, y },
    style,
    animation: "pop-in",
    maxWidth: 0.86,
  };
}

/** Adds an asset clip to the requested track of `trackType`, preferring the
 *  playhead position when it fits without overlapping (next free gap
 *  otherwise). `overrides` lets callers special-case stills. Returns the
 *  placed clip. */
function appendAssetClip(
  draft: EditorProject,
  asset: MediaAsset,
  trackType: "video" | "audio",
  overrides: { durationUs?: number; sourceStartUs?: number; transform?: TimelineClip["transform"] },
  preferredUs = 0,
  trackPreference: "first" | "last" = "last",
): TimelineClip {
  const durationUs = overrides.durationUs ?? asset.metadata.durationUs;
  const matchingTracks = draft.tracks.filter((t) => t.type === trackType);
  const track =
    (trackPreference === "first" ? matchingTracks[0] : matchingTracks.at(-1)) ??
    opAddTrack(draft, trackType);
  // Placement only considers the destination lane. Clips on an overlay lane
  // must not force footage on the main lane to skip ahead in time.
  const startUs = findFreeStartUs(track.clips, preferredUs, durationUs);
  const id = addClipToTrackById(draft, track.id, {
    startUs,
    durationUs,
    sourceStartUs: overrides.sourceStartUs ?? 0,
    // Omitting sourceDurationUs (stills) leaves trimming unbounded.
    sourceDurationUs:
      overrides.durationUs === undefined ? asset.metadata.durationUs : undefined,
    assetId: asset.id,
    transform: overrides.transform,
  });
  // Recover the placed clip for the caller (it lives on the target track).
  const clip = track.clips.find((candidate) => candidate.id === id);
  if (clip) return clip;
  throw new Error("appendAssetClip: placed clip not found");
}
