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
  EditorProject,
  MediaAsset,
  TextOverlayData,
  TextStyle,
} from "../editor/model/types";
import { createEmptyProject, makeCanvas, uid } from "../editor/model/defaults";
import type { EditorCommand } from "../editor/commands";
import { PlaybackController } from "../editor/playback/PlaybackController";
import { CommandHistory } from "../editor/services/commandHistory";
import { mediaLibrary } from "../editor/services/mediaLibrary";
import { previewAudio } from "../editor/services/previewAudio";
import {
  addClipToTrack,
  canMergeCaptions,
  canSplitAt,
  deleteClip as opDeleteClip,
  mergeCaptionClips as opMergeCaptions,
  moveClip as opMoveClip,
  reconcileCaptionWords,
  splitClipAt,
  trimClip as opTrimClip,
} from "../editor/timeline/TimelineOperations";
import { findClip, projectDurationUs } from "../editor/timeline/TimelineEngine";
import { transcriptionProvider } from "../editor/ai/transcription";
import { contentProvider } from "../editor/ai/content";
import { projectRepository } from "../editor/persistence/ProjectRepository";
import { detectCapabilities } from "../media/capability";

export type ActivePanel = "media" | "captions" | "hooks" | "cta" | "settings";

export interface EditorUIState {
  selectedClipId: string | null;
  playheadUs: number;
  zoom: number; // pixels per second on the timeline
  isPlaying: boolean;
  activePanel: ActivePanel;
  isExporting: boolean;
  toastMessage: string | null;
}

export interface EditorStore extends EditorUIState {
  project: EditorProject;
  past: EditorProject[];
  future: EditorProject[];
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

  // --- history ---
  execute(command: EditorCommand): void;
  undo(): void;
  redo(): void;
  canUndo(): boolean;
  canRedo(): boolean;

  // --- ui state ---
  setActivePanel(panel: ActivePanel): void;
  setSelectedClip(clipId: string | null): void;
  setZoom(zoom: number): void;
  showToast(message: string): void;

  // --- playback (driven by PlaybackController) ---
  _setPlayhead(us: number): void;
  _setIsPlaying(playing: boolean): void;

  // --- media ---
  importFiles(files: FileList | File[]): Promise<MediaAsset[]>;
  addAssetToTimeline(assetId: string): void;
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

  // --- captions ---
  generateCaptions(language?: string): Promise<void>;
  setCaptionStyle(styleId: string): void;
  updateCaptionStyle(patch: Partial<CaptionStyle>): void;

  // --- AI overlays ---
  addHook(text: string): void;
  addCta(text: string): void;
  generateHooks(input?: { context?: string }): Promise<string[]>;
  generateCTAs(goal: string, customGoal?: string): Promise<string[]>;

  // --- canvas ---
  setAspectRatio(aspect: AspectRatioId): void;
  renameProject(name: string): void;
}

// ---------------------------------------------------------------------------
// Services (module singletons)
// ---------------------------------------------------------------------------

const history = new CommandHistory(createEmptyProject());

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
});

// ---------------------------------------------------------------------------
// Autosave
// ---------------------------------------------------------------------------

let autosaveTimer: ReturnType<typeof setTimeout> | null = null;

function scheduleAutosave(): void {
  if (autosaveTimer) clearTimeout(autosaveTimer);
  autosaveTimer = setTimeout(async () => {
    const { project } = useEditorStore.getState();
    try {
      await projectRepository.save(project);
    } catch (err) {
      console.warn("[autosave] failed", err);
    }
  }, 900);
}

// ---------------------------------------------------------------------------
// Store
// ---------------------------------------------------------------------------

