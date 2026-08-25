/**
 * Editor store (Zustand).
 *
 * - Persistent editing data lives in `project` (saved via ProjectRepository).
 * - Transient interaction state lives at the top level (selection, playhead…).
 * - All mutations go through `execute()` which clones the project, applies the
 *   command, and pushes history — enabling command-based undo/redo.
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
import { MediaEngine } from "../media/MediaEngine";
import {
  addClipToTrack,
  deleteClip as opDeleteClip,
  mergeCaptionClips as opMergeCaptions,
  moveClip as opMoveClip,
  splitClipAt,
  trimClip as opTrimClip,
} from "../editor/timeline/TimelineOperations";
import { findClip, projectDurationUs } from "../editor/timeline/TimelineEngine";
import { transcriptionProvider } from "../editor/ai/transcription";
import { contentProvider } from "../editor/ai/content";
import { projectRepository } from "../editor/persistence/ProjectRepository";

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
  aiMockNotice: boolean;

  // --- lifecycle ---
  initialize(): Promise<void>;
  loadProject(id: string): Promise<void>;
  resetToNewProject(): void;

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

// Registry of File objects by asset id (not part of persisted project).
const mediaFileRegistry = new Map<string, File>();

export function getFileForAsset(assetId: string): File | undefined {
  return mediaFileRegistry.get(assetId);
}

// ---------------------------------------------------------------------------
// Playback controller singleton
// ---------------------------------------------------------------------------

export const playbackController = new PlaybackController({
  getPlayheadUs: () => useEditorStore.getState().playheadUs,
  setPlayheadUs: (us) => useEditorStore.getState()._setPlayhead(us),
  getDurationUs: () => projectDurationUs(useEditorStore.getState().project),
  getFps: () => useEditorStore.getState().project.canvas.fps,
  onPlaybackFrame: () => {
    /* preview component subscribes to playheadUs changes */
  },
  setIsPlaying: (p) => useEditorStore.getState()._setIsPlaying(p),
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

/**
 * Writes one asset's source file to IndexedDB. Called on import only — never
 * from the mutation path, where it would rewrite every source video on every
 * keystroke.
 */
function persistMediaAsset(asset: MediaAsset): void {
  const file = mediaFileRegistry.get(asset.id);
  if (!file) return;
  void import("../editor/persistence/ProjectRepository").then(({ mediaRepository }) =>
    mediaRepository.putMedia({ asset, file }).catch(() => {}),
  );
}

function forgetMediaAsset(assetId: string): void {
  void import("../editor/persistence/ProjectRepository").then(({ mediaRepository }) =>
    mediaRepository.deleteMedia(assetId).catch(() => {}),
  );
}

/** Consecutive same-key commands collapse into one history entry. */
const COALESCE_WINDOW_MS = 700;
let lastCoalesceKey: string | undefined;
let lastCommitAtMs = 0;

function resetCoalescing(): void {
  lastCoalesceKey = undefined;
  lastCommitAtMs = 0;
}

// ---------------------------------------------------------------------------
// Store
// ---------------------------------------------------------------------------

const initialProject = createEmptyProject();

