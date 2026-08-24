/**
 * Transcription API route.
 *
 * - If OPENAI_API_KEY is set and an audio file is uploaded → calls the
 *   OpenAI Whisper endpoint (real transcription with word timestamps).
 * - Otherwise → deterministic mock provider that produces a plausible
 *   transcript with word-level timings spread over the given duration.
 *
 * The editor UI is agnostic of which path is taken.
 */
import { NextRequest, NextResponse } from "next/server";
import { bodyTooLarge, clientKey, rateLimit } from "../_rateLimit";

const MAX_UPLOAD_BYTES = 25 * 1024 * 1024; // 25 MB of audio is plenty for shorts

const US = 1_000_000;

interface WordOut {
  text: string;
  startUs: number;
  endUs: number;
}

interface SegmentOut {
  id: string;
  startUs: number;
  endUs: number;
  text: string;
  words: WordOut[];
}

export const runtime = "nodejs";

export async function POST(req: NextRequest) {
  // M3: unauthenticated proxy to a billed vendor — cap size and rate.
  if (bodyTooLarge(req, MAX_UPLOAD_BYTES)) {
    return NextResponse.json(
      { error: "Audio too large (max 25 MB)" },
      { status: 413 },
    );
  }
  const limiter = rateLimit(`transcribe:${clientKey(req)}`, 10, 60_000);
  if (!limiter.ok) {
    return NextResponse.json(
      { error: "Too many requests" },
      { status: 429, headers: { "Retry-After": String(limiter.retryAfterSec) } },
    );
  }

  try {
    const form = await req.formData();
    const durationUs = Number(form.get("durationUs") ?? 0) || 30_000_000;
    const language = String(form.get("language") ?? "auto");
    const audio = form.get("audio");

    if (process.env.OPENAI_API_KEY && audio instanceof Blob && audio.size > 0) {
      return await transcribeWithOpenAI(audio, language);
    }

    // ----- Deterministic mock transcript -----
    const transcript = mockTranscript(durationUs);
    return NextResponse.json({ ...transcript, mock: true });
  } catch (err) {
    console.error("[transcribe] error", err);
    return NextResponse.json(
      { error: "Transcription failed" },
      { status: 500 },
    );
  }
}

async function transcribeWithOpenAI(audio: Blob, language: string): Promise<NextResponse> {
  const upstream = new FormData();
  upstream.append("file", new File([audio], "audio.wav", { type: "audio/wav" }));
  upstream.append("model", "whisper-1");
  upstream.append("response_format", "verbose_json");
  upstream.append("timestamp_granularities[]", "word");
  upstream.append("timestamp_granularities[]", "segment");
  if (language && language !== "auto") upstream.append("language", language);

  const res = await fetch("https://api.openai.com/v1/audio/transcriptions", {
    method: "POST",
    headers: { Authorization: `Bearer ${process.env.OPENAI_API_KEY}` },
    body: upstream,
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    console.error("[transcribe] openai error", detail.slice(0, 500));
    return NextResponse.json({ error: "Upstream transcription failed" }, { status: 502 });
  }
  const data = (await res.json()) as {
    language?: string;
    words?: Array<{ word: string; start: number; end: number }>;
    segments?: Array<{ id?: number; start: number; end: number; text: string }>;
  };

  const words: WordOut[] = (data.words ?? []).map((w) => ({
    text: w.word,
    startUs: Math.round(w.start * US),
    endUs: Math.round(w.end * US),
  }));

  let wi = 0;
  const segments: SegmentOut[] = (data.segments ?? []).map((s, i) => {
    const startUs = Math.round(s.start * US);
    const endUs = Math.round(s.end * US);
    const segWords: WordOut[] = [];
    while (
      wi < words.length &&
      words[wi].startUs < endUs &&
      words[wi].endUs > startUs
    ) {
      segWords.push(words[wi]);
      wi++;
    }
    return { id: `seg-${i}`, startUs, endUs, text: s.text.trim(), words: segWords };
  });

  return NextResponse.json({
    language: data.language ?? language,
    segments: segments.length
      ? segments
      : [{ id: "seg-0", startUs: 0, endUs: 5 * US, text: "", words }],
  });
}

// ---------------------------------------------------------------------------
// Mock generator — spreads realistic UGC-style sentences across the duration.
// ---------------------------------------------------------------------------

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
  "that is it that is the whole secret",
  "save this before it gets lost in your feed",
];

function mockTranscript(durationUs: number): { language: string; segments: SegmentOut[] } {
  const segments: SegmentOut[] = [];
  const perSegmentUs = 3_400_000; // ~3.4s each
  const count = Math.max(1, Math.min(MOCK_SENTENCES.length * 2, Math.round(durationUs / perSegmentUs)));
  let t = 0;

  for (let i = 0; i < count; i++) {
    const sentence = MOCK_SENTENCES[i % MOCK_SENTENCES.length];
    const segDur = Math.min(perSegmentUs, durationUs - t);
    if (segDur <= 200_000) break;

    const tokens = sentence.split(" ");
    const words: WordOut[] = [];
    let wt = t;
    for (const token of tokens) {
      const wDur = Math.max(140_000, segDur / tokens.length) * (token.length / 6);
      const wEnd = Math.min(t + segDur, wt + wDur);
      words.push({ text: token, startUs: Math.round(wt), endUs: Math.round(wEnd) });
      wt = wEnd + 20_000;
      if (wt >= t + segDur) break;
    }
    segments.push({
      id: `seg-${i}-${Math.random().toString(36).slice(2, 7)}`,
      startUs: Math.round(t),
      endUs: Math.round(Math.min(durationUs, t + segDur)),
      text: sentence,
      words,
    });
    t += segDur + 120_000;
    if (t >= durationUs) break;
  }
  return { language: "en", segments };
}
