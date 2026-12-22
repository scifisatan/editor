/**
 * Transcription abstraction. The editor never talks to a model directly — it
 * depends on this interface, so tests can stand in a fake for a 77 MB download.
 */
import type { Transcript } from "../model/types";

export interface ClipAudio {
  /** 16 kHz mono, or null when the clip has no readable sound. */
  pcm: Float32Array | null;
  durationUs: number;
}

export interface TranscriptionProgress {
  /** "loading" is the model arriving; the first time, that is a real download. */
  phase: "loading" | "listening";
  ratio: number;
}

export interface TranscribeOptions {
  /** ISO 639-1 code, or omit to detect it. */
  language?: string;
  /** Aborting rejects with the signal's reason and stops the work at once. */
  signal?: AbortSignal;
  onProgress?(progress: TranscriptionProgress): void;
}

export interface TranscriptionProvider {
  /** One transcript per clip, in order, timed from the start of that clip.
   *  A clip with no speech in it gets no segments. */
  transcribe(clips: readonly ClipAudio[], options?: TranscribeOptions): Promise<Transcript[]>;
}

export class TranscriptionError extends Error {
  constructor(readonly code: "model-unavailable" | "failed", message: string) {
    super(message);
    this.name = "TranscriptionError";
  }
}
