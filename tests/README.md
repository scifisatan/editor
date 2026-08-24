# Critical Areas & Test Suite

Run with `npm test` (watch: `npm run test:watch`). **All tests must pass
before any refactor of the media/render/timeline layers.**

These tests exist because three shipped bugs were caught only by manual
testing. Each suite below encodes an invariant with a comment explaining the
user-visible symptom it prevents.

---

## The critical areas, ranked by blast radius

### 1. `SequentialFrameReader` (`src/lib/media/SequentialFrameReader.ts`)
Serves decoded video frames to **both** the preview and the export worker.
This module caused two shipped bugs:

- **Runaway decoder ("DJ scratch" bounce):** the decoder must never race
  ahead of the playhead. The old code pulled ≥1 frame per request before
  checking the lookahead bound, so (decoding being ~50× faster than real
  time) served frames drifted up to 440ms into the future, then snapped back
  on restart. → `sequentialFrameReader.test.ts` test **A**.
- **Pause instability:** repeated requests for the same timestamp must serve
  the *same* frame, or paused previews crawl forward. → test **C**.
- **Backward seeks must restart via keyframe seek** — encoded frames can't be
  decoded independently. → test **D**.

Ownership contract: frames evicted from the buffer are handed to `onFrame`
(callee owns them); the returned bitmap is a fresh clone (caller closes).

### 2. `Compositor.renderProject` (`src/lib/render/Compositor.ts`)
The **single render path** for preview and export — never fork it.

- **Atomicity:** all video frames must be resolved *before* any paint.
  Painting the background before awaiting the decode caused black/white
  flicker during playback. → `compositor.test.ts` "resolves all video frames
  BEFORE painting".
- **Cover-fit centering:** video must be centered on the canvas
  (`translate(w/2, h/2)` then `drawImage(-w/2, -h/2)`), never origin-anchored.
- **Layer order:** background → video → captions → hooks → CTAs.

### 3. Timeline operations (`src/lib/editor/timeline/TimelineOperations.ts`)
Every editing gesture (drag, trim, split, merge) funnels through here.
- Splitting a **video** clip must preserve total source coverage
  (`sourceStartUs + sourceDurationUs` continuous across halves).
- Splitting a **caption** clip must partition words by spoken midpoint and
  keep word timings **absolute** (the compositor highlights against
  absolute `timeUs`; re-timing words relative to the new clip breaks
  highlighting). This partition logic had a duplication bug caught by tests.
- Trims must clamp to source duration and `MIN_CLIP_DURATION_US`.

### 4. µs timing model (`src/lib/editor/model/`)
Integer microseconds are the authoritative unit everywhere. `secondsToUs`
must round (not floor/float). If floats leak into the timeline, trim/split
positions and the export frame scheduler become nondeterministic.

### 5. Export codec strategy (`src/lib/media/export/codecStrategy.ts`)
Strict fallback order: MP4/H.264+AAC → WebM/VP9+Opus → WebM/VP8+Opus.
Never return a config the browser can't encode; never drop audio just to
keep MP4.

### 6. Editor store history (`src/lib/stores/editorStore.ts`)
Every mutation goes through `execute()` (clone → apply → push history).
`renameProject` deliberately bypasses history (UI-only). Failed operations
(e.g. split with no selection) must not corrupt the history stacks.

### 7. Caption text rendering (`src/lib/render/TextRenderer.ts`)
Word wrapping (10px/char in tests), uppercase transform, and word-level
highlighting (highlight/karaoke/pop) are the core caption feature. Word
positioning uses `ctx.translate` — assert on translate coordinates, not
fillText args (which are always `(text, 0, 0)`).

### 8. Audio mixing (`src/lib/media/audioMix.ts`)
Audio is a **first-class timeline concern**:
- `collectAudioEvents` must gather clips from BOTH video tracks (embedded
  audio) and audio tracks, in chronological order, honoring the `hasAudio`
  predicate (video assets may be silent).
- `renderTimelineAudio` schedules one source node per clip via
  OfflineAudioContext — overlaps mix additively, per-clip `gain` applies.
- The store routes imported audio assets to the **audio track**, never the
  video track (`editorStore.test.ts` "audio asset routing").
- Preview audio (`services/previewAudio.ts`) reschedules on play and on
  seek-while-playing; export renders the full timeline mix and feeds it to
  the encoder in chunks. If either path changes, test both.

---

## Service architecture (store is a thin façade)

```
editorStore.ts (Zustand, UI state + delegation only)
├── services/commandHistory.ts   — project + undo/redo (CommandHistory class)
├── services/mediaLibrary.ts     — file registry, import, enrichment,
│                                  WAV extraction, restore-from-IndexedDB
└── services/previewAudio.ts     — AudioContext playback synced to playhead
```

**Invariant:** the store state and the `CommandHistory` singleton must never
desync — always mutate the project through `execute()` / `replaceProject()` /
`resetToNewProject()`, never via `setState({ project })`. The store tests
enforce this (`beforeEach` uses `replaceProject`).

### 9. Playback clock & history predicates (C2/H3)

- **AudioContext is the playback clock.** `PlaybackController.play()` anchors
  the playhead to `getAudioClockUs()` (the AudioContext hardware clock) and
  derives every subsequent frame position from it. rAF deltas are only the
  fallback when no audio clock exists. Never reintroduce pure rAF-delta
  accumulation — it drifts under load and desyncs preview from audio/export.
- **Validate commands before executing.** `canSplitAt` / `canMergeCaptions`
  must gate `splitSelectedAtPlayhead` / `mergeSelectedCaptions`. NEVER use the
  execute-then-undo rollback pattern: `execute()` clears the redo stack
  unconditionally, so a failed command destroyed undo history (shipped bug).

### 10. Resource ownership (C1/C3)

- **Media blobs persist at import/removal ONLY** (`mediaLibrary.persist`).
  Never persist media from `execute()` — the caption inspector fires it per
  keystroke, which used to rewrite every source video into IndexedDB on each
  character typed.
- **Bitmap ownership at the render boundary:** `renderProject` hands each
  resolved bitmap to `options.releaseFrame` after painting. Preview omits it
  (its LRU cache owns bitmaps); the export worker closes them (it has no
  cache — omitting this leaked one full-resolution bitmap per frame).
- **Caption word timings are CLIP-RELATIVE** to `clip.startUs`. The renderer
  highlights against the clip's local time. `trimClip` shifts/clips words;
  `splitClipAt` re-times the right half; `updateCaptionText` reconciles words
  against re-tokenized text (`reconcileCaptionWords`); `hydrateFromSaved`
  migrates legacy absolute-timing projects. Do not revert to absolute times.

---

## Notes for AI agents / new contributors

- **Do not** add a second render implementation for export — extend
  `renderProject` instead. `compositor.test.ts` will not catch a fork; the
  manual smoke test (import → play → export → compare) will.
- **Do not** convert timeline times to seconds inside domain/store/UI code.
  Convert only at the mediabunny boundary (`secondsToUs` / `usToSeconds`).
- **Do not** close bitmaps you don't own: reader-returned bitmaps are
  caller-owned clones; `onFrame` bitmaps are callee-owned.
- The frame-reader tests use a fake sink yielding frames at exact 33,333µs
  intervals and a `createImageBitmap` mock that carries a `tsUs` marker —
  that marker is how tests verify *which* frame was served. Keep it.
- `npm run build` must also pass; the export worker is bundled via
  `new Worker(new URL(...))` and webpack will fail on worker-unsafe imports
  (e.g. `document` usage in shared modules).
