import {
  ALL_FORMATS, AudioSample, AudioSampleSource, BlobSource, BufferTarget, Input,
  Mp4OutputFormat, Output, QUALITY_HIGH, QUALITY_MEDIUM, VideoSample,
  VideoSampleSink, VideoSampleSource, WebMOutputFormat,
} from "mediabunny";
import type { EditorProject } from "../editor/model/types";
import { projectDurationUs } from "../editor/timeline/TimelineEngine";
import { renderProject } from "../render/Compositor";
import { findExportFormat } from "../media/export/codecStrategy";
import { SequentialFrameReader, videoSampleToBitmap } from "../media/SequentialFrameReader";
import { chunkPlanarAudio, type PlanarAudio } from "../media/audioMix";

interface ExportSettings { width: number; height: number; fps: number; quality: "standard" | "high" }
interface WorkerSession { videoSink: VideoSampleSink | null; imageBitmap: ImageBitmap | null; reader: SequentialFrameReader | null }

let cancelled = false;

self.onmessage = async (ev: MessageEvent) => {
  const msg = ev.data;
  if (msg.type === "cancel") { cancelled = true; return; }
  if (msg.type !== "export") return;
  cancelled = false;
  try {
    await runExport(msg.project, msg.files, msg.settings, msg.audio);
  } catch (err) {
    self.postMessage(cancelled
      ? { type: "error", message: "EXPORT_CANCELLED", code: "EXPORT_CANCELLED" }
      : { type: "error", message: err instanceof Error ? err.message : "Unknown export error" });
  }
};

async function readWorkerFrame(s: WorkerSession, sourceTimeUs: number): Promise<ImageBitmap | null> {
  if (s.imageBitmap) return s.imageBitmap;
  if (!s.videoSink) return null;
  s.reader ??= new SequentialFrameReader(s.videoSink);
  return s.reader.readAt(sourceTimeUs, (_t, b) => b.close(), async (t) => {
    const sample = await s.videoSink!.getSample(t / 1e6);
    if (!sample) return null;
    try { return await videoSampleToBitmap(sample); }
    finally { sample.close(); }
  });
}

async function runExport(
  project: EditorProject, files: Record<string, File>, settings: ExportSettings, audio: PlanarAudio | null,
): Promise<void> {
  const durationUs = projectDurationUs(project);
  if (durationUs <= 0) throw new Error("Nothing to export — the timeline is empty.");

  const usedAssetIds = [...new Set(project.tracks.filter((t) => t.type === "video").flatMap((t) => t.clips.map((c) => c.assetId).filter(Boolean)))] as string[];
  if (!usedAssetIds.length) throw new Error("No video clips to export.");

  const sessions = new Map<string, WorkerSession>();
  const staticImages = new Set<ImageBitmap>();
  const cleanup = () => {
    for (const s of sessions.values()) { s.reader?.close(); s.imageBitmap?.close(); }
    sessions.clear();
  };

  for (const id of usedAssetIds) {
    const file = files[id];
    if (!file) continue;
    if (file.type.startsWith("image/") || /\.(jpe?g|png|webp|gif|avif|bmp)$/i.test(file.name)) {
      const bmp = await createImageBitmap(file);
      staticImages.add(bmp);
      sessions.set(id, { videoSink: null, imageBitmap: bmp, reader: null });
    } else {
      const input = new Input({ formats: ALL_FORMATS, source: new BlobSource(file) });
      const vTrack = await input.getPrimaryVideoTrack().catch(() => null);
      sessions.set(id, { videoSink: vTrack ? new VideoSampleSink(vTrack) : null, imageBitmap: null, reader: null });
    }
  }

  const timelineHasAudio = !!audio && audio.length > 0;
  const format = await findExportFormat({ ...settings, hasAudio: timelineHasAudio });
  self.postMessage({ type: "format", label: format.label });

  const canvas = new OffscreenCanvas(format.width, format.height);
  const ctx = canvas.getContext("2d", { alpha: false })!;
  const exportProject: EditorProject = { ...project, canvas: { ...project.canvas, width: format.width, height: format.height } };

  const target = new BufferTarget();
  const output = new Output({
    format: format.container === "mp4" ? new Mp4OutputFormat({ fastStart: "in-memory" }) : new WebMOutputFormat(),
    target,
  });

  const videoSource = new VideoSampleSource({ codec: format.videoCodec, quality: settings.quality === "high" ? QUALITY_HIGH : QUALITY_MEDIUM, keyFrameInterval: 2 });
  output.addVideoTrack(videoSource, { frameRate: settings.fps });

  let audioSource: AudioSampleSource | null = null;
  if (timelineHasAudio && format.hasAudio) {
    audioSource = new AudioSampleSource({ codec: format.audioCodec, bitrate: 128_000 });
    output.addAudioTrack(audioSource);
  }
  await output.start();

  const abort = async () => { await output.cancel().catch(() => {}); self.postMessage({ type: "cancelled" }); cleanup(); };
  const frameDurationUs = Math.round(1_000_000 / settings.fps);
  const totalFrames = Math.max(1, Math.ceil(durationUs / frameDurationUs));

  for (let i = 0; i < totalFrames; i++) {
    if (cancelled) return abort();
    const tsUs = i * frameDurationUs;
    await renderProject(ctx, exportProject, tsUs, {
      resolveFrame: (assetId, srcUs) => { const s = sessions.get(assetId); return s ? readWorkerFrame(s, srcUs) : null; },
      releaseFrame: (bmp) => { if (!staticImages.has(bmp)) bmp.close(); },
    });
    const sample = new VideoSample(canvas, { timestamp: tsUs / 1e6, duration: frameDurationUs / 1e6 });
    await videoSource.add(sample);
    sample.close();
    if (i % 5 === 0 || i === totalFrames - 1) {
      self.postMessage({ type: "progress", phase: "video", frameIndex: i + 1, totalFrames, ratio: ((i + 1) / totalFrames) * 0.85 });
      await new Promise((r) => setTimeout(r, 0));
    }
  }

  if (audioSource && audio) {
    const totalChunks = Math.max(1, Math.ceil(audio.length / audio.sampleRate / 0.5));
    let idx = 0;
    for (const chunk of chunkPlanarAudio(audio, 0.5)) {
      if (cancelled) return abort();
      const sample = new AudioSample({ data: chunk.data, format: "f32-planar", numberOfChannels: audio.numberOfChannels, sampleRate: audio.sampleRate, timestamp: chunk.timestamp });
      await audioSource.add(sample);
      sample.close();
      self.postMessage({ type: "progress", phase: "audio", ratio: 0.85 + Math.min(0.14, (++idx / totalChunks) * 0.14) });
    }
  }

  await output.finalize();
  if (cancelled) { self.postMessage({ type: "cancelled" }); cleanup(); return; }

  const blob = new Blob([target.buffer!], { type: format.container === "mp4" ? "video/mp4" : "video/webm" });
  self.postMessage({ type: "done", blob, mimeType: blob.type, extension: format.container, label: format.label });
  cleanup();
}
