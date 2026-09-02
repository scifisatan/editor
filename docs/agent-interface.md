# The agent interface

> **Status legend used throughout this file**
> **[LIVE]** exists today, use it now · **[BROKEN]** exists and lies to you, do
> not use · **[SPEC]** designed here, not built — see `docs/plan.md`
>
> Nothing in this file is aspirational-by-omission. If it says [SPEC], it does
> not exist yet, and claiming it works is a reportable error.

## Why this file exists

An agent's accuracy is bounded by the fidelity of its feedback loop. This
codebase has an **excellent inner loop** (2.5 seconds to typecheck, test and
lint a hypothesis) and **no outer loop at all** (nothing mechanically confirms
that the app renders, plays, or exports).

The consequence is precise and worth internalising: *you can prove a pure
function correct in one second, and you cannot currently prove that a pixel
reached the screen.* Calibrate every claim accordingly. When you have changed
rendering, playback, decoding, or export and only run rungs 0–3, the honest
report is "types, invariants and bundling pass; runtime behaviour unverified."

---

## The verification ladder

Climb only as high as your change reaches. Times measured warm on an M-series
Mac; treat them as ratios, not guarantees.

| Rung | Command | Time | Catches | Skip when |
|---|---|---|---|---|
| 0 | `npx tsc --noEmit` | ~1.2s | type errors, broken imports, schema drift | never |
| 1 | `npm test` | ~0.9s | every invariant tiered `unit` (233 tests) | never |
| 2 | `npm run lint` | ~0.4s | style, React purity | doc-only changes |
| 3 | `npm run build` | ~1.3s | **worker-safety** (`INV-LAYER-002`), tree-shaking, prod-only type paths | you touched nothing reachable from `lib/render/**`, `lib/media/**`, or the worker |
| 4 | *browser* | — | rendering, playback, decode, export, persistence | **[SPEC]** — does not exist |

**Rungs 0–2 cost 2.5 seconds combined; all four cost under four.** Rung 3 is
not the expensive one it looks like — `vite build` is rolldown-backed and
finishes in ~0.3s cold, with `tsc` accounting for most of the rest. Run them.
There is never a reason to guess about a type or an invariant in this repo.

**Rung 3 is not optional for render/media work.** It is the *only* thing that
catches a `document` reference reaching the export worker — a bug class where
typecheck passes, all 233 tests pass, and the user's export throws at runtime
after they have already waited through the render.

### What each rung cannot tell you

- Rung 1 cannot catch a **forked renderer** (`INV-RENDER-001`). It cannot catch
  a bitmap leak in the *preview* path. It cannot catch anything about actual
  decoding, since `SequentialFrameReader` tests use a fake sink.
- Rung 3 cannot catch a runtime WebCodecs capability mismatch.
- No rung catches the ⚠️-marked invariants in `docs/invariants.md`. Those are
  review-tier: you uphold them by reading, not by running.

---

## Running the app

### Ports — read this before you start anything **[LIVE, with a defect]**

Three different ports are currently claimed in this repo, and **two of them are
wrong**:

| Claim | Where | Reality |
|---|---|---|
| `5173` | `README.md` | ✅ correct — `npm run dev` is bare `vite`, and `vite.config.ts` sets no `server.port`, so Vite's default applies |
| `3000` | `.claude/launch.json` | ❌ nothing serves this. An agent using the Browser pane's `preview_start` gets a blank page. |
| `3001` | `scripts/e2e/*.cjs` | ❌ nothing serves this either |

Until `PLAN-P0-1` lands, **use `http://localhost:5173/` and ignore
`launch.json`.** The `/editor` path in the README works only by Vite's dev-time
SPA history fallback; the app has no router and mounts `<Editor/>` at the root.

### Starting it

Use the Browser pane (`preview_start`), never a background `npm run dev` from a
shell — the pane gives you console messages, network requests and an
accessibility tree, all of which are cheaper to read than screenshots.

---

## Observing the running app

### `window.reelcutPerf` **[LIVE]**

Installed in dev only (`main.tsx` → `installPerformanceMonitor()`).

```js
reelcutPerf.reset()    // call BEFORE the gesture you want to measure
reelcutPerf.report()   // { "react-commit" | "scrub-visual" | "preview-render"
                       //   | "preview-latency" | "long-task":
                       //   { count, minMs, maxMs, averageMs, p50Ms, p95Ms } }
```

300-sample ring buffer per metric. Always `reset()` first or you are averaging
across unrelated interactions.

### `window.reelcutTelemetry` **[LIVE]**

```js
reelcutTelemetry.enabled   // false when no VITE_POSTHOG_KEY / VITE_SENTRY_DSN
reelcutTelemetry.recent()  // last 50 captured events, even in no-op mode
reelcutTelemetry.test()    // fires one message + one log + one exception
```

**`recent()` works with telemetry disabled**, which makes it a legitimate
assertion surface: the event stream is a semantic log of what the editor
believes happened (`clip_added`, `clip_split`, `export_failed`, …), and every
event carries the project-complexity model (`INV-TELEM-003`). Asserting on
`clip_split` firing is often cheaper and more meaningful than diffing the DOM.

