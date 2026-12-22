# Decisions & accretion log

Two ledgers. Both are **append-only**; correct an entry by adding a new one
that supersedes it, never by rewriting history.

- **Decisions** — structural choices a future agent might otherwise undo.
  Write one when you choose between real alternatives.
- **Surprise ledger** — anything that cost you more than two tool calls to
  figure out. Lower bar, higher frequency, and per token the most valuable
  thing you can leave behind.

---

## Decisions

### D-001 · Integer microseconds as the universal time unit
**Status:** active · **Invariant:** `INV-TIME-001`

Floats accumulate error across trim/split/scheduler arithmetic; the export
frame scheduler then becomes nondeterministic and drifts from preview.
Integers make timeline arithmetic exact and comparable.

**Cost accepted:** a conversion boundary at every mediabunny call, and the
constant discipline of not "just using seconds here".

### D-002 · One renderer for preview and export
**Status:** active · **Invariant:** `INV-RENDER-001`

WYSIWYG is the product promise. Two implementations cannot stay identical, and
divergence is discovered by the user after an encode they waited for.

**Cost accepted:** `renderProject` must be worker-safe, which constrains every
module it can reach (`INV-LAYER-002`) — no DOM, `OffscreenCanvas` only.
**Weakness:** the rule is convention-enforced. See `PLAN-P1-4`.

### D-003 · WebCodecs + mediabunny, no FFmpeg
**Status:** active

Keeps the render path native and the bundle small; no wasm blob, no server.
FFmpeg may enter only as a documented fallback for source codecs WebCodecs
cannot decode. Nothing currently depends on it.

**Cost accepted:** browser support is the floor (Chrome/Edge 94+, Safari 16.4+),
and codec availability is a *runtime* question — hence the probe-and-fall-back
strategy in `INV-EXPORT-001`.

### D-004 · Provider-shaped AI with deterministic local mocks
**Status:** active for hooks/CTAs; captions superseded by D-012

`editor/ai/content.ts` is an interface satisfied by a browser-local
deterministic generator. `transcription.ts` has the same shape, with real
speech-to-text behind it.

**Consequence for agents:** AI features are fully exercisable in unit tests.
Mock `@/lib/editor/ai/whisperProvider`; there is no network to stub.

### D-005 · Registries over conditionals
**Status:** active

`filterPresets`, `toolbarConfig`, `trackTheme`, and the caption-style list are
data tables. Adding an entry lights it up across inspector, preview and export
with no new branch. This is the codebase's deliberate accretion mechanism.

**Corollary:** `toolbarConfig` returns only actions valid for the selection
kind, so impossible combinations are *structurally absent* rather than
disabled. Prefer that shape.

### D-006 · The store is the only door
**Status:** active · **Invariant:** `INV-LAYER-003`

Components never import `commandHistory`, `mediaLibrary` or `previewAudio`
directly. The façade is what keeps the domain refactorable and Node-testable.

**Cost accepted:** `editorStore.ts` is large (see `PLAN-P2-1`). Accepted
deliberately: one large navigable door beats several small undocumented ones.

### D-007 · The invariant registry is the single source of truth
**Status:** active · **Adopted:** this session

Rules previously lived as prose in `README.md`, `tests/README.md`, and code
comments. Three copies drift — and did (see S-001). `docs/invariants.md` now
holds the statement; everything else cites the ID.

**Obligation this creates:** changing behaviour means editing the registry row
in the same commit as the code. A stale invariant manufactures bugs, because
an agent will faithfully implement it.

### D-008 · Agent affordances are dev-only and route through public actions
**Status:** proposed · **Spec:** `docs/agent-interface.md` · **Plan:** `PLAN-P0-4`

The control plane is gated on `import.meta.env.DEV` (zero production cost) and
is a *transport over existing store actions*, never a second API. It must be
structurally incapable of violating `INV-STORE-001`, because it has no other
way to mutate the project.

**Rejected alternative:** a test-only backdoor that writes project state
directly. Faster to build, but it would let the harness reach states the real
app cannot — so green tests would stop implying a working app.

---

### Shared UGC working panel (2026-09-28)

The editor has one active tool and one panel visibility state. Desktop and mobile
reuse the same mounted Workspace through a responsive MobileSheet wrapper.
Each tool has its own hidden/inert scroll container; project identity keys the
workspace. This preserves unfinished text and transcript position even across
viewport changes. Separate desktop/mobile panel trees would duplicate drafts or
require lifting every panel's local state. Legacy mobile creator requests map to
the canonical tool; utility sheets keep their own presentation route.

### D-009 · Four tools: Overlays folded into Media (2026-11-27)
**Status:** active · **Invariant:** `INV-UI-001`

