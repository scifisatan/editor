/**
 * ExportService — main-thread wrapper around the export worker.
 * Provides promise-based export with progress + cancellation.
 */
import type { EditorProject } from "../../editor/model/types";
import { prepareTimelineAudio } from "./prepareTimelineAudio";

export interface ExportSettings {
  width: number;
  height: number;
  fps: number;
  quality: "standard" | "high";
}

export interface ExportProgress {
  phase: "preparing" | "video" | "audio" | "finalizing";
  ratio: number; // 0..1
  frameIndex?: number;
  totalFrames?: number;
}

export interface ExportResult {
  blob: Blob;
  mimeType: string;
  extension: string;
  label: string;
}

export class ExportCancelledError extends Error {
  constructor() {
    super("Export cancelled");
    this.name = "ExportCancelledError";
  }
}

export class ExportService {
  private worker: Worker | null = null;

  async run(
    project: EditorProject,
    files: Record<string, File>,
    settings: ExportSettings,
    onProgress: (p: ExportProgress) => void,
    onFormat: (label: string) => void,
  ): Promise<ExportResult> {
    this.terminate();

    // Audio is decoded and mixed here, on the main thread, because Web Audio
    // does not exist in Worker scope. Doing it before the worker starts also
    // means a failure to decode surfaces before any frames are rendered.
    onProgress({ phase: "preparing", ratio: 0 });
    const audio = await prepareTimelineAudio(project, files);

    const worker = new Worker(new URL("../../workers/export.worker.ts", import.meta.url), {
      type: "module",
    });
    this.worker = worker;

    return new Promise<ExportResult>((resolve, reject) => {
      const onMessage = (ev: MessageEvent) => {
        const msg = ev.data;
        switch (msg.type) {
          case "format":
            onFormat(msg.label);
            break;
          case "progress":
            onProgress({
              phase: msg.phase,
              ratio: msg.ratio,
              frameIndex: msg.frameIndex,
              totalFrames: msg.totalFrames,
            });
            break;
          case "done": {
            worker.removeEventListener("message", onMessage);
            worker.removeEventListener("error", onError);
            worker.terminate();
            if (this.worker === worker) this.worker = null;
            resolve({
              blob: msg.blob,
              mimeType: msg.mimeType,
              extension: msg.extension,
              label: msg.label,
            });
            break;
          }
          case "cancelled":
          case "error":
            worker.removeEventListener("message", onMessage);
            worker.removeEventListener("error", onError);
            worker.terminate();
            if (this.worker === worker) this.worker = null;
            if (msg.code === "EXPORT_CANCELLED" || msg.type === "cancelled") {
              reject(new ExportCancelledError());
            } else {
              reject(new Error(msg.message));
            }
            break;
        }
      };
      const onError = (ev: ErrorEvent) => {
        worker.removeEventListener("message", onMessage);
        worker.removeEventListener("error", onError);
        worker.terminate();
        this.worker = null;
        reject(new Error(ev.message || "Export worker crashed"));
      };
      worker.addEventListener("message", onMessage);
      worker.addEventListener("error", onError);

      // postMessage structured-clones; the project is plain JSON-safe data.
      // The mixed PCM is handed over rather than copied — it is the one large
      // payload here, and nothing on this side reads it again.
      worker.postMessage(
        { type: "export", project, files, settings, audio },
        audio ? [audio.data.buffer] : [],
      );
    });
  }

  cancel(): void {
    this.worker?.postMessage({ type: "cancel" });
  }

  terminate(): void {
    this.worker?.terminate();
    this.worker = null;
  }
}
