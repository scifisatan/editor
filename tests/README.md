# Test suite guide

**233 tests · 20 files · ~0.9 seconds.** `npm test` (watch: `npm run test:watch`).

This file explains **how the suite works and how to write a test in it.**
It deliberately does **not** state the rules being tested — those live once, in
[`../docs/invariants.md`](../docs/invariants.md), with their failure symptoms.

> An earlier revision of this file restated the invariants inline, and drifted:
> it asserted caption word timings must be *absolute* in one section and
> *clip-relative* in another. The code says clip-relative (`INV-CAPTION-001`).
> That contradiction is why rules now live in exactly one place. See
> `../docs/decisions.md#s-001`.

---

## Why the suite is this fast

`src/lib/editor/**` and `src/lib/render/**` are pure and DOM-free
(`INV-LAYER-001`), so everything runs in Node with `environment: "node"` — no
jsdom, no browser, no fixture files. That 0.9-second number is a property to
protect, not an accident: every React or DOM import that reaches the domain
layer costs it.

**Consequence:** there is never a good reason to guess at domain behaviour.
Write the test; it is cheaper than reasoning about it.

---

## What each file protects

| File | Invariants | Tests |
|---|---|---|
| `timing.test.ts` | `INV-TIME-001` | 9 |
| `timelineOperations.test.ts` | `INV-TIME-002/003`, `INV-CAPTION-001/002/003` | 26 |
| `timelineQueries.test.ts`, `findFreeStartUs.test.ts` | timeline query correctness | 16 |
| `timelineSnapping.test.ts`, `timelineClipboard.test.ts` | snapping, copy/paste semantics | 26 |
| `compositor.test.ts` | `INV-RENDER-002/003/004`, `INV-RES-002` | 8 |
| `textRenderer.test.ts` | `INV-CAPTION-001` (rendering side) | 9 |
| `filters.test.ts`, `filterPresets.test.ts` | filter-string building + preset registry — **not** `INV-RENDER-005`, which nothing defends | 14 |
| `previewGeometry.test.ts` | preview↔canvas mapping and hit-testing (supports `INV-RENDER-004`) | 7 |
| `sequentialFrameReader.test.ts` | `INV-DECODE-001/002/003` | 7 |
| `audioMix.test.ts` | `INV-AUDIO-002/003` | 14 |
| `playbackController.test.ts` | `INV-AUDIO-001` | 6 |
| `codecStrategy.test.ts` | `INV-EXPORT-001/002` | 6 |
| `commandHistory.test.ts` | `INV-HIST-001/003/004` | 7 |
| `editorStore.test.ts` | `INV-STORE-001/003`, `INV-HIST-002` | 36 |
| `multiTrack.test.ts` | `INV-STORE-002`, track semantics | 18 |
| `telemetry.test.ts` | `INV-TELEM-001/002/003` | 13 |
| `toolbarConfig.test.ts` | contextual-action correctness | 11 |

Not every invariant has a test. The ⚠️-marked rows in `docs/invariants.md` are
the ones nothing defends — `PLAN-P1-3`, `P1-4` and `P1-6` are the proposals to
close the most costly of those gaps, plus `PLAN-P1-7` for the filter-reset.

---

## Mechanics you must know before writing a test here

### The frame-reader fake sink
`sequentialFrameReader.test.ts` uses a fake sink yielding frames at exact
33,333 µs intervals, and a `createImageBitmap` mock that stamps each bitmap
with a `tsUs` marker. **That marker is the entire assertion mechanism** — it is
how a test proves *which* frame was served, not merely that some frame was.
Keep it if you touch these tests.

### Assert on `translate`, not `fillText`
`TextRenderer` positions words with `ctx.translate` and then draws at the
origin, so `fillText` is always called with `(text, 0, 0)`. Asserting on
`fillText` arguments proves nothing. Assert on the translate coordinates.

### Word wrapping uses 10px/char in tests
The text metrics mock returns a width of 10 per character. Layout expectations
are written against that, not against real font metrics.

### `beforeEach` uses `replaceProject`, deliberately
The store tests reset via `replaceProject` rather than `setState` because
`setState({ project })` is exactly the desync `INV-STORE-001` forbids. The test
setup is itself a demonstration of the rule — do not "simplify" it.

### MediaEngine and IndexedDB are mocked
`editorStore.test.ts` mocks `services/mediaLibrary` wholesale. These are tests
of store logic, not of media I/O. Real decode behaviour is unverified at this
tier — see the browser tier in `../docs/agent-interface.md`.

---

## Writing a new test

1. **Name it after the user-visible symptom**, not the function. "paused
   preview does not creep forward" beats "serveFrame returns cached frame".
   The name is what a future agent reads when the test goes red.
2. **Reference the invariant ID** in a comment when one applies. If the
   behaviour is worth protecting and has no ID yet, add a row to
   `docs/invariants.md` in the same commit.
3. Put it in the file that already owns that area (table above). New files are
   for genuinely new areas.
4. Keep it pure. If a test needs a DOM, the thing it tests probably belongs in
   a different layer.

---

## What this suite cannot tell you

Rung 1 is fast because it is narrow. It does **not** cover:

- whether a **second renderer** was introduced (`INV-RENDER-001` — a fork
  type-checks and passes everything here)
- real decoding, encoding, or muxing — the frame reader's sink is a fake
- worker-safety — that surfaces only at `npm run build` (`INV-LAYER-002`)
- anything about pixels actually reaching a canvas

After changing render, media, playback or export code, the honest report is
"invariant tests and build pass; runtime behaviour unverified." See
[`../docs/agent-interface.md`](../docs/agent-interface.md) for the ladder and
for the browser tier that is specified but not yet built.

**And: `npm run test:e2e` is not evidence.** It has no assertions, so it exits
0 whatever the app did — only a crashing harness fails it.
See `S-003` (corrected by `S-009`) in `../docs/decisions.md`.