### The DOM contract **[LIVE, thin]**

What is stably addressable today:

Counts are **render sites** — JSX attributes that actually emit the attribute.
They deliberately exclude selector reads (`closest("[data-clip-id]")` and
friends), which a naive `grep -c` inflates. Verified with
`grep -rn "data-clip-id" src` and reading each hit.

| Selector | On | Render sites |
|---|---|---|
| `[data-track-type]` | timeline lane rows | 1 (`TimelineTrackRow.tsx:296`) |
| `[data-track-id]`, `[data-gutter-track-id]` | lane rows / gutters | 1 each (`TimelineTrackRow.tsx:297`, `Timeline.tsx:658`) |
| `[data-clip-id]` | clip elements, desktop + mobile | 2 (`TimelineTrackRow.tsx:374`, `MobileScrubber.tsx:393`) |
| `[data-testid]` | `transform-gizmo`, `clip-transition-control`, `new-lane-dropzone` | 3 |
| `aria-label` | 48 occurrences, 42 of them on editor controls (Play, Inspector, Caption text, Filter strength, `Add {name} to timeline`, …) | good coverage |

`data-slot` (183 occurrences, 173 of them inside `src/components/ui`) is a
**styling** attribute emitted by the UI primitives. That concentration is the
tell: it tracks the design system, not the editor's semantics. Do not build
selectors on it; it will move when the design does.

Prefer `aria-label` over text matching — labels are stable and localised text
is not. The existing e2e scripts match on `button.textContent.includes("Add to
timeline")`, which is exactly the fragility this table exists to replace.

---

## `npm run test:e2e` **[BROKEN — do not cite]**

Four independent defects make it a **false green**:

1. **It asserts nothing.** Both scripts `console.log` their findings and fall
   off the end of `main()`, so the process exits 0 for *any* result.
   `audio-timeline.cjs` computes `audioClipCount` and prints it — including
   `-1`, meaning "the audio lane does not exist" — then exits successfully.
   The only nonzero exit is the `.catch()` on `main()`
   (`audio-timeline.cjs:56`, `preview-frames.cjs:51`): a navigation timeout or
   a missing fixture fails loudly, a **wrong answer** does not. Do not read a
   green run as "the harness at least got that far, so the feature works".
2. **Unversioned fixtures.** It uploads `/tmp/test-audio.mp3` and
   `/tmp/test-video.mp4`, which are in no repo and no setup step.
3. **Hardcoded environment.** `executablePath:
   "/Applications/Google Chrome.app/..."` — macOS with Chrome at the default
   path, or immediate failure.
4. **Port 3001** — nothing serves it, and no script starts a dev server.

A test that passes when the feature is absent is worse than no test: it
converts "unknown" into "verified" in your report. `PLAN-P0-2` replaces it.
Until then, `npm run test:e2e` output is not evidence of anything.

---

## [SPEC] The control plane — `window.reelcut`

*Not built. Specified here so it gets built coherently. `PLAN-P0-4`.*

### The problem it solves

To check "did the split land correctly?" today, an agent must: start a server,
upload a real media file, wait, find a button by its text, click it, wait,
click Play, wait, and read the DOM. That is ~10 tool calls, several fixed
`sleep`s, and a binary asset — to answer a question the store could answer in
one call.

Worse, some questions are **unanswerable** from outside: is the compositor
painting in the right layer order? Did the export worker close its bitmaps?

The control plane inverts this. The app already contains the answers; it simply
does not expose them.

### Design principles

1. **Read-only by default, drive by explicit call.** Observation must never
   perturb what it observes.
2. **Everything routes through the store's public actions.** The control plane
   is a *transport*, not a second API. It must be incapable of violating
   `INV-STORE-001` because it has no other way in.
3. **Deterministic.** Seeded ids, synthetic media, no wall-clock dependence.
   The same script must produce the same JSON twice.
4. **Dev-only.** Gated on `import.meta.env.DEV`, exactly like `reelcutPerf`.
   Zero production bundle cost.
5. **JSON in, JSON out.** No handles, no promises that outlive a call, nothing
   that requires a second round trip to interpret.

### Surface