export const useEditorStore = create<EditorStore>((set, get) => ({
  project: initialProject,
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
  aiMockNotice: false,
  filmstrips: {},
  waveforms: {},

  async initialize() {
    try {
      const lastId = await projectRepository.getLastProjectId();
      if (lastId) {
        const saved = await projectRepository.load(lastId);
        if (saved) {
          await hydrateFromSaved(saved, set);
          set({ loaded: true, browserSupported: detectSupport() });
          return;
        }
      }
    } catch (err) {
      console.warn("[init] restore failed", err);
    }
    set({ loaded: true, browserSupported: detectSupport() });
  },

  async loadProject(id) {
    const saved = await projectRepository.load(id);
    if (!saved) return;
    await hydrateFromSaved(saved, set);
  },

  resetToNewProject() {
    set({
      project: createEmptyProject(),
      past: [],
      future: [],
      playheadUs: 0,
      selectedClipId: null,
    });
    scheduleAutosave();
  },

  execute(command) {
    const { project, past } = get();
    const draft = structuredClone(project) as EditorProject;
    // A command that returns false is rejected outright: the draft is dropped
    // and history is untouched, so a no-op can never disturb undo or redo.
    if (command.apply(draft) === false) return;
    draft.updatedAt = Date.now();

    const now = Date.now();
    const coalesce =
      command.coalesceKey !== undefined &&
      command.coalesceKey === lastCoalesceKey &&
      now - lastCommitAtMs < COALESCE_WINDOW_MS;
    lastCoalesceKey = command.coalesceKey;
    lastCommitAtMs = now;

    set({
      project: draft,
      past: coalesce ? past : [...past.slice(-49), project],
      future: [],
    });
    scheduleAutosave();
  },

  undo() {
    const { past, project, future } = get();
    if (past.length === 0) return;
    resetCoalescing();
    const previous = past[past.length - 1];
    set({
      project: previous,
      past: past.slice(0, -1),
      future: [project, ...future.slice(0, 49)],
    });
    scheduleAutosave();
  },

  redo() {
    const { future, project, past } = get();
    if (future.length === 0) return;
    resetCoalescing();
    const next = future[0];
    set({
      project: next,
      future: future.slice(1),
      past: [...past, project],
    });
    scheduleAutosave();
  },

  canUndo: () => get().past.length > 0,
  canRedo: () => get().future.length > 0,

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
  _setIsPlaying: (playing) => set({ isPlaying: playing }),

  // -------------------------------------------------------------------------
  // Media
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
        const asset = await MediaEngine.importFile(file);
        mediaFileRegistry.set(asset.id, file);
        imported.push(asset);

        get().execute({
          label: `Import ${file.name}`,
          apply(draft) {
            draft.mediaAssets.push(asset);
          },
        });
        persistMediaAsset(asset);

        // Background enrichment: filmstrip + waveform.
        void enrichAsset(asset, file, set, get);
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
    get().execute({
      label: "Add clip",
      apply(draft) {
        const startUs =
          draft.tracks
            .filter((t) => t.type === "video")
            .flatMap((t) => t.clips)
            .reduce((max, c) => Math.max(max, c.startUs + c.durationUs), 0);
        addClipToTrack(draft, "video", {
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
    mediaFileRegistry.delete(assetId);
    forgetMediaAsset(assetId);
    MediaEngine.destroySession(assetId);
  },

  // -------------------------------------------------------------------------
  // Timeline operations
  // -------------------------------------------------------------------------

  splitSelectedAtPlayhead() {
    const { selectedClipId, playheadUs } = get();
    if (!selectedClipId) {
      get().showToast("Select a clip to split.");
      return;
    }
    let ok = false;
    get().execute({
      label: "Split clip",
      apply(draft) {
        ok = !!splitClipAt(draft, selectedClipId, playheadUs);
        return ok;
      },
    });
    if (!ok) get().showToast("Move the playhead inside the clip to split it.");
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
      coalesceKey: `move:${clipId}`,
      apply(draft) {
        opMoveClip(draft, clipId, newStartUs);
      },
    });
  },

  trimClip(clipId, opts) {
    get().execute({
      label: "Trim clip",
      coalesceKey: `trim:${clipId}`,
      apply(draft) {
        opTrimClip(draft, clipId, opts);
      },
    });
  },

  mergeSelectedCaptions(clipAId, clipBId) {
    let ok = false;
    get().execute({
      label: "Merge captions",
      apply(draft) {
        ok = opMergeCaptions(draft, clipAId, clipBId);
        return ok;
      },
    });
    if (!ok) get().showToast("Captions must be adjacent on the same track to merge.");
  },

  updateCaptionText(clipId, text) {
    get().execute({
      label: "Edit caption",
      coalesceKey: `caption-text:${clipId}`,
      apply(draft) {
        const found = findClip(draft, clipId);
        if (found?.clip.caption) found.clip.caption.text = text;
      },
    });
  },

  updateOverlay(clipId, patch) {
    get().execute({
      label: "Edit overlay",
      coalesceKey: `overlay:${clipId}:${Object.keys(patch).join(",")}`,
      apply(draft) {
        const found = findClip(draft, clipId);
        if (found?.clip.overlay) Object.assign(found.clip.overlay, patch);
      },
    });
  },

  updateOverlayStyle(clipId, patch) {
    get().execute({
      label: "Style overlay",
      coalesceKey: `overlay-style:${clipId}:${Object.keys(patch).join(",")}`,
      apply(draft) {
        const found = findClip(draft, clipId);
        if (found?.clip.overlay) Object.assign(found.clip.overlay.style, patch);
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
      if (firstClip?.assetId && getFileForAsset(firstClip.assetId)) {
        try {
          const wav = await extractWav(firstClip.assetId, firstClip.sourceStartUs ?? 0, firstClip.durationUs);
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
                words: (segment.words ?? []).map((w) => ({ ...w })),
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
      coalesceKey: `caption-style:${Object.keys(patch).join(",")}`,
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
        draft.ctaOverlayIds = [];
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
      set({ aiMockNotice: true });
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
      set({ aiMockNotice: true });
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
    const project = get().project;
    set({
      project: { ...project, name, updatedAt: Date.now() },
    });
    scheduleAutosave();
  },
}));

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function detectSupport(): boolean {
  return typeof window !== "undefined" && "VideoDecoder" in window && "VideoEncoder" in window;
}

async function hydrateFromSaved(
  saved: EditorProject,
  set: (partial: Partial<EditorStore>) => void,
): Promise<void> {
  // Restore media files + regenerate filmstrips/waveforms.
  const { mediaRepository } = await import("../editor/persistence/ProjectRepository");
  const filmstrips: Record<string, string[]> = {};
  const waveforms: Record<string, Float32Array> = {};
  const mediaAssets: MediaAsset[] = [];

  for (const asset of saved.mediaAssets) {
    const stored = await mediaRepository.getMedia(asset.id).catch(() => null);
    if (!stored) continue;
    const file = new File([stored.file], asset.name, { type: asset.mimeType });
    mediaFileRegistry.set(asset.id, file);
    try {
      await MediaEngine.createSession(asset.id, file);
    } catch {
      continue; // skip undecodable restored assets
    }
    mediaAssets.push(stored.asset);
    if (asset.type === "video") {
      filmstrips[asset.id] = await MediaEngine.generateFilmstrip(asset.id, 8);
    }
    waveforms[asset.id] = await MediaEngine.computeWaveform(asset.id, 600);
  }

  set({
    project: { ...saved, mediaAssets },
    past: [],
    future: [],
    filmstrips,
    waveforms,
    playheadUs: 0,
    selectedClipId: null,
  });
}

async function enrichAsset(
  asset: MediaAsset,
  _file: File,
  set: (partial: Partial<EditorStore>) => void,
  get: () => EditorStore,
): Promise<void> {
  try {
    if (asset.type === "video") {
      const thumbs = await MediaEngine.generateFilmstrip(asset.id, 8);
      set({ filmstrips: { ...get().filmstrips, [asset.id]: thumbs } });
    }
    const peaks = await MediaEngine.computeWaveform(asset.id, 600);
    set({ waveforms: { ...get().waveforms, [asset.id]: peaks } });
  } catch (err) {
    console.warn("[enrich] failed", asset.name, err);
  }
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

/** Decodes an asset's audio over a range into a WAV blob (for providers). */
async function extractWav(
  assetId: string,
  sourceStartUs: number,
  durationUs: number,
): Promise<{ blob: Blob; fileName: string } | null> {
  const session = MediaEngine.getSession(assetId);
  if (!session.audioBufferSink) return null;

  const startSec = sourceStartUs / 1e6;
  const endSec = startSec + durationUs / 1e6;
  const chunks: Array<AudioBuffer> = [];
  let sampleRate = 48_000;
  let channels = 1;
  for await (const wrapped of session.audioBufferSink.buffers(startSec, endSec)) {
    sampleRate = wrapped.buffer.sampleRate;
    channels = wrapped.buffer.numberOfChannels;
    chunks.push(wrapped.buffer);
  }
  if (chunks.length === 0) return null;
  const totalFrames = chunks.reduce((n, b) => n + b.length, 0);
  const pcm = new Float32Array(totalFrames * channels);
  let offset = 0;
  for (const buf of chunks) {
    for (let c = 0; c < channels; c++) {
      const src = buf.getChannelData(Math.min(c, buf.numberOfChannels - 1));
      for (let i = 0; i < buf.length; i++) {
        pcm[(offset + i) * channels + c] = src[i];
      }
    }
    offset += buf.length;
  }
  const blob = encodeWav(pcm, sampleRate, channels);
  return { blob, fileName: "timeline-audio.wav" };
}

function encodeWav(samples: Float32Array, sampleRate: number, channels: number): Blob {
  const bytesPerSample = 2;
  const dataSize = samples.length * bytesPerSample;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);
  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
  };
  writeStr(0, "RIFF");
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, "WAVE");
  writeStr(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, channels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * channels * bytesPerSample, true);
  view.setUint16(32, channels * bytesPerSample, true);
  view.setUint16(34, 16, true);
  writeStr(36, "data");
  view.setUint32(40, dataSize, true);
  let ptr = 44;
  for (let i = 0; i < samples.length; i++, ptr += 2) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(ptr, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return new Blob([buffer], { type: "audio/wav" });
}