The Overlays tool was `MediaPanel` on the same library with audio hidden and
each card cut to "Add overlay here". Media already offered "Overlay here" on
every video card and only "Add overlay here" on images, so Overlays added no
capability. It cost a fifth slot in the phone's only nav row and implied a
second library that did not exist. Overlay clips (images, non-main video
lanes) now route to Media, which shows their inspector. Do not reintroduce a
filtered copy of the library as a tool; Music stays because adding audio is a
distinct task with its own controls.

### D-010 · Captions are a section of the Text tool (2026-11-27)
**Status:** active · **Invariants:** `INV-UI-001`, `INV-CAPTION-001`

Three tools: Media, Text, Music. The Captions tool became a "Captions" section
at the bottom of Text: generate button, collapsed transcript, the selected
segment's editor (scrolled into view on selection), and the "All captions"
style settings. Caption clips route to Text; `generateCaptions` opens Text.
This is a UI merge only. Caption clips keep their own model — clip-relative
word timings driving highlight animation, one shared style — and are not
text overlays. A future "Convert to text" per segment would be one-way: the
line loses word highlights and stops following the shared style.

### D-011 · Off-main-thread decode pool + adaptive `renderScale` over OffscreenCanvas transfer (2026-12-17)
**Status:** active · **Invariants:** `INV-RENDER-001`, `INV-RENDER-002`, `INV-RES-003`, `INV-LAYER-002`

Multi-layered preview playback lagged because all N video layers demuxed and
decoded full-resolution frames synchronously on the main thread, rasterized
onto a full 1080×1920 backing canvas at 60–120Hz, and suffered from a cache-key
mismatch (`onFrame` wrote raw timestamps while lookups read quantized keys) and
global `frameCache.clear()` on session teardown.

We chose a **parallel `DecodeWorkerPool`** (`decode.worker.ts`, up to 4 workers
with least-loaded per-asset affinity, preview-bounded `createImageBitmap`
resize, and zero-copy `Transferable` handoff) paired with **adaptive
stage-matched `renderScale`** inside the shared `renderProject()` compositor
and **visual frame-signature skipping** (`frameSignature.ts`), rather than
`canvas.transferControlToOffscreen()`.

**Why not `transferControlToOffscreen()`:** transferred canvases break React
StrictMode double-mount unless the `<canvas>` element is manually replaced,
cannot inherit `document.fonts` without mirroring every `@font-face` into
worker scope, and still stall whenever decode itself is main-thread bound.
Keeping compositing on the main-thread canvas at stage resolution (4–9× fewer
pixels per layer) while moving demux/decode/resize/lookahead-prefetch off the
main thread eliminates the dominant bottleneck with zero WYSIWYG risk.

### D-012 · Captions come from Whisper, in the browser, on the CPU (2026-12-22)
**Status:** active · **Invariants:** `INV-CAPTION-006`, `INV-CAPTION-007`

`transcribe.worker.ts` runs `whisper-base_timestamped` (multilingual, int8)
through `@huggingface/transformers`. A cloud service would be more accurate and
need no download, but it means a server, a bill per minute, and uploading
people's unpublished video. The price is a one-time ~80 MB model download plus a
14 MB runtime, both cached.

- **WASM, not WebGPU.** Measured on an Apple-silicon Mac: ~2.5 s per 30 s window,
  words within ~0.1 s of the true onset. WebGPU needs a runtime twice the size,
  and word timestamps on it have a history of bugs. Slower machines are unmeasured.
- **Clips are packed into shared windows.** Whisper pays for 30 s however little
  it hears, so 25 jump cuts cost 15 s instead of a minute.
- **The library version is exact, and the runtime is its own copy.** The worker
  works around two of its internals (see S-015). Do not add `onnxruntime-web` as
  a direct dependency: its version must be whatever the library resolved.
- **Cost accepted:** the library installs Node-only packages (`onnxruntime-node`,
  ~290 MB) that never ship. The app's own bundle is unchanged; the worker loads
  only when captions are first generated.

## Surprise ledger

Format: **S-nnn · what surprised you · what is actually true · where it is now
written down.**

### S-001 · `tests/README.md` stated the caption timing rule both ways
Section 3 said caption word timings must be **absolute**; section 10 of the
same file said they are **CLIP-RELATIVE**. The code is unambiguous —
`model/types.ts` documents `CaptionWord` as clip-relative, `TextRenderer`
compares against clip-local time, `trimClip` shifts words, `splitClipAt`
re-times the right half.

An agent that read section 3 first would have written a real bug with full
confidence. **Truth: clip-relative.** Now `INV-CAPTION-001`, stated once.
*This is the failure mode that motivated `D-007`.*

### S-002 · Three ports, two of them dead
`README.md` 5173 (correct) · `.claude/launch.json` 3000 · `scripts/e2e/*.cjs`
3001. `npm run dev` is bare `vite` and `vite.config.ts` sets no `server.port`,
so Vite's 5173 default is what actually serves. An agent using `preview_start`
hits 3000 and finds nothing. → `PLAN-P0-1`.

