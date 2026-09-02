# Plan — closing the agent-operability gap

Everything the other documents reference as `PLAN-*`. Ordered by
**leverage per hour**, not by area.

The organising judgement: this codebase's inner loop is already excellent
(2.5 seconds to typecheck, test and lint), and its outer loop is absent or
actively misleading. Nearly all the value here is in the outer loop — plus a
handful of cheap fixes that stop the repo from misdirecting an agent on
arrival.

Each item states **acceptance criteria** so an agent can tell, without
judgement calls, whether it is done.

---

## P0 — repo currently misdirects an agent

These are small. They are P0 because each one causes a *confidently wrong*
action, which is the most expensive failure mode there is.

### PLAN-P0-1 · Make one port true
**Problem:** `README.md` says 5173 (correct), `.claude/launch.json` says 3000,
`scripts/e2e/*.cjs` say 3001. An agent using the Browser pane's `preview_start`
loads a dead port and may conclude the app is broken.

**Fix:** pin `server.port: 5173` explicitly in `vite.config.ts`, set
`launch.json` `port` to 5173, and derive the e2e base URL from an env var with
5173 as the default. One number, one place.

**Also:** the `/editor` path in the README works only via Vite's dev-time SPA
fallback — the app has no router. Either drop `/editor` from the docs or add a
production SPA rewrite to `vercel.json`. Decide and record it.

**Accept:** `grep -rn "3000\|3001\|5173" --include='*.json' --include='*.ts' --include='*.cjs' --include='*.md' .`
returns 5173 only, from a single definition plus its documented references.
**Cost:** minutes.

