# Playbooks — recipes by intent

Each recipe is: **files to touch, in order · invariants in play · rung to climb
· how you know it worked.** They exist so a change you have not made before
costs one section of reading instead of an exploration.

If you complete a task whose shape is not here, add it. That is the cheapest
form of accretion this repo has.

---

## Add a filter look

**Files:** `src/lib/render/filterPresets.ts` — one entry in `FILTER_PRESETS`.
That is the whole change.

**Why nothing else:** the preset is expressed in the same `ClipFilters`
vocabulary the compositor renders, so the inspector's `FilterSection`, the
preview and the export worker all pick it up from the registry.

**Invariants:** `INV-RENDER-005` (filter state must not leak onto captions —
already handled by the compositor; you inherit it).
**Rungs:** 0, 1, 2. **Confirm:** `filterPresets.test.ts` asserts registry shape.

---

## Add a caption animation style

**Files, in order:**
1. `model/types.ts` — extend the `CaptionAnimation` union.
2. `render/TextRenderer.ts` — implement the per-word branch.
3. `model/defaults.ts` — add a preset that uses it, if it should ship as one.
4. `components/editor/panels/CaptionStylePicker.tsx` — it renders from the
   preset list, so usually no change.
5. `tests/unit/textRenderer.test.ts` — a case for the new branch.

**Invariants:** `INV-CAPTION-001` (highlight against **clip-local** time — the
renderer receives clip-relative word offsets), `INV-LAYER-002` (TextRenderer
runs on `OffscreenCanvas` in the worker: no `document`, no DOM measurement APIs
beyond the 2D context).

**Rungs:** 0, 1, 2, **3** — you touched a worker-reachable module.

**Confirm:** assert on `ctx.translate` coordinates, **not** on `fillText`
arguments. Word positioning uses `translate`, so `fillText` is always called
with `(text, 0, 0)` and asserting on it proves nothing.

---

## Add a timeline editing operation (e.g. ripple delete, slip)

**Files, in order:**
1. `lib/editor/timeline/TimelineOperations.ts` — the pure mutation, plus a
   `canX(project, …)` predicate if it can fail.
2. `lib/editor/commands.ts` — nothing, usually; commands are structural
   (`{ label, coalesceKey?, apply }`) and constructed inline.
3. `lib/stores/editorStore.ts` — the action: **check the predicate, check the
   track lock via `trackOfClip`, then `execute()`**.
4. `components/editor/timeline/toolbarConfig.ts` — expose it for the selection
   kinds where it is meaningful.
5. `Timeline.tsx` — icon mapping for the new toolbar entry.
6. `tests/unit/timelineOperations.test.ts` + `editorStore.test.ts`.

**Invariants:** `INV-HIST-001` (go through `execute()`), `INV-HIST-002`
(**validate first — never execute-then-undo**, `execute()` clears the redo
stack unconditionally), `INV-STORE-002` (locks are enforced at the store
action, not the drag handler), `INV-TIME-001/002/003` if you touch source
offsets.

**Rungs:** 0, 1, 2.

**Confirm:** a test that the operation is a no-op on a locked track, and one
that a *failed* attempt leaves `undoDepth`/`redoDepth` unchanged.

---

## Add a track type

**Files, in order:**
1. `model/types.ts` — extend `TrackType`.
2. `model/defaults.ts` — creation defaults.
3. `render/Compositor.ts` — where in the layer order it paints
   (`INV-RENDER-003`). If it is a text-family track, it likely joins the
   `["hook", "cta", "text"]` loop.
4. `TimelineOperations.ts` — the clip/track compatibility predicate that
   decides what may be dropped on it.
5. `components/editor/timeline/trackTheme.tsx` — visual identity.
6. `toolbarConfig.ts` — its contextual actions.
7. `lib/media/audioMix.ts` — **only** if it can contribute audio
   (`INV-AUDIO-002`).
8. Tests in `multiTrack.test.ts` and `compositor.test.ts`.

**Rungs:** 0, 1, 2, **3**.

