/**
 * The pure half of transcription: which audio is worth listening to, and how
 * the words that come back become captions.
 */
import type { TranscriptSegment, TranscriptWord } from "../model/types";
import { SPEECH_SAMPLE_RATE, type HeardWord } from "./transcribeProtocol";

const RATE = SPEECH_SAMPLE_RATE;
const FRAME = 480; // 30 ms
/** About -48 dBFS: under a quiet voice, over the noise floor of a phone clip. */
const VOICED_RMS = 0.004;
/** Under three frames is a click, not a word. */
const MIN_VOICED_FRAMES = 3;
const PAD_FRAMES = 7; // ~0.2 s, so soft consonants at the edges survive
const SILENCE_FRAMES = 34; // ~1 s: worth skipping rather than transcribing
/** Whisper's window is 30 s; the slack keeps a last word from being cut off. */
const MAX_WINDOW = 28 * RATE;
const MIN_SPLIT = 18 * RATE;
const GAP = RATE / 2;

/** A stretch of one clip's audio, and where it sits in the window sent to Whisper. */
export interface SpeechPiece { clipIndex: number; clipOffset: number; windowOffset: number; length: number }
export interface SpeechWindow { pcm: Float32Array; pieces: SpeechPiece[] }

function frameLevels(pcm: Float32Array): Float32Array {
  const levels = new Float32Array(Math.ceil(pcm.length / FRAME));
  for (let f = 0; f < levels.length; f++) {
    const end = Math.min(pcm.length, (f + 1) * FRAME);
    let sum = 0;
    for (let i = f * FRAME; i < end; i++) sum += pcm[i] * pcm[i];
    levels[f] = Math.sqrt(sum / (end - f * FRAME));
  }
  return levels;
}

/** Audible stretches as [from, to) samples, each short enough for one window. */
function audibleRuns(pcm: Float32Array): Array<[number, number]> {
  const levels = frameLevels(pcm);
  const runs: Array<[number, number]> = [];
  for (let f = 0; f < levels.length; ) {
    if (levels[f] < VOICED_RMS) { f++; continue; }
    let last = f, voiced = 0;
    for (let g = f; g < levels.length && g - last <= SILENCE_FRAMES; g++)
      if (levels[g] >= VOICED_RMS) { last = g; voiced++; }
    if (voiced >= MIN_VOICED_FRAMES) {
      let from = Math.max(0, f - PAD_FRAMES) * FRAME;
      const to = Math.min(pcm.length, (last + 1 + PAD_FRAMES) * FRAME);
      while (to - from > MAX_WINDOW) {
        // Cut at the quietest moment available, so no word is halved; the latest
        // one on a tie, for fewer windows.
        let cut = Math.floor((from + MIN_SPLIT) / FRAME);
        for (let g = cut; g < Math.floor((from + MAX_WINDOW) / FRAME); g++) if (levels[g] <= levels[cut]) cut = g;
        runs.push([from, cut * FRAME]);
        from = cut * FRAME;
      }
      runs.push([from, to]);
    }
    f = last + 1;
  }
  return runs;
}

/**
 * Packs the audible parts of every clip into as few windows as possible.
 *
 * Whisper pays for a full 30 s however little it is given, so a talking head cut
 * into twenty jump cuts would take twenty times as long clip by clip. Silence is
 * left out for a second reason: given none of it, Whisper cannot invent words
 * for it (a silent clip comes back as "you"). → INV-CAPTION-006
 */
export function packSpeech(clips: ReadonlyArray<Float32Array | null>): SpeechWindow[] {
  const layouts: Array<{ pieces: SpeechPiece[]; length: number }> = [];
  clips.forEach((pcm, clipIndex) => {
    if (!pcm) return;
    for (const [from, to] of audibleRuns(pcm)) {
      const length = to - from;
      let into = layouts.at(-1);
      if (!into || into.length + GAP + length > MAX_WINDOW) layouts.push((into = { pieces: [], length: 0 }));
      const windowOffset = into.pieces.length ? into.length + GAP : 0;
      into.pieces.push({ clipIndex, clipOffset: from, windowOffset, length });
      into.length = windowOffset + length;
    }
  });
  return layouts.map(({ pieces, length }) => {
    const pcm = new Float32Array(length);
    for (const p of pieces) pcm.set(clips[p.clipIndex]!.subarray(p.clipOffset, p.clipOffset + p.length), p.windowOffset);
    return { pcm, pieces };
  });
}

/** Word starts came back 80–180 ms after the true onset when measured against
 *  speech with known pauses. Late captions read as broken; early ones do not. */
const LEAD_S = 0.1;
/** A word placed this far past the end of the audio was never spoken. */
const PHANTOM_S = 0.3;
const MIN_WORD_S = 0.06;

/**
 * Fed a song or background noise, Whisper still answers with something, and it
 * shows: either the words have no length ("N.A.R.A.R."), because they line up
 * with nothing, or there is a lone "Music" for the whole window. Pauses are
 * already cut out of a window, so speech always fills it with more than that.
 */
const NO_LENGTH_S = 0.04;
const LONE_WORD_S = 5;
const isNoise = (words: readonly HeardWord[], soundS: number) =>
  (words.length === 1 && soundS >= LONE_WORD_S) ||
  words.filter((w) => w.endS - w.startS < NO_LENGTH_S).length > words.length / 2;

