/**
 * Transcription abstraction. The editor never talks to a provider directly —
 * it depends on this interface, and a concrete provider is injected.
 *
 * MVP ships with a server-backed provider that uses a deterministic mock when
 * no OPENAI_API_KEY is configured (see src/app/api/transcribe/route.ts).
 */
import type { Transcript } from "../model/types";

export interface AudioInput {
  /** Audio encoded as WAV (or the original file) to send to the provider. */
  blob?: Blob;
  fileName?: string;
  durationUs: number;
  language?: string;
}

export interface TranscriptionProvider {
  transcribe(input: AudioInput): Promise<Transcript>;
}

/** Server-route backed provider. */
export class ApiTranscriptionProvider implements TranscriptionProvider {
  async transcribe(input: AudioInput): Promise<Transcript> {
    const form = new FormData();
    if (input.blob) {
      form.append("audio", input.blob, input.fileName ?? "audio.wav");
    }
    form.append("durationUs", String(Math.round(input.durationUs)));
    if (input.language && input.language !== "auto") {
      form.append("language", input.language);
    }
    const res = await fetch("/api/transcribe", { method: "POST", body: form });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      throw new Error(body.error ?? "Transcription request failed");
    }
    return (await res.json()) as Transcript;
  }
}

export const transcriptionProvider: TranscriptionProvider =
  new ApiTranscriptionProvider();