**Confirm:** explicitly decide and document whether the mobile view
(`MobileScrubber`, `MobilePanels`) surfaces it. Mobile is a second projection
of the same store, not a fork — silently omitting a track type there is a
divergence, not a scope decision.

---

## Change anything in the render path

**Read first:** `INV-RENDER-001` through `005`, and `INV-RES-002`.

**The two rules that catch people:**
- Preview and export must both go through `renderProject`. If you find yourself
  writing frame-drawing code inside `export.worker.ts`, stop — that is the
  fork `INV-RENDER-001` forbids, and no test will catch it.
- Bitmap ownership is asymmetric on purpose. Preview omits `releaseFrame` (its
  LRU cache owns bitmaps); the worker supplies it (no cache). Getting this
  backwards leaks a full-resolution bitmap per frame, or blanks the preview.

**Rungs:** 0, 1, 2, **3 always**.
**Still unverified after all four:** whether pixels are actually correct. Say so.

---

## Change the export pipeline

**Files:** `lib/media/export/codecStrategy.ts` · `ExportService.ts` (the
main-thread bridge) · `lib/workers/export.worker.ts` (the pipeline).

**Invariants:** `INV-EXPORT-001` (strict fallback order, probe before
committing), `INV-EXPORT-002` (**never** drop audio to keep MP4 — fall to WebM
with audio instead), `INV-EXPORT-003` (nothing blocks the React thread),
`INV-RES-002` (the worker closes its bitmaps), `INV-LAYER-002` (worker-safe
imports only).

**Rungs:** 0, 1, 2, **3 always**.

**Confirm:** `codecStrategy.test.ts` covers the fallback matrix. Everything
downstream of it — the actual encode — is browser-tier and currently
unverifiable; `reelcut.exportDigest()` in `docs/agent-interface.md` is the
proposed fix.

---

## Add a telemetry event

**Files:** `lib/telemetry/index.ts` (the typed emitter) → call it from the
store action that owns the moment.

**Invariants:** `INV-TELEM-001` (must no-op cleanly without keys and must never
throw), `INV-TELEM-002` (**never per-frame or per-mousemove** — aggregate the
gesture locally and emit one summary, as `scrub_ended`/`playback_ended` do),
`INV-TELEM-003` (session id + project id + complexity ride along automatically
via the registered project provider — do not hand-roll them).

**Rungs:** 0, 1, 2.
**Confirm:** `reelcutTelemetry.recent()` in the browser shows the event with
its complexity payload, even with telemetry disabled.

---

## Add a keyboard shortcut

**Files:** `components/editor/Editor.tsx` — the `keydown` switch (~lines
183–310). Modifier-led commands resolve in the first switch (note: `e.key` for
⌘C is still `"c"`); bare keys in the second.

**Watch for:** modals own the keyboard while open — the handler returns early.
Add both cases of a letter (`"s"` and `"S"`) as the existing code does.

**Rungs:** 0, 2. **Confirm:** browser-tier only. Also add it to the README's
shortcut list if one exists at the time.

---

## Refactor `editorStore.ts`

**Read:** `docs/architecture.md#the-store-is-a-switchboard`, then
`INV-STORE-001`, `INV-LAYER-003`, `PLAN-P2-1`.

**The one hard constraint:** store state and the `CommandHistory` singleton must
never desync. Every path must remain `execute()` / `replaceProject()` /
`resetToNewProject()`. `setState({ project })` is forbidden even transiently.

**Do not** move actions into components. The store being the single door
(`INV-LAYER-003`) is what makes the domain testable in Node in 0.9 seconds.

**Rungs:** 0, 1, 2, 3. The store tests are the safety net; if they need
rewriting to accommodate the refactor, that is a signal to slow down.

---

## When the thing you need is not here

1. `grep` `docs/invariants.md` for the files you are about to touch.
2. Find the nearest recipe above and follow its *shape*: pure layer first,
   store next, UI last, tests alongside.
3. Climb the ladder in `docs/agent-interface.md`.
4. **Add the recipe.** Include what surprised you — that is the part worth
   writing down.