### S-003 · `npm run test:e2e` passes when the feature is absent
Both scripts `console.log` their results and exit 0 regardless.
`audio-timeline.cjs` prints `audioClipCount: -1` — meaning the audio lane was
not found — and still succeeds. They also need `/tmp/test-audio.mp3` and
`/tmp/test-video.mp4`, which are in no repo and no setup step, plus a hardcoded
macOS Chrome path and a dev server nobody starts. → `PLAN-P0-2`.

### S-004 · The `/editor` path is not a route
The README's `http://localhost:5173/editor` works only because Vite's dev
server falls back to `index.html` for unknown paths. `main.tsx` mounts
`<Editor/>` at the root and there is no router. In production, `vercel.json`
has no SPA rewrite, so `/editor` would not resolve the same way. → `PLAN-P0-1`.

### S-005 · The DOM is barely addressable, and `data-slot` is a decoy
> **Superseded in part by `S-008`** — the counts below are off; the argument
> is not.

`data-slot` appears at 155 sites and is tempting — it is a **styling** hook
from the UI primitives and will move when the design does. The real, stable
handles are few: `data-clip-id` (2 sites), `data-track-type` / `data-track-id`
(1 each), one `data-testid`, and ~25 `aria-label`s. Prefer `aria-label`; never
match on `textContent`, which the current e2e scripts do. → `docs/agent-interface.md`.

### S-006 · `tests/README.md` said webpack; the build is Vite
Left over from the pre-Vite Next.js era (see commit `5652eea`). The mechanism
described is real and still matters — worker-unsafe imports fail at bundle time,
not typecheck — but it is Vite's `new Worker(new URL(...))` that catches it.
Now `INV-LAYER-002`.

### S-007 · The inner loop is much faster than it looks
233 tests in **0.9s**, typecheck in **1.2s**, lint in **0.4s**. Because L0/L1
are pure and DOM-free, the whole suite runs in Node with no browser and no
fixtures. Do not guess at anything these three rungs can answer — and treat
that speed as a property to protect, not a coincidence. → `AGENTS.md#the-loop`.

### S-008 · DOM handle counts: render sites, not grep hits (supersedes part of S-005)
`S-005`'s argument holds — `data-slot` is a primitives styling hook and the
real handles are few — but three of its counts are wrong, and re-counting
naively makes things worse rather than better. `grep -c` conflates two
different things: JSX attributes that
**emit** an attribute, and selector strings that **read** it
(`closest("[data-clip-id]")`). Only the first is a handle you can target.

Counting emit sites only: `data-clip-id` 2, `data-track-type` 1,
`data-track-id` 1, `data-gutter-track-id` 1 — `S-005` was right on these and a
naive re-count "corrects" them to 5/1/2/1 and makes the doc worse. Genuinely
undercounted: `data-testid` is **3**, not 1 (`transform-gizmo`,
`clip-transition-control`, `new-lane-dropzone` — two usable handles were
invisible), and `aria-label` is **48** occurrences, 42 on editor controls, not
~25. `data-slot` is **183** occurrences across 28 files, **173 inside
`src/components/ui`** — that concentration is better evidence for S-005's point
than the bare total was.

Corrected table with per-site line references now in
`docs/agent-interface.md#the-dom-contract`, which also states the counting rule
so the next agent does not re-inflate it.

### S-009 · `test:e2e` is a false green, but not for the stated reason (corrects S-003)
`S-003` and three other files said it "exits 0 unconditionally". It does not:
`audio-timeline.cjs:56` and `preview-frames.cjs:51` both end with
`main().catch(… process.exit(1))`, so a navigation timeout, a missing `/tmp`
fixture or a bad Chrome path **does** fail loudly.

The real defect is narrower and worse: the scripts contain **no assertions**,
so they fail only when the harness itself throws, never on a wrong answer. The
practical trap is the inverse inference — "it ran to completion, so the feature
must work". It ran to completion because nothing was checked. Wording corrected
in `AGENTS.md`, `docs/agent-interface.md`, `docs/plan.md`, `tests/README.md`.

### S-011 · Rung 3 is ~1.3s, not the ~10s three docs claimed
`AGENTS.md` and `docs/agent-interface.md` both priced `npm run build` at ~10s.
Measured cold (`rm -rf dist node_modules/.vite`): **1.24s** total, of which
`vite build` is **0.3s** — it is rolldown-backed, and `tsc --noEmit` is most of
the remainder.

This one mattered in the wrong direction. Rung 3 is the *only* thing that
catches a `document` reference reaching the export worker (`INV-LAYER-002`),
and the docs insist it is non-optional for render/media work — while quoting a
number that made it look like the expensive rung worth skipping. Corrected in
both ladders.

