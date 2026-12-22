import { describe, expect, it, vi } from "vitest";
import { groupWords, packSpeech, wordsByClip } from "@/lib/editor/ai/speech";
import type { HeardWord, TranscribeReply, TranscribeRequest } from "@/lib/editor/ai/transcribeProtocol";
import { WhisperTranscriptionProvider } from "@/lib/editor/ai/whisperProvider";

const RATE = 16_000;
/** `[seconds, loud]` stretches; loud ones are a 200 Hz hum at speech level. */
function audio(...parts: Array<[number, boolean]>): Float32Array {
  const pcm = new Float32Array(Math.round(parts.reduce((n, [s]) => n + s, 0) * RATE));
  let at = 0;
  for (const [s, loud] of parts) {
    const end = at + Math.round(s * RATE);
    if (loud) for (let i = at; i < end; i++) pcm[i] = 0.1 * Math.sin((i / RATE) * 400 * Math.PI);
    at = end;
  }
  return pcm;
}
const word = (text: string, startS: number, endS = startS + 0.3): HeardWord => ({ text, startS, endS });
const texts = (words: HeardWord[]) => groupWords(words, 60e6).map((s) => s.text);

describe("only audible speech is sent to the model (INV-CAPTION-006)", () => {
  it("sends nothing for silence, a click, or a clip without sound", () => {
    const click = audio([3, false]);
    click.fill(0.5, RATE, RATE + 200);
    expect(packSpeech([audio([10, false]), click, null])).toEqual([]);
  });

  it("packs many short cuts into one window, so jump cuts are not slower", () => {
    const windows = packSpeech(Array.from({ length: 10 }, () => audio([2, true])));
    expect(windows).toHaveLength(1);
    expect(windows[0].pieces.map((p) => p.clipIndex)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
  });

  it("never exceeds Whisper's 30 seconds, and cuts long speech at a pause", () => {
    const windows = packSpeech([audio([22, true], [0.4, false], [30, true])]);
    expect(Math.max(...windows.map((w) => w.pcm.length))).toBeLessThanOrEqual(30 * RATE);
    const cutS = (windows[0].pieces[0].clipOffset + windows[0].pieces[0].length) / RATE;
    expect(cutS).toBeGreaterThanOrEqual(21.9);
    expect(cutS).toBeLessThanOrEqual(22.5);
    // Nothing in between is skipped or heard twice.
    const pieces = windows.flatMap((w) => w.pieces);
    for (let i = 1; i < pieces.length; i++) expect(pieces[i].clipOffset).toBe(pieces[i - 1].clipOffset + pieces[i - 1].length);
  });
});

describe("words come back to the clip they were said in", () => {
  it("maps window time to clip time across skipped silence and packed clips", () => {
    // Clip 0 speaks at 0–2s and again at 8–10s; clip 1 after 3s of silence.
    const [window] = packSpeech([audio([2, true], [6, false], [2, true]), audio([3, false], [2, true])]);
    const saidAt = (piece: number, clipS: number) =>
      (window.pieces[piece].windowOffset - window.pieces[piece].clipOffset) / RATE + clipS;
    const heard = [word(" one", saidAt(0, 0.6)), word(" two", saidAt(1, 8.6)), word(" three", saidAt(2, 3.6))];
    const out: HeardWord[][] = [[], []];
    wordsByClip(window, heard, out);
    expect(out[0].map((w) => w.text.trim())).toEqual(["one", "two"]);
    // 0.1s early on purpose: the model reports words late.
    expect(out[0][0].startS).toBeCloseTo(0.5, 3);
    expect(out[0][1].startS).toBeCloseTo(8.5, 3);
    expect(out[1][0].startS).toBeCloseTo(3.5, 3);
  });

  it("keeps a clip's last word when the model stretches it into the next clip", () => {
    const [window] = packSpeech([audio([2, true]), audio([2, true])]);
    const out: HeardWord[][] = [[], []];
    wordsByClip(window, [word(" the", 1.2), word(" end", 1.7, 4), word(" Next", 4, 4.3)], out);
    expect(out.map((ws) => ws.map((w) => w.text.trim()))).toEqual([["the", "end"], ["Next"]]);
  });

  it("drops what nobody said: sound descriptions, stray symbols, words past the end", () => {
    const [window] = packSpeech([audio([4, true])]);
    const out: HeardWord[][] = [[]];
    wordsByClip(window, [word(" [upbeat", 0), word(" music]", 0.3), word(" ♪", 0.6), word(" Hello", 1), word(" .", 1.5), word(" (laughs)", 2), word(" you", 24)], out);
    expect(out[0].map((w) => w.text)).toEqual([" Hello"]);
  });
});

describe("music and noise are not captioned (INV-CAPTION-006)", () => {
  // Verbatim shapes from the model, given a tone, a synth loop and pink noise.
  it.each([
    ["a tone", [word(" Music", 9.24, 11.52)]],
    ["a loop", [word(" N", 0, 0), word(".A", 0, 0), word(".R", 0, 1.22), word(".A", 1.44, 1.44), word(".R", 1.44, 1.44)]],
    ["noise", [word(" 2", 1.34, 2), word(".1", 16.48), word("%", 16.52)]],
  ])("ignores what the model makes of %s", (_, heard) => {
    const [window] = packSpeech([audio([12, true])]);
    const out: HeardWord[][] = [[]];
    wordsByClip(window, heard, out);
    expect(out[0]).toEqual([]);
  });

  // The model often times a clip's last word as running on past the end.
  it("keeps the last word of a clip that cuts off mid-sentence", () => {
    const [window] = packSpeech([audio([12, true])]);
    const out: HeardWord[][] = [[]];
    wordsByClip(window, [word(" changes", 10.9), word(" every", 11.24, 11.24), word(" time.", 11.44, 15.98)], out);
    expect(out[0].map((w) => w.text.trim())).toEqual(["changes", "every", "time."]);
    expect(out[0][2].endS).toBeLessThanOrEqual(12);
  });
});

describe("captions are short phrases, not paragraphs", () => {
  it("breaks at sentence ends, pauses and six words", () => {
    const say = (s: string, from: number) => s.split(" ").map((w, i) => word(` ${w}`, from + i * 0.3));
    expect(texts(say("Fix your lighting. It takes two minutes", 0))).toEqual(["Fix your lighting.", "It takes two minutes"]);
    expect(texts([...say("so here", 0), ...say("is why", 3)])).toEqual(["so here", "is why"]);
    expect(texts(say("a b c d e f g h", 0))).toEqual(["a b c d e f", "g h"]);
  });

  it("does not leave a sentence's last word alone on screen", () => {
    const words = "Finally, tell people what to do next.".split(" ").map((w, i) => word(` ${w}`, i * 0.3));
    expect(texts(words)).toEqual(["Finally, tell people what to do next."]);
  });

  // The renderer highlights words[i] for the i-th whitespace token of the text.
  it("keeps one timed word per token, in spaced and unspaced languages", () => {
    const spaced = groupWords([word(" well", 0), word("-known", 0.3), word(" fact", 0.6)], 60e6);
    const chinese = groupWords([..."大家好今天我们来聊聊怎么让视频的灯光看起来更好一点"].map((c, i) => word(c, i * 0.1, i * 0.1 + 0.1)), 60e6);
    expect(spaced[0].text).toBe("well-known fact");
    expect(chinese.length).toBeGreaterThan(1);
    for (const seg of [...spaced, ...chinese]) expect(seg.words!.map((w) => w.text)).toEqual(seg.text.split(/\s+/));
  });

  it("does not run past the clip", () => {
    const [seg] = groupWords([word(" end", 1.8, 2.4)], 2e6);
    expect(seg.endUs).toBe(2e6);
    expect(seg.words![0].endUs).toBe(2e6);
  });
});

describe("WhisperTranscriptionProvider", () => {
  function fakeWorker(answer: (req: TranscribeRequest) => TranscribeReply[]) {
    const requests: TranscribeRequest[] = [];
    const worker = {
      onmessage: null as ((e: MessageEvent) => void) | null,
      onerror: null,
      terminate: vi.fn(),
      postMessage(req: TranscribeRequest, transfer: Transferable[]) {
        // As a real one does: the sender's copy of the audio is empty from here on.
        requests.push(structuredClone(req, { transfer }));
        for (const data of answer(req)) queueMicrotask(() => worker.onmessage?.({ data } as MessageEvent));
      },
    };
    return { worker, requests, provider: new WhisperTranscriptionProvider(() => worker as unknown as Worker) };
  }
  const clip = (seconds: number) => ({ pcm: audio([seconds, true]), durationUs: seconds * 1e6 });

  it("detects the language once and keeps it for the rest of the job", async () => {
    const { provider, requests } = fakeWorker(() => [{ type: "result", language: "de", words: [word(" Hallo", 1), word(" Welt", 1.3)] }]);
    const progress = vi.fn();
    const [transcript] = await provider.transcribe([clip(50)], { onProgress: progress });
    expect(requests.map((r) => r.language)).toEqual([undefined, "de"]);
    expect(transcript.language).toBe("de");
    expect(transcript.segments[0].text).toBe("Hallo Welt");
    expect(progress).toHaveBeenLastCalledWith({ phase: "listening", ratio: 1 });
  });

  it("returns an empty transcript for silence without loading the model", async () => {
    const { provider, requests } = fakeWorker(() => []);
    expect(await provider.transcribe([{ pcm: audio([5, false]), durationUs: 5e6 }])).toEqual([{ language: undefined, segments: [] }]);
    expect(requests).toHaveLength(0);
  });

  it("stops the work itself when cancelled, not just the waiting", async () => {
    const { provider, worker } = fakeWorker(() => []);
    const job = new AbortController();
    const done = provider.transcribe([clip(2)], { signal: job.signal });
    job.abort();
    await expect(done).rejects.toMatchObject({ name: "AbortError" });
    expect(worker.terminate).toHaveBeenCalledOnce();
  });

  it("starts a fresh worker after a failed download, so retrying can work", async () => {
    let online = false;
    const create = vi.fn();
    const { worker } = fakeWorker(() => [
      online ? { type: "result", language: "en", words: [word(" hi", 1)] } : { type: "error", code: "model-unavailable", message: "Failed to fetch" },
    ]);
    const provider = new WhisperTranscriptionProvider(() => { create(); return worker as unknown as Worker; });
    await expect(provider.transcribe([clip(2)])).rejects.toMatchObject({ code: "model-unavailable" });
    online = true;
    const [t] = await provider.transcribe([clip(2)]);
    expect(t.segments[0].text).toBe("hi");
    expect(create).toHaveBeenCalledTimes(2);
  });
});