```ts
window.reelcut = {
  /** Handshake. Bump `version` on any breaking change to this object. */
  version: 1,
  ready(): Promise<void>,          // resolves once the store has initialised

  // ---- observe -------------------------------------------------------
  /** Structural digest of the project. Stable ordering, no blobs, no ids
   *  that vary run to run — safe to snapshot and diff across sessions. */
  state(): {
    projectId: string
    durationUs: number
    playheadUs: number
    isPlaying: boolean
    aspectRatio: AspectRatioId
    tracks: Array<{
      id: string; type: TrackType; name: string
      muted: boolean; hidden: boolean; locked: boolean
      clips: Array<{
        id: string; startUs: number; durationUs: number
        assetId?: string; kind: "media" | "caption" | "overlay"
        sourceStartUs?: number; sourceDurationUs?: number
        filterId?: string; gain?: number
        captionWordCount?: number
      }>
      transitions: Array<{ id: string; type: TransitionType; afterClipId: string; durationUs: number }>
    }>
    assets: Array<{ id: string; name: string; type: string; durationUs: number; hasAudio: boolean }>
    selection: string[]
    history: { undoDepth: number; redoDepth: number }
  },

  // ---- drive ---------------------------------------------------------
  /** Invokes a store action by name with JSON args. Rejects unknown names.
   *  Returns the post-action `state()` so a drive step is also an observe
   *  step — one round trip per edit. */
  dispatch(action: string, args?: unknown[]): Promise<ReturnType<typeof state>>,

  /** Replaces the project with a deterministic fixture. See below. */
  seed(fixture: FixtureName | EditorProject): Promise<void>,

  // ---- assert --------------------------------------------------------
  /** Runs every browser-tier invariant check and returns the failures.
   *  Empty array = the app is internally consistent right now. */
  check(): Array<{ id: string; ok: false; detail: string }>,

  /** Renders one frame at `atUs` through the SAME renderProject() the
   *  preview uses and returns a perceptual hash + dimensions. Two calls
   *  with the same project and time MUST return the same hash — that is
   *  what makes it an assertion rather than a screenshot. */
  frameDigest(atUs: number): Promise<{ hash: string; width: number; height: number }>,

  /** Runs a real export to a Blob, in-worker, and reports what happened
   *  without downloading anything. */
  exportDigest(opts?: { maxDurationUs?: number }): Promise<{
    container: "mp4" | "webm"; videoCodec: string; audioCodec: string | null
    frameCount: number; bytes: number; durationMs: number
  }>,
}
```

### Why each piece earns its place

- **`state()`** collapses ~10 tool calls into 1, and returns something
  *diffable* — the same shape before and after an edit, so a change is a JSON
  diff rather than a screenshot comparison.
- **`dispatch()` returning the new state** means an edit and its verification
  are one round trip. Ten sequential edits cost ten calls, not twenty.
- **`check()`** is where the ⚠️ review-tier invariants become mechanical. It is
  the natural home for: layer order actually painted, bitmap accounting
  balanced, store/history depth agreement, caption words within clip bounds.
- **`frameDigest()`** is the answer to `INV-RENDER-001`. Preview and export
  digests at the same timestamp must be **identical**. That single assertion
  turns "one renderer" from a convention into a test — and it is the highest
  value item in this entire document.
- **`exportDigest()`** exercises the real worker pipeline and codec fallback
  (`INV-EXPORT-001/002`) without a file dialog or a download.

### Fixtures **[SPEC]**

Binary media in a repo is a maintenance tax and a determinism hazard. Generate
instead:

```
tests/fixtures/synthetic.ts   — NEW FILE. Pure functions, no I/O
  makeTestVideo({ durationUs, fps, width, height, pattern: "counter" })
      → an MP4/WebM Blob encoded via VideoEncoder, each frame stamped with its
        own index as a high-contrast pattern. Frame N is identifiable from
        pixels alone — which is what makes "did we seek correctly?" assertable.
  makeTestAudio({ durationUs, hz })   → a tone at a known frequency
  makeProject(shape)                  → a fully-formed EditorProject
```

Named fixtures for `seed()`, each a documented shape:

| Name | Shape | Exercises |
|---|---|---|
| `empty` | new project, 9:16 | baseline |
| `single-clip` | one 5s video on Main | trim, split, filters, transform |
| `two-lanes` | Main + B-roll, overlapping | layer order, transitions |
| `captioned` | one clip + 8 caption clips with word timings | INV-CAPTION-* |
| `full-stack` | video + audio + captions + hook + CTA + a transition | export, mix, complexity model |

`seed()` must be idempotent and must produce byte-identical `state()` output
across runs. That property is what lets an agent snapshot expected state once
and assert on it forever.

### Usage shape

```js
await reelcut.ready()
await reelcut.seed("captioned")
await reelcut.dispatch("setPlayheadUs", [2_500_000])
const after = await reelcut.dispatch("splitSelectedAtPlayhead")
// → assert on after.tracks[0].clips.length, then:
const problems = reelcut.check()          // [] or a list of violated INV ids
const a = await reelcut.frameDigest(2_600_000)
```

Five calls, no binary assets, no sleeps, no screenshots, fully deterministic.
Compare with the ~10 brittle calls the current e2e scripts need to prove less.

---

## Reporting honestly

The point of the status legend and the ladder is to make your final report
precise. Use these phrasings:

- *"Rungs 0–3 pass"* — types, 233 invariant tests, lint and worker bundling.
- *"Runtime behaviour unverified — the browser tier does not exist yet"* — for
  any change to rendering, playback, decode, export or persistence.
- Never *"e2e passes"*. It asserts nothing, so it exits 0 whatever the app
  did; only a crashing harness fails it. See [BROKEN] above.