### PLAN-P0-2 · Delete or fix the false-green e2e
**Problem:** `npm run test:e2e` contains no assertions, so it exits 0 for any
result the app produces; only a harness exception (its `main().catch()`) can
fail it. It `console.log`s `audioClipCount`, including `-1` ("the audio lane
does not exist"), and passes.
It also needs unversioned `/tmp` fixtures and a hardcoded macOS Chrome path.
A passing test that proves nothing converts *unknown* into *verified* in an
agent's report — strictly worse than having no test.

**Fix (choose one, now):**
- **(a) Immediate, minutes:** rename the script to `test:e2e:manual`, and have
  `npm run test:e2e` exit 1 with "browser tier not implemented — see
  docs/agent-interface.md". An honest red beats a dishonest green.
- **(b) Proper, follows P0-4:** rewrite on the control plane — real assertions,
  real exit codes, synthetic fixtures, `PUPPETEER_EXECUTABLE_PATH` with
  discovery, and its own dev server lifecycle.

Do (a) today regardless; (b) when P0-4 lands.

**Accept:** the command's exit code is a truthful function of application
behaviour. No path exists where a broken app yields exit 0.
**Cost:** (a) minutes · (b) ~half a day.

### PLAN-P0-3 · Make the layer law enforceable
**Problem:** `INV-LAYER-001` (imports point downward; no React in the domain)
holds today purely by convention. The first violation is silent and permanent,
and it costs the 0.9-second test rung — the repo's best property.

**Fix:** an oxlint `no-restricted-imports` boundary config:
- `src/lib/editor/**` and `src/lib/render/**` → forbid `react`, `react-dom`,
  `zustand`, and any `@/components/**`.
- `src/lib/editor/model/**` → forbid every `@/` import except within `model/`.
- `src/lib/render/**` and worker-reachable `src/lib/media/**` → forbid DOM
  globals via `no-restricted-globals` (`document`, `window`).

**Accept:** a deliberate `import React from "react"` in
`lib/editor/timeline/TimelineOperations.ts` fails `npm run lint` in 0.4s
instead of passing.
**Cost:** an hour. **Leverage:** converts a review-tier invariant into a
rung-2 one — the single best ratio in this plan.

### PLAN-P0-4 · Build the control plane
**Spec:** `docs/agent-interface.md#spec-the-control-plane--windowreelcut`.
This is the keystone: `state()`, `dispatch()`, `seed()`, `check()`,
`frameDigest()`, `exportDigest()`, dev-gated, routed exclusively through
existing store actions.

**Build order** (each step is independently useful — do not wait for the whole
thing):
1. `version`, `ready()`, `state()` — collapses ~10 tool calls to 1. Highest
   value per line of code in the entire plan.
2. `dispatch()` returning the new state — makes edit+verify one round trip.
3. `tests/fixtures/synthetic.ts` *(new file)* + `seed()` — removes binary assets and
   fixed `sleep`s from every browser interaction.
4. `check()` — mechanises the ⚠️ review-tier invariants.
5. `frameDigest()` — see PLAN-P1-4.
6. `exportDigest()` — exercises the real worker and codec fallback.

**Accept:** an agent can seed a project, perform an edit, and assert the
result in ≤5 tool calls with no binary fixtures and no `sleep`, and
`state()` is byte-identical across two runs of the same script.
**Cost:** 1–2 days for steps 1–4.

---

## P1 — the invariants nothing defends

The ⚠️ rows in `docs/invariants.md`. Ranked by what breaking them costs a user.

### PLAN-P1-4 · Defend `INV-RENDER-001` structurally
**Problem:** "one renderer" is the most important rule in the codebase and the
least defended. A forked render path type-checks and passes all 233 tests. The
user finds out when their export does not match their edit — after the encode.

**Fix, two layers:**
- **Cheap, today:** a unit test that renders a fixture project through
  `renderProject` with a mock 2D context and snapshots the **call sequence**
  (op name + args). Any second implementation diverges from the snapshot.
- **Real, needs P0-4 step 5:** `frameDigest()` computed from the preview path
  and from the worker path at the same timestamp must be **identical**. This
  turns the convention into an assertion. It is the highest-value single test
  this project could have.

**Accept:** deliberately altering one draw call in the export path fails a test.
**Cost:** half a day + P0-4 step 5.

### PLAN-P1-3 · Defend `INV-RES-001` (media persist frequency)
**Problem:** persisting media from `execute()` rewrote every source video into
IndexedDB on every keystroke in the caption inspector. Nothing prevents a
recurrence.

**Fix:** a store test that spies on `mediaLibrary.persist`, fires 20
`updateCaptionText` calls, and asserts the call count is **0**.
**Accept:** that test exists and fails if persistence is added to `execute()`.
**Cost:** an hour. **Leverage:** high — it defends a shipped, user-visible freeze.

### PLAN-P1-5 · Collapse the two audio scheduling paths
**Problem:** `INV-AUDIO-004`. `previewAudio.ts` and `audioMix.ts` implement the
same meaning twice — "which clip plays when, at what gain". They can drift, and
when they do, what the user hears while editing is not what lands in the file.

**Fix:** extract the shared schedule as a pure function
(`collectAudioEvents` → `AudioSchedule`) that both consume; leave only the
context binding (AudioContext vs OfflineAudioContext) distinct.
**Accept:** one function produces the schedule; both paths call it; a test
asserts preview and export schedules are equal for the same project.
**Cost:** a day.

### PLAN-P1-7 · Defend `INV-RENDER-005` (filter leak)
**Problem:** the compositor sets `ctx.filter` per clip and resets it before
painting captions. Nothing asserts the reset. `filters.test.ts` tests the
filter-string builder and `filterPresets.test.ts` tests the registry — the leak
itself is untested.

**Fix:** a compositor test that renders a filtered clip plus a caption through
the mock context and asserts `ctx.filter` is `"none"` at the moment the caption
is drawn.
**Accept:** deleting the reset line fails a unit test.
**Cost:** under an hour. **Leverage:** high per minute — a one-line regression
would visibly tint every caption in the export.

### PLAN-P1-6 · Defend `INV-RES-003` (decoder/bitmap accounting)
**Fix:** a counting harness in the frame-reader and compositor tests — every
created bitmap is closed exactly once, by exactly one owner. Surfaces as a
`check()` entry in the control plane too.
**Accept:** removing a `close()` call fails a unit test.
**Cost:** half a day.

---

## P2 — structural, do when the P0/P1 loop is in place

### PLAN-P2-1 · Split `editorStore.ts`
**Problem:** 1.7k lines, ~90 actions. The delegation to `CommandHistory` /
`MediaLibrary` / `PreviewAudio` is genuine, but the action surface is not
sliced. It is navigable (see the architecture doc's section table) — this is
not urgent, and it is the natural next refactor.

**Fix:** split the action object by the sections already documented — media,
clips, tracks, clipboard, AI/project — as separate slice modules composed into
one store. The public API must not change; components must keep seeing one door
(`INV-LAYER-003`).

**Do not start this before P0-4 and P1-4.** Refactoring the hub of the system
while the outer loop cannot confirm the app still renders is the wrong order.

**Accept:** no file over ~400 lines; the store's public interface is unchanged;
all 233 tests pass untouched.
**Cost:** 1–2 days.

### PLAN-P2-2 · Type the dispatch surface
Once `dispatch()` exists, derive its action-name union from the store's own
interface so an unknown action is a **type** error in scripts, not a runtime
rejection.

### PLAN-P2-3 · Retire duplicated prose
`tests/README.md` and `README.md` both restated invariants; that is how
`INV-CAPTION-001` came to be stated in two contradictory ways in a single file.
Docs now reference IDs. Keep it that way: **grep for a restated rule before
writing one.**

---

## Sequencing

```
P0-1 ─┐
P0-2 ─┤ (hours, independent, do first)
P0-3 ─┘
       │
P0-4 steps 1–4 ──────┬── P1-4 (frameDigest) ── the keystone assertion
                     ├── P1-3, P1-6, P1-7 (cheap, independent — can run in parallel)
                     └── P0-2(b) rewrite the e2e on the control plane
                            │
                            └── P1-5, then P2-1
```

**If only one thing gets built: `PLAN-P0-4` step 1 (`state()`).** It is the
smallest change that most improves an agent's ability to see what it is doing.

**If only one test gets written: `PLAN-P1-4`.** It is the smallest assertion
that defends the most important property of the system.
