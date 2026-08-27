/**
 * Export worker — renders the edited project frame-by-frame, encodes it with
 * WebCodecs and muxes to MP4/WebM via mediabunny. Keeps the UI thread free.
 *
 * Messages in:
 *   { type: "export", project, files: Record<assetId, File>, settings, audio }
 *
 * `audio` is pre-mixed planar PCM produced on the main thread: Web Audio
 * (OfflineAudioContext / AudioContext / the AudioBuffer constructor) is not
 * available in Worker scope, so decoding and mixing cannot happen here.
 *   { type: "cancel" }
 * Messages out:
 *   { type: "format", label }
 *   { type: "progress", phase, frameIndex?, totalFrames?, ratio }
 *   { type: "done", blob, mimeType, extension, label }
 *   { type: "error", message, code? }
 */
import {
  ALL_FORMATS,
  AudioSample,
  AudioSampleSource,
  BlobSource,
  BufferTarget,
  Input,
  Mp4OutputFormat,
  Output,
  QUALITY_HIGH,
  QUALITY_MEDIUM,
  VideoSample,
  VideoSampleSink,
  VideoSampleSource,
  WebMOutputFormat,
} from "mediabunny";
import type {
  EditorProject,
  TimelineClip,
} from "../editor/model/types";
import { projectDurationUs } from "../editor/timeline/TimelineEngine";
import { renderProject } from "../render/Compositor";
import { findExportFormat } from "../media/export/codecStrategy";
import { SequentialFrameReader } from "../media/SequentialFrameReader";
import { chunkPlanarAudio, type PlanarAudio } from "../media/audioMix";

interface ExportSettings {
  width: number;
  height: number;
  fps: number;
  quality: "standard" | "high";
}

let cancelled = false;

self.onmessage = async (ev: MessageEvent) => {
  const msg = ev.data;
  if (msg.type === "cancel") {
    cancelled = true;
    return;
  }
  if (msg.type !== "export") return;
  cancelled = false;

  const { project, files, settings, audio } = msg as {
    project: EditorProject;
    files: Record<string, File>;
    settings: ExportSettings;
    audio: PlanarAudio | null;
  };

  try {
    await runExport(project, files, settings, audio);
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Unknown export error";
    if (!cancelled) {
      self.postMessage({ type: "error", message });
    } else {
      self.postMessage({ type: "error", message: "EXPORT_CANCELLED", code: "EXPORT_CANCELLED" });
    }
  }
};

// ---------------------------------------------------------------------------
// Per-asset decode session inside the worker
// ---------------------------------------------------------------------------

class WorkerAssetSession {
  input: Input | null;
  videoSink: VideoSampleSink | null = null;
  /** Still-image assets: one decoded bitmap, cloned per frame (the compositor
   *  closes every resolved frame in export). */
  imageBitmap: ImageBitmap | null = null;
  private reader: SequentialFrameReader | null = null;

  constructor(input: Input | null) {
    this.input = input;
  }

  closeIterator(): void {
    this.reader?.close();
    this.reader = null;
  }

  async readFrame(sourceTimeUs: number): Promise<ImageBitmap | null> {
    if (this.imageBitmap) return createImageBitmap(this.imageBitmap);
    if (!this.videoSink) return null;
    if (!this.reader) {
      this.reader = new SequentialFrameReader(this.videoSink);
    }
    // Evicted buffer frames aren't needed in export (frames are requested
    // once, in order) — close them immediately. The returned clone is closed
    // by the caller after drawing.
    return this.reader.readAt(
      sourceTimeUs,
      (_tsUs, bmp) => bmp.close(),
      (t) => this.decodeExact(t),
    );
  }