export const useEditorStore = create<EditorStore>((set, get) => ({
  project: history.current,
  past: [],
  future: [],
  loaded: false,
  browserSupported: true,

  selectedClipId: null,
  playheadUs: 0,
  zoom: 60,
  isPlaying: false,
  activePanel: "media",
  isExporting: false,
  toastMessage: null,

  generatingCaptions: false,
  captionMockNotice: false,
  filmstrips: {},
  waveforms: {},

  async initialize() {
    try {
      const lastId = await projectRepository.getLastProjectId();
      if (lastId) {
        const saved = await projectRepository.load(lastId);
        if (saved) {
          await hydrateFromSaved(saved, set);
          set({ loaded: true, browserSupported: detectCapabilities().webCodecs });
          return;
        }
      }
    } catch (err) {
      console.warn("[init] restore failed", err);
    }
    set({ loaded: true, browserSupported: detectCapabilities().webCodecs });
  },

  async loadProject(id) {
    const saved = await projectRepository.load(id);
    if (!saved) return;
    await hydrateFromSaved(saved, set);
  },

  resetToNewProject() {
    history.reset(createEmptyProject());
    set({
      project: history.current,
      past: [],
      future: [],
      playheadUs: 0,
      selectedClipId: null,
    });
    previewAudio.stop();
    scheduleAutosave();
  },

  replaceProject(project) {
    // Keep the history service and store state in lockstep — never let them
    // desync (the history service is the source of truth for execute/undo).
    history.reset(project);
    set({
      project: history.current,
      past: [],
      future: [],
      playheadUs: 0,
      selectedClipId: null,
    });
  },

  execute(command) {
    // NOTE: media blobs are persisted on import/removal ONLY (mediaLibrary),
    // never here — persisting source files on every keystroke was a 2GB-per-
    // -10-keystrokes IndexedDB write amplification bug.
    set(history.execute(command));
    scheduleAutosave();
  },

  undo() {
    const snapshot = history.undo();
    if (snapshot) set(snapshot);
    scheduleAutosave();
  },

  redo() {
    const snapshot = history.redo();
    if (snapshot) set(snapshot);
    scheduleAutosave();
  },

  canUndo: () => history.undoDepth > 0,
  canRedo: () => history.redoDepth > 0,

  setActivePanel: (panel) => set({ activePanel: panel }),
  setSelectedClip: (clipId) => set({ selectedClipId: clipId }),
  setZoom: (zoom) => set({ zoom: Math.min(300, Math.max(12, zoom)) }),
  showToast(message) {
    set({ toastMessage: message });
    setTimeout(() => {
      if (get().toastMessage === message) set({ toastMessage: null });
    }, 3200);
  },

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
        /\.(mp4|webm|mov|m4v|mp3|wav|m4a|aac|ogg)$/i.test(f.name),
    );
    const imported: MediaAsset[] = [];
    for (const file of files) {
      try {
        const asset = await mediaLibrary.importFile(file);
        imported.push(asset);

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
        // Background enrichment: filmstrip + waveform.
        void enrichAsset(asset, set, get);
      } catch (err) {
        console.error("[import] failed", file.name, err);
        get().showToast(
          err instanceof Error ? err.message : `Couldn't import ${file.name}`,
        );
      }
    }
    return imported;
  },

  addAssetToTimeline(assetId) {
    const { project } = get();
    const asset = project.mediaAssets.find((a) => a.id === assetId);
    if (!asset) return;
    const isAudio = asset.type === "audio";
    get().execute({
      label: "Add clip",
      apply(draft) {
        const trackType = isAudio ? "audio" : "video";
        const startUs = draft.tracks
          .filter((t) => t.type === trackType)
          .flatMap((t) => t.clips)
          .reduce((max, c) => Math.max(max, c.startUs + c.durationUs), 0);
        addClipToTrack(draft, trackType, {
          startUs,
          durationUs: asset.metadata.durationUs,
          sourceStartUs: 0,
          sourceDurationUs: asset.metadata.durationUs,
          assetId: asset.id,
        });
      },
    });
  },

  removeAsset(assetId) {
    get().execute({
      label: "Remove asset",
      apply(draft) {
        draft.mediaAssets = draft.mediaAssets.filter((a) => a.id !== assetId);
        for (const track of draft.tracks) {
          track.clips = track.clips.filter((c) => c.assetId !== assetId);
        }
      },
    });
    mediaLibrary.remove(assetId);
    previewAudio.forgetAsset(assetId);
  },

  // -------------------------------------------------------------------------
  // Timeline operations
  // -------------------------------------------------------------------------

  splitSelectedAtPlayhead() {
    const { selectedClipId, playheadUs, project } = get();
    if (!selectedClipId) return;
    // H3: validate BEFORE executing — execute() clears the redo stack, so
    // the old execute-then-undo rollback destroyed redo history on failure.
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
  },

  deleteClipById(clipId) {
    get().execute({
      label: "Delete clip",
      apply(draft) {
        opDeleteClip(draft, clipId);
      },
    });
    if (get().selectedClipId === clipId) set({ selectedClipId: null });
  },

  moveClip(clipId, newStartUs) {
    get().execute({
      label: "Move clip",
      apply(draft) {
        opMoveClip(draft, clipId, newStartUs);
      },
    });
  },

  trimClip(clipId, opts) {
    get().execute({
      label: "Trim clip",
      apply(draft) {
        opTrimClip(draft, clipId, opts);
      },
    });
  },

  mergeSelectedCaptions(clipAId, clipBId) {
    if (!canMergeCaptions(get().project, clipAId, clipBId)) return;
    get().execute({
      label: "Merge captions",
      apply(draft) {
        opMergeCaptions(draft, clipAId, clipBId);
      },
    });
  },

  updateCaptionText(clipId, text) {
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
    get().execute({
      label: "Adjust clip volume",
      apply(draft) {
        const found = findClip(draft, clipId);
        // Clamp rather than trust the caller: gain reaches the Web Audio graph
        // and the export mixer, where a negative value inverts phase.
        if (found) found.clip.gain = Math.max(0, Math.min(2, gain));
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
      get().setActivePanel("captions");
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
        draft.canvas = { ...draft.canvas, ...makeCanvas(aspect, draft.canvas.fps) };
      },
    });
  },

  renameProject(name) {
    // Renaming is a lightweight UI edit — mutate without flooding history.
    history.replace({ ...get().project, name, updatedAt: Date.now() });
    set({ project: history.current });
    scheduleAutosave();
  },
}));

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

async function hydrateFromSaved(
  saved: EditorProject,
  set: (partial: Partial<EditorStore>) => void,
): Promise<void> {
  const { assets, filmstrips, waveforms } =
    await mediaLibrary.restoreAssets(saved.mediaAssets);

  const restored = migrateWordTimings({ ...saved, mediaAssets: assets });
  history.reset(restored);
  set({
    project: history.current,
    past: [],
    future: [],
    filmstrips,
    waveforms,
    playheadUs: 0,
    selectedClipId: null,
  });

  // Decode audio for preview playback.
  for (const asset of assets) {
    if (asset.metadata.hasAudio) void previewAudio.decodeAsset(asset.id);
  }
}

async function enrichAsset(
  asset: MediaAsset,
  set: (partial: Partial<EditorStore>) => void,
  get: () => EditorStore,
): Promise<void> {
  try {
    const { filmstrip, waveform } = await mediaLibrary.enrich(asset);
    const patch: Partial<EditorStore> = {
      waveforms: { ...get().waveforms, [asset.id]: waveform },
    };
    if (filmstrip) {
      patch.filmstrips = { ...get().filmstrips, [asset.id]: filmstrip };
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
