/** Messages between WhisperTranscriptionProvider and transcribe.worker.ts. */

/** Whisper hears audio at this rate, mono. */
export const SPEECH_SAMPLE_RATE = 16_000;

export interface TranscribeRequest {
  /** 16 kHz mono, at most 30 s: one Whisper window. */
  pcm: Float32Array;
  /** ISO 639-1 code; omit to have it detected from this window. */
  language?: string;
}

/** Seconds from the start of the window. `text` keeps its leading space, which
 *  is how languages written without spaces are told apart. */
export interface HeardWord { text: string; startS: number; endS: number }

export type TranscribeReply =
  | { type: "loading"; ratio: number }
  /** The model is in memory; what follows is listening. */
  | { type: "ready" }
  | { type: "result"; words: HeardWord[]; language: string }
  | { type: "error"; code: "model-unavailable" | "failed"; message: string };
