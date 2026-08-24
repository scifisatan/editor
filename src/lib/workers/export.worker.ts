/**
 * Export worker — renders the edited project frame-by-frame, encodes it with
 * WebCodecs and muxes to MP4/WebM via mediabunny. Keeps the UI thread free.
 *
 * Messages in:
 *   { type: "export", project, files: Record<assetId, File>, settings }
 *   { type: "cancel" }
 * Messages out:
 *   { type: "format", label }
 *   { type: "progress", phase, frameIndex?, totalFrames?, ratio }
 *   { type: "done", blob, mimeType, extension, label }
 *   { type: "error", message, code? }
 */
import {
  ALL_FORMATS,
  AudioBufferSink,
  AudioBufferSource,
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

  const { project, files, settings } = msg as {
    project: EditorProject;
    files: Record<string, File>;
    settings: ExportSettings;
  };

  try {
    await runExport(project, files, settings);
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
  input: Input;
  videoSink: VideoSampleSink | null = null;
  audioTrack: AudioBufferSink | null = null;
  private reader: SequentialFrameReader | null = null;

  constructor(input: Input) {
    this.input = input;
  }

  closeIterator(): void {
    this.reader?.close();
    this.reader = null;
  }

  async readFrame(sourceTimeUs: number): Promise<ImageBitmap | null> {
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
): Promise<void> {
  const durationUs = projectDurationUs(project);
  if (durationUs <= 0) throw new Error("Nothing to export — the timeline is empty.");

  // Determine which assets actually carry audio on the timeline.
  const videoClips = collectTimelineVideoClips(project);
  const usedAssetIds = [...new Set(videoClips.map((c) => c.assetId).filter(Boolean))] as string[];
  if (usedAssetIds.length === 0) throw new Error("No video clips to export.");

  // Open decode sessions.
  const sessions = new Map<string, WorkerAssetSession>();
  let hasAudio = false;
  for (const assetId of usedAssetIds) {
    const file = files[assetId];
    if (!file) continue;
    const input = new Input({ formats: ALL_FORMATS, source: new BlobSource(file) });
    const session = new WorkerAssetSession(input);
    const vTrack = await input.getPrimaryVideoTrack().catch(() => null);
    session.videoSink = vTrack ? new VideoSampleSink(vTrack) : null;
    const aTrack = await input.getPrimaryAudioTrack().catch(() => null);
    session.audioTrack = aTrack ? new AudioBufferSink(aTrack) : null;
    sessions.set(assetId, session);
    if (session.audioTrack) hasAudio = true;
  }

  // Resolve export format via codec strategy.
  const format = await findExportFormat({
    width: settings.width,
    height: settings.height,
    fps: settings.fps,
    quality: settings.quality,
    hasAudio,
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

  let audioSource: AudioBufferSource | null = null;
  if (hasAudio && format.hasAudio) {
    audioSource = new AudioBufferSource({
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
    await renderProject(ctx, exportProject, tsUs, { resolveFrame });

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

  // --- Audio pass ---
  if (audioSource) {
    let fedUs = 0;
    for (const clip of videoClips) {
      if (cancelled) {
        await safeCancel(output);
        postCancelled();
        cleanup(sessions);
        return;
      }
      const session = clip.assetId ? sessions.get(clip.assetId) : undefined;
      const gapUs = clip.startUs - fedUs;
      if (gapUs > 20_000) {
        // Insert silence for the gap.
        await feedSilence(audioSource, gapUs);
      }
      if (session?.audioTrack) {
        const startSec = (clip.sourceStartUs ?? 0) / 1_000_000;
        const endSec = startSec + clip.durationUs / 1_000_000;
        for await (const wrapped of session.audioTrack.buffers(startSec, endSec)) {
          await audioSource.add(wrapped.buffer);
        }
      }
      fedUs = clip.startUs + clip.durationUs;
      self.postMessage({
        type: "progress",
        phase: "audio",
        ratio: 0.85 + Math.min(0.14, (fedUs / durationUs) * 0.14),
      });
    }
    // Trailing silence up to full duration keeps A/V lengths matched.
    if (durationUs - fedUs > 20_000) {
      await feedSilence(audioSource, durationUs - fedUs);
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
  for (const s of sessions.values()) s.closeIterator();
  sessions.clear();
}

async function feedSilence(
  source: AudioBufferSource,
  durationUs: number,
): Promise<void> {
  const sampleRate = 48_000;
  const channels = 2;
  const chunkSeconds = 0.5;
  let remaining = durationUs / 1_000_000;
  while (remaining > 0.001) {
    const dur = Math.min(chunkSeconds, remaining);
    remaining -= dur;
    const frames = Math.max(1, Math.round(dur * sampleRate));
    const buffer = new AudioBuffer({
      numberOfChannels: channels,
      length: frames,
      sampleRate,
    });
    for (let c = 0; c < channels; c++) {
      buffer.getChannelData(c).fill(0);
    }
    await source.add(buffer);
  }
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