  private async decodeExact(sourceTimeUs: number): Promise<ImageBitmap | null> {
    if (!this.videoSink) return null;
    const sample = await this.videoSink.getSample(sourceTimeUs / 1_000_000);
    if (!sample) return null;
    try {
      const src = sample.toCanvasImageSource();
      try {
        return await createImageBitmap(src as ImageBitmapSource);
      } finally {
        if (typeof VideoFrame !== "undefined" && src instanceof VideoFrame) src.close();
      }
    } finally {
      sample.close();
    }
  }
}

// ---------------------------------------------------------------------------
// Export pipeline
// ---------------------------------------------------------------------------

async function runExport(
  project: EditorProject,
  files: Record<string, File>,
  settings: ExportSettings,
  audio: PlanarAudio | null,
): Promise<void> {
  const durationUs = projectDurationUs(project);
  if (durationUs <= 0) throw new Error("Nothing to export — the timeline is empty.");

  // Determine which assets actually carry audio on the timeline.
  const videoClips = collectTimelineVideoClips(project);
  const usedAssetIds = [...new Set(videoClips.map((c) => c.assetId).filter(Boolean))] as string[];
  if (usedAssetIds.length === 0) throw new Error("No video clips to export.");

  // Open decode sessions. Video/image assets both end up here; still images
  // bypass the demuxer with a single cached bitmap.
  const sessions = new Map<string, WorkerAssetSession>();
  for (const assetId of usedAssetIds) {
    const file = files[assetId];
    if (!file) continue;
    if (file.type.startsWith("image/") || /\.(jpe?g|png|webp|gif|avif|bmp)$/i.test(file.name)) {
      const session = new WorkerAssetSession(null);
      session.imageBitmap = await createImageBitmap(file);
      sessions.set(assetId, session);
      continue;
    }
    const input = new Input({ formats: ALL_FORMATS, source: new BlobSource(file) });
    const session = new WorkerAssetSession(input);
    const vTrack = await input.getPrimaryVideoTrack().catch(() => null);
    session.videoSink = vTrack ? new VideoSampleSink(vTrack) : null;
    sessions.set(assetId, session);
  }

  // --- Audio as a first-class timeline pass ---
  // Clips on BOTH video tracks (embedded audio) and audio tracks were already
  // collected, decoded and mixed — with overlaps and per-clip gain — on the
  // main thread. What arrives here is finished PCM, ready to encode.
  const timelineHasAudio = !!audio && audio.length > 0;

  // Resolve export format via codec strategy.
  const format = await findExportFormat({
    width: settings.width,
    height: settings.height,
    fps: settings.fps,
    quality: settings.quality,
    hasAudio: timelineHasAudio,
  });
  self.postMessage({ type: "format", label: format.label });

  // Compose onto an OffscreenCanvas at export resolution.
  const canvas = new OffscreenCanvas(format.width, format.height);
  const ctx = canvas.getContext("2d", { alpha: false })!;
  const exportProject: EditorProject = {
    ...project,
    canvas: { ...project.canvas, width: format.width, height: format.height },
  };

  // Set up muxing output.
  const target = new BufferTarget();
  const outputFormat =
    format.container === "mp4"
      ? new Mp4OutputFormat({ fastStart: "in-memory" })
      : new WebMOutputFormat();
  const output = new Output({ format: outputFormat, target });

  const videoSource = new VideoSampleSource({
    codec: format.videoCodec,
    quality: settings.quality === "high" ? QUALITY_HIGH : QUALITY_MEDIUM,
    keyFrameInterval: 2,
  });
  output.addVideoTrack(videoSource, {
    frameRate: settings.fps,
  });

  // AudioSampleSource rather than AudioBufferSource: the latter takes
  // `AudioBuffer`, whose constructor does not exist in a worker.
  let audioSource: AudioSampleSource | null = null;
  if (timelineHasAudio && format.hasAudio) {
    audioSource = new AudioSampleSource({
      codec: format.audioCodec,
      bitrate: 128_000,
    });
    output.addAudioTrack(audioSource);
  }

  await output.start();

  // --- Frame scheduler: deterministic timestamps ---
  const frameDurationUs = Math.round(1_000_000 / settings.fps);
  const totalFrames = Math.max(1, Math.ceil(durationUs / frameDurationUs));

  const resolveFrame = (
    assetId: string,
    sourceTimeUs: number,
  ): Promise<ImageBitmap | null> => {
    const s = sessions.get(assetId);
    if (!s) return Promise.resolve(null);
    return s.readFrame(sourceTimeUs);
  };

  for (let i = 0; i < totalFrames; i++) {
    if (cancelled) {
      await safeCancel(output);
      postCancelled();
      cleanup(sessions);
      return;
    }
    const tsUs = i * frameDurationUs;
    await renderProject(ctx, exportProject, tsUs, {
      resolveFrame,
      // C3: the worker has no bitmap cache — without this, every composited
      // frame leaks a full-resolution decoded bitmap for the whole export.
      releaseFrame: (bitmap) => bitmap.close(),
    });

    const sample = new VideoSample(canvas, {
      timestamp: tsUs / 1_000_000,
      duration: frameDurationUs / 1_000_000,
    });
    await videoSource.add(sample);
    sample.close();

    if (i % 5 === 0 || i === totalFrames - 1) {
      self.postMessage({
        type: "progress",
        phase: "video",
        frameIndex: i + 1,
        totalFrames,
        ratio: ((i + 1) / totalFrames) * 0.85,
      });
      // Yield so cancel messages are processed promptly.
      await new Promise((r) => setTimeout(r, 0));
    }
  }

  // --- Audio pass: encode the pre-mixed timeline PCM ---
  if (audioSource && audio) {
    const chunkSeconds = 0.5;
    let chunkIndex = 0;
    const totalChunks = Math.max(
      1,
      Math.ceil(audio.length / audio.sampleRate / chunkSeconds),
    );
    for (const chunk of chunkPlanarAudio(audio, chunkSeconds)) {
      if (cancelled) {
        await safeCancel(output);
        postCancelled();
        cleanup(sessions);
        return;
      }
      const sample = new AudioSample({
        data: chunk.data,
        format: "f32-planar",
        numberOfChannels: audio.numberOfChannels,
        sampleRate: audio.sampleRate,
        timestamp: chunk.timestamp,
      });
      await audioSource.add(sample);
      sample.close();
      chunkIndex++;
      self.postMessage({
        type: "progress",
        phase: "audio",
        ratio: 0.85 + Math.min(0.14, (chunkIndex / totalChunks) * 0.14),
      });
    }
  }

  await output.finalize();

  if (cancelled) {
    postCancelled();
    cleanup(sessions);
    return;
  }

  const buffer = target.buffer!;
  const blob = new Blob([buffer], {
    type:
      format.container === "mp4"
        ? "video/mp4"
        : "video/webm",
  });
  self.postMessage({
    type: "done",
    blob,
    mimeType: blob.type,
    extension: format.container,
    label: format.label,
  });
  cleanup(sessions);
}

function postCancelled(): void {
  self.postMessage({ type: "cancelled" });
}

async function safeCancel(output: Output): Promise<void> {
  try {
    await output.cancel();
  } catch {
    // ignore
  }
}

function cleanup(sessions: Map<string, WorkerAssetSession>): void {
  for (const s of sessions.values()) {
    s.closeIterator();
    s.imageBitmap?.close();
  }
  sessions.clear();
}


/** Video-track clips in timeline order (for the sequential audio pass). */
function collectTimelineVideoClips(project: EditorProject): Array<TimelineClip & { assetId: string }> {
  const clips: Array<TimelineClip & { assetId: string }> = [];
  for (const track of project.tracks) {
    if (track.type !== "video") continue;
    for (const clip of track.clips) {
      if (clip.assetId) clips.push(clip as TimelineClip & { assetId: string });
    }
  }
  return clips.sort((a, b) => a.startUs - b.startUs);
}
