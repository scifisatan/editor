import type { EditorProject } from "../../editor/model/types";
import { prepareTimelineAudio } from "./prepareTimelineAudio";

export interface ExportSettings { width: number; height: number; fps: number; quality: "standard" | "high" }
export interface ExportProgress { phase: "preparing" | "video" | "audio" | "finalizing"; ratio: number; frameIndex?: number; totalFrames?: number }
export interface ExportResult { blob: Blob; mimeType: string; extension: string; label: string }

export class ExportCancelledError extends Error {
  constructor() { super("Export cancelled"); this.name = "ExportCancelledError"; }
}

export class ExportService {
  private worker: Worker | null = null;
  /** Lives for one run. Covers the audio mix, which happens before the worker
   *  exists — cancelling then had nothing to post to and was ignored. */
  private job: AbortController | null = null;

  async run(
    project: EditorProject, files: Record<string, File>, settings: ExportSettings,
    onProgress: (p: ExportProgress) => void, onFormat: (label: string) => void,
  ): Promise<ExportResult> {
    this.terminate();
    const job = new AbortController();
    this.job = job;
    const aborted = new Promise<never>((_, reject) => {
      job.signal.addEventListener("abort", () => reject(new ExportCancelledError()), { once: true });
    });
    // Aborting after the race has settled is normal, not an unhandled error.
    aborted.catch(() => {});

    onProgress({ phase: "preparing", ratio: 0 });
    const audio = await Promise.race([prepareTimelineAudio(project, files), aborted]);
    const worker = new Worker(new URL("../../workers/export.worker.ts", import.meta.url), { type: "module" });
    this.worker = worker;

    const rendered = new Promise<ExportResult>((resolve, reject) => {
      const cleanup = () => {
        worker.removeEventListener("message", onMessage);
        worker.removeEventListener("error", onError);
        worker.terminate();
        if (this.worker === worker) this.worker = null;
      };
      const onMessage = (ev: MessageEvent) => {
        const m = ev.data;
        if (m.type === "format") onFormat(m.label);
        else if (m.type === "progress") onProgress({ phase: m.phase, ratio: m.ratio, frameIndex: m.frameIndex, totalFrames: m.totalFrames });
        else if (m.type === "done") { cleanup(); resolve({ blob: m.blob, mimeType: m.mimeType, extension: m.extension, label: m.label }); }
        else if (m.type === "cancelled" || m.type === "error") {
          cleanup();
          reject(m.code === "EXPORT_CANCELLED" || m.type === "cancelled" ? new ExportCancelledError() : new Error(m.message));
        }
      };
      const onError = (ev: ErrorEvent) => { cleanup(); reject(new Error(ev.message || "Export worker crashed")); };
      worker.addEventListener("message", onMessage);
      worker.addEventListener("error", onError);
      worker.postMessage({ type: "export", project, files, settings, audio }, audio ? [audio.data.buffer] : []);
    });
    return Promise.race([rendered, aborted]);
  }

  /** The worker winds down cooperatively so the encoder is released cleanly. */
  cancel(): void {
    if (this.worker) this.worker.postMessage({ type: "cancel" });
    else this.job?.abort();
  }
  terminate(): void {
    this.job?.abort();
    this.job = null;
    this.worker?.terminate();
    this.worker = null;
  }
}
