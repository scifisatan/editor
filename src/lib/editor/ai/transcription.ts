/**
 * Transcription abstraction. The editor never talks to a provider directly —
 * it depends on this interface, and a concrete provider is injected.
 *
 * The static SPA ships with a deterministic local mock provider.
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

const MOCK_SENTENCES = [
  "Okay so nobody talks about this but",
  "here is literally the easiest way",
  "to make your videos look professional",
  "I tried this for thirty days straight",
  "and the difference is honestly insane",
  "first thing you need to do is fix your lighting",
  "it takes two minutes and changes everything",
  "then you want to keep your clips short",
  "because attention drops after three seconds",
  "and finally always end with one clear action",
];

function mockTranscript(durationUs: number): Transcript {
  const perSegmentUs = 3_400_000;
  const count = Math.max(1, Math.min(MOCK_SENTENCES.length, Math.round(durationUs / perSegmentUs)));
  const segments: Transcript["segments"] = [];
  let timeUs = 0;

  for (let i = 0; i < count && timeUs < durationUs; i++) {
    const text = MOCK_SENTENCES[i % MOCK_SENTENCES.length];
    const endUs = Math.min(durationUs, timeUs + perSegmentUs);
    const tokens = text.split(" ");
    const spanUs = Math.max(140_000, (endUs - timeUs) / tokens.length);
    const words = tokens.map((token, index) => ({
      text: token,
      startUs: Math.round(timeUs + index * spanUs),
      endUs: Math.round(Math.min(endUs, timeUs + (index + 1) * spanUs)),
    }));
    segments.push({ id: `seg-${i}`, startUs: timeUs, endUs, text, words });
    timeUs = endUs + 120_000;
  }
  return { language: "en", segments };
}

/** Browser-local transcription provider used by the static SPA. */
export class MockTranscriptionProvider implements TranscriptionProvider {
  async transcribe(input: AudioInput): Promise<Transcript> {
    void input.blob;
    void input.fileName;
    void input.language;
    return mockTranscript(Math.max(1_000_000, Math.round(input.durationUs)));
  }
}

export const transcriptionProvider: TranscriptionProvider = new MockTranscriptionProvider();
