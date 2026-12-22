import type { Transcript } from "../model/types";
import { groupWords, packSpeech, wordsByClip } from "./speech";
import type { HeardWord, TranscribeReply, TranscribeRequest } from "./transcribeProtocol";
import { TranscriptionError, type ClipAudio, type TranscribeOptions, type TranscriptionProvider } from "./transcription";

type WorkerLike = Pick<Worker, "postMessage" | "terminate" | "onmessage" | "onerror">;

/** The loaded model holds a few hundred MB: keep it for a retry, not for the session. */
const IDLE_MS = 60_000;

/** Speech-to-text on the user's own machine. Audio never leaves the browser. */
export class WhisperTranscriptionProvider implements TranscriptionProvider {
  private worker: WorkerLike | null = null;
  private idleTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    private readonly createWorker: () => WorkerLike = () =>
      new Worker(new URL("../../workers/transcribe.worker.ts", import.meta.url), { type: "module" }),
  ) {}

  async transcribe(clips: readonly ClipAudio[], options: TranscribeOptions = {}): Promise<Transcript[]> {
    const { signal, onProgress } = options;
    signal?.throwIfAborted();
    clearTimeout(this.idleTimer);

    const windows = packSpeech(clips.map((c) => c.pcm));
    const heard: HeardWord[][] = clips.map(() => []);
    let language = options.language;
    try {
      for (const [i, window] of windows.entries()) {
        const result = await this.listen({ pcm: window.pcm, language }, signal, {
          loading: (ratio) => onProgress?.({ phase: "loading", ratio }),
          ready: () => onProgress?.({ phase: "listening", ratio: i / windows.length }),
        });
        wordsByClip(window, result.words, heard);
        // One language per job: a two-word jump cut is too little to judge from.
        language = result.language;
        onProgress?.({ phase: "listening", ratio: (i + 1) / windows.length });
      }
    } catch (err) {
      // The worker may still be busy, or broken. Either way it is not reusable.
      this.release();
      throw err;
    }
    if (this.worker) this.idleTimer = setTimeout(() => this.release(), IDLE_MS);
    return clips.map((clip, i) => ({ language, segments: groupWords(heard[i], clip.durationUs) }));
  }

  private release(): void {
    clearTimeout(this.idleTimer);
    this.worker?.terminate();
    this.worker = null;
  }

  private listen(request: TranscribeRequest, signal: AbortSignal | undefined, on: { loading(ratio: number): void; ready(): void }) {
    return new Promise<Extract<TranscribeReply, { type: "result" }>>((resolve, reject) => {
      const worker = (this.worker ??= this.createWorker());
      const onAbort = () => reject(signal!.reason);
      const settle = (finish: () => void) => { signal?.removeEventListener("abort", onAbort); finish(); };
      signal?.addEventListener("abort", onAbort, { once: true });
      worker.onmessage = ({ data }: MessageEvent<TranscribeReply>) => {
        if (data.type === "loading") on.loading(data.ratio);
        else if (data.type === "ready") on.ready();
        else if (data.type === "result") settle(() => resolve(data));
        else settle(() => reject(new TranscriptionError(data.code, data.message)));
      };
      worker.onerror = (e) => settle(() => reject(new TranscriptionError("failed", e.message || "The transcription worker crashed.")));
      worker.postMessage(request, [request.pcm.buffer]);
    });
  }
}

export const transcriptionProvider: TranscriptionProvider = new WhisperTranscriptionProvider();