### S-010 · The `react(purity)` lint warning was a false positive, and rung 2 was not silent
`npm run lint` emitted one standing warning
(`TimelineTrackRow.tsx`, `performance.now` "during render") while still exiting
**0**. Two costs: a warning that is normal is indistinguishable from one you
just caused, and the ladder in `AGENTS.md` presents rung 2 as pass/fail.

The call is inside `beginDrag`, a pointerdown handler; oxlint's purity rule
cannot tell that a function declared in the component body is only invoked from
an event. Suppressed with a justified `oxlint-disable-next-line react/purity`.
**The directive must be the single line immediately above the code** — putting
the reason on continuation lines below it silently retargets the directive at
the comment and the warning survives. Rung 2 is now silent; treat any lint
output as yours.

---

### S-011 · Dependency restore must finish before retrying

The initial sandboxed npm install can remain active while network resolution
retries. Wait for it to exit before an authorized npm ci retry: overlapping
installs can report success yet leave missing package files and dangling bin
links. A clean sequential npm ci restored this checkout without lockfile changes.

---

### S-012 · Seeding the browser without a control plane, and the hidden-pane trap

Until `window.reelcut` exists (`PLAN-P0-4`), the dev server lets you reach the
real store from page JS, then call public actions
(`importFiles`, `addMainVideo`, `setSelectedClip`). **Import the URL the app
actually loaded**, not the bare path: once HMR has touched the store, Vite
serves the app `editorStore.ts?t=<timestamp>` (even after a full reload), and a
bare `import('/src/lib/stores/editorStore.ts')` creates a second, empty store
that the UI never reads. Use `performance.getEntriesByType('resource')` and
import the entry containing `/src/lib/stores/editorStore.ts` — the first one
listed. Also: an HMR edit to `Editor.tsx` did not re-register its `window`
keydown listener; reload before testing shortcut changes. A synthetic clip can be
made in-page with `canvas.captureStream()` + `MediaRecorder` — no binary fixture.
Trap: when the browser pane is hidden, `requestAnimationFrame` never fires, so a
rAF-driven recorder hangs forever. Drive the canvas with `setInterval` and stop
on a `setTimeout`. Also, if port 5173 is already taken by the user's own
`npm run dev`, `preview_start {name}` fails — open `{url: "http://localhost:5173"}`.

## How to add to this file

**Decision:** you chose between real alternatives and a future agent might
reasonably choose differently. Record the alternative you rejected and why —
that is the part that stops the decision being re-litigated.

**Surprise:** the repo told you something false, or the truth took more than
two tool calls to find. Record what is actually true and where it now lives.
Do not record things a `grep` would have answered.

### S-013 · Two "dead" things were bugs from a cleanup, not leftovers
`MobileAspectPanel` and the `text` track type looked like dead code: nothing
opened the `"aspect"` sheet and nothing created a `text` lane. Both were
regressions. Commit cb9191f removed the dock's Aspect button as a duplicate of
the header's, but the header's phone button only cycled ratios, so the sheet
became unreachable; it now opens the sheet. The `text` lane was rendered,
themed and routed everywhere but had no creator (and the inspector labelled it
"Hook"); the Text tool now adds plain text at the playhead via `addText`.
Before deleting an unreachable path, check `git log -S` for the commit that
orphaned it.

### S-014 · After HMR, `import("/src/lib/stores/editorStore.ts")` is a different store
In the browser, a dynamic import of the store's plain URL returns a fresh module
instance once Vite has hot-updated it; the app keeps using the `?t=<timestamp>`
copy, even across a full reload. Reading or driving the plain-URL copy shows an
empty project and moves nothing on screen. Find the live URL with
`performance.getEntriesByType("resource")` filtered to `stores/editorStore` and
import the `?t=` one.

### S-015 · transformers.js: four things its API does not tell you (4.3.2)
Whisper's language is **not** detected when omitted: it warns once and assumes
English. `pipeline()` and the tokenizer loader ignore `revision` when checking
which files exist and ask the network about `main` every time, which breaks
offline use with everything cached. A dropped download is not retried. And the
runtime is fetched from jsDelivr unless `wasmPaths` is set.
`transcribe.worker.ts` handles all four; re-check them before upgrading.

### S-016 · A dependency only a worker imports reloads the page in dev
Vite pre-bundles what it can see at startup. The first time a worker pulled in
something new, Vite optimized it and force-reloaded the tab, losing the session.
List it in `optimizeDeps.include`.

### S-017 · Audio posted to a worker is empty afterwards
`postMessage(x, [x.buffer])` detaches the sender's array: length 0, no error. Code
that measured the audio after sending it silently found no speech, and a fake
worker that only recorded the message hid it. Make fakes
`structuredClone(message, { transfer })`.