/** "[Music]", "(laughs)", "♪", "…": things Whisper writes that nobody said. */
function spokenOnly(words: readonly HeardWord[]): HeardWord[] {
  const closers: Record<string, string> = { "[": "]", "(": ")", "*": "*" };
  const out: HeardWord[] = [];
  for (let i = 0; i < words.length; i++) {
    const text = words[i].text.trim();
    const closer = closers[text[0]];
    if (closer) {
      const end = words.slice(i, i + 8).findIndex((w, n) => w.text.trim().replace(/[.,!?]+$/, "").endsWith(closer) && (n > 0 || text.length > 1));
      if (end >= 0) { i += end; continue; }
    }
    if (/[\p{L}\p{N}]/u.test(text)) out.push(words[i]);
  }
  return out;
}

/** Window words → each clip's own words, in seconds from the start of that clip. */
export function wordsByClip(window: SpeechWindow, heard: readonly HeardWord[], into: HeardWord[][]): void {
  // Measured from the pieces: window.pcm was handed to the worker and is empty now.
  const last = window.pieces.at(-1)!;
  const endS = (last.windowOffset + last.length) / RATE;
  const soundS = window.pieces.reduce((n, p) => n + p.length, 0) / RATE;
  const words = spokenOnly(heard).filter((w) => w.startS <= endS + PHANTOM_S);
  if (isNoise(words, soundS)) return;
  for (const w of words) {
    const startS = w.startS - LEAD_S, endS = w.endS - LEAD_S;
    // Judged by where it starts: a word before a cut is timed as lasting until
    // the next one, so its midpoint can fall in the following clip.
    const heardS = startS + Math.min(0.15, (endS - startS) / 2);
    const piece = window.pieces.findLast((p) => p.windowOffset / RATE <= heardS) ?? window.pieces[0];
    const fromS = piece.windowOffset / RATE, toS = fromS + piece.length / RATE;
    const s = Math.min(Math.max(startS, fromS), toS - MIN_WORD_S);
    const e = Math.min(Math.max(endS, s + MIN_WORD_S), toS);
    const shiftS = piece.clipOffset / RATE - fromS;
    into[piece.clipIndex].push({ text: w.text, startS: s + shiftS, endS: e + shiftS });
  }
}

const MAX_WORDS = 6;
const MAX_WIDTH = 34;
/** How far a caption may stretch to keep a sentence's last word off a line of its own. */
const ORPHAN_WIDTH = 8;
const MAX_CAPTION_S = 3;
const PAUSE_S = 0.45;
const LINGER_S = 0.25;
/** Scripts written without spaces: they may break between any two words. */
const UNSPACED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;
const WIDE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/gu;
const widthOf = (s: string) => s.length + (s.match(WIDE)?.length ?? 0);

/**
 * Groups words into caption-sized phrases: a handful of words, broken where the
 * speaker pauses or ends a sentence.
 *
 * `words[i]` always belongs to the i-th whitespace token of `text`: the renderer
 * and every caption edit pair them by index. → INV-CAPTION-001
 */
export function groupWords(words: readonly HeardWord[], durationUs: number): TranscriptSegment[] {
  const groups: HeardWord[][] = [];
  for (const w of words) {
    const group = groups.at(-1);
    const prev = group?.at(-1);
    const text = group?.map((g) => g.text).join("").trim() ?? "";
    const glued = !/^\s/.test(w.text) && !UNSPACED.test(w.text);
    const starts =
      !group || !prev ||
      (!glued && (
        w.startS - prev.endS > PAUSE_S ||
        /[.!?…。！？]["'”’)]*$/.test(text) ||
        (group.length >= 3 && /[,;:，、；：]$/.test(text)) ||
        (!UNSPACED.test(text) && text.split(/\s+/).length >= MAX_WORDS) ||
        widthOf(text + w.text) > MAX_WIDTH ||
        w.endS - group[0].startS > MAX_CAPTION_S));
    if (starts) groups.push([w]);
    else group.push(w);
  }

  for (let i = groups.length - 1; i > 0; i--) {
    const [before, orphan] = [groups[i - 1], groups[i]];
    const text = before.map((g) => g.text).join("").trim();
    if (
      orphan.length === 1 &&
      !/[.!?…。！？]["'”’)]*$/.test(text) &&
      orphan[0].startS - before.at(-1)!.endS <= PAUSE_S &&
      widthOf(text + orphan[0].text) <= MAX_WIDTH + ORPHAN_WIDTH
    ) groups.splice(i - 1, 2, [...before, ...orphan]);
  }

  const us = (s: number) => Math.min(durationUs, Math.max(0, Math.round(s * 1e6)));
  return groups.map((group, i) => {
    const tokens: TranscriptWord[] = [];
    for (const w of group) {
      const last = tokens.at(-1);
      if (last && !/^\s/.test(w.text)) { last.text += w.text.trimEnd(); last.endUs = us(w.endS); }
      else tokens.push({ text: w.text.trim(), startUs: us(w.startS), endUs: us(w.endS) });
    }
    // Hold briefly after the last word so captions don't flicker between phrases.
    const nextS = groups[i + 1]?.[0].startS ?? Infinity;
    const endS = Math.max(group.at(-1)!.endS, Math.min(nextS, group.at(-1)!.endS + LINGER_S));
    return { id: `seg-${i}`, startUs: tokens[0].startUs, endUs: us(endS), text: tokens.map((t) => t.text).join(" "), words: tokens };
  });
}
