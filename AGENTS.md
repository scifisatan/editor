# Reelcut — agent router

Browser-native short-form video editor. Vite + React 19 + TypeScript + Zustand.
Decode/encode via **WebCodecs**, mux via **mediabunny**. No FFmpeg, no server:
every frame is produced in the user's browser.

**This file is the router.** It holds only what you need before your first
edit. Everything else is one hop away and listed below.

---

## Read this much, then act

| You are about to… | Read | Cost |
|---|---|---|
| Anything at all | this file | ~150 lines |
| Change domain/render/media behavior | [docs/invariants.md](docs/invariants.md) — find the `INV-*` IDs your files own | grep, not full read |
| Understand how a change flows through the system | [docs/architecture.md](docs/architecture.md) | ~250 lines |
| Do a *kind* of change you've done before | [docs/playbooks.md](docs/playbooks.md) — recipe per intent | one section |
| Work on the UGC editor UI/UX rollout | [docs/ugc-ui-progress.md](docs/ugc-ui-progress.md), then your task in [docs/ugc-ui-plan.md](docs/ugc-ui-plan.md) | checkpoint + one task |
| Run / observe / drive the app | [docs/agent-interface.md](docs/agent-interface.md) | one section |
| Know what's deliberately unbuilt | [docs/plan.md](docs/plan.md) | skim |
| Know *why* something is the way it is | [docs/decisions.md](docs/decisions.md) | grep by topic |

Do **not** read `src/lib/stores/editorStore.ts` end-to-end (1.7k lines). It is
a delegating façade; `docs/architecture.md#the-store-is-a-switchboard` tells you
which slice to open.

---

## The loop

Four rungs, cheapest first. **Climb only as high as your change reaches.**
Measured on this machine, warm:

| Rung | Command | Time | Proves |
|---|---|---|---|
| 0 | `npx tsc --noEmit` | ~1.2s | types + module wiring |
| 1 | `npm test` | ~0.9s (233 tests) | every invariant tiered `unit` |
| 2 | `npm run lint` | ~0.4s | style + React purity rules |
| 3 | `npm run build` | ~1.3s | worker bundling, tree-shaking, prod types |

Rung 4 (browser: does it actually render?) is **specified but not yet built** —
see [docs/agent-interface.md](docs/agent-interface.md) and
[docs/plan.md](docs/plan.md) P0. Until it exists, treat any claim about
runtime rendering, playback, or export as **unverified** and say so.

> `npm run test:e2e` is currently a **false signal**: it contains no assertions,
> so it fails only when the harness itself throws — never on a wrong result. It
> also hardcodes a Chrome path and a port nothing serves, and needs unversioned
> `/tmp` fixtures. Do not cite it as evidence. See `PLAN-P0-2`.

All four rungs together cost under four seconds — rung 3 runs `tsc` itself, so
it subsumes rung 0. There is no excuse for guessing, and none for skipping the
build on render or media work.

---

## Hard rules

These are the six that get violated most. Each links to its full entry in the
registry, where the failure symptom and enforcing test live.

1. **One renderer.** Preview and export both call `renderProject()`. Never fork
   a second render path for export. → `INV-RENDER-001`
2. **Integer microseconds are the only timeline unit.** Seconds exist solely at
   the mediabunny boundary. → `INV-TIME-001`
3. **Caption word timings are CLIP-RELATIVE** (offsets from `clip.startUs`),
   never absolute. → `INV-CAPTION-001`
4. **Mutate the project only through `execute()` / `replaceProject()` /
   `resetToNewProject()`** — never `setState({ project })`. → `INV-STORE-001`
5. **Validate before executing.** Gate commands with `canSplitAt` /
   `canMergeCaptions`. Never execute-then-undo: `execute()` clears the redo
   stack unconditionally. → `INV-HIST-002`
6. **Don't close bitmaps you don't own.** Reader-returned bitmaps are
   caller-owned clones; `onFrame` bitmaps are callee-owned. → `INV-RES-002`

## Layer law

```
L4  components/          React. May import anything below.
L3  lib/stores/          Zustand façade. May import L0–L2. No React imports.
L2  lib/editor/services/ Stateful singletons (history, media library, audio).
    lib/media/           WebCodecs + mediabunny I/O.
    lib/editor/persistence/, playback/, ai/
L1  lib/editor/timeline/ Pure functions over the project. No I/O, no globals.
    lib/render/          Pure-ish paint. MUST be worker-safe.
L0  lib/editor/model/    Types + factories. Imports nothing from the app.
```

Imports point **downward only**. Two extra constraints:

- **Worker-safe axis:** anything reachable from `lib/workers/export.worker.ts`
  (that's all of `lib/render/`, most of `lib/media/`, all of L0/L1) must never
  touch `document`, `window`, or React. Violations surface at `npm run build`,
  not at typecheck. → `INV-LAYER-002`
- **No React in the domain.** `lib/editor/**` and `lib/render/**` contain zero
  React imports today. Keep it that way. → `INV-LAYER-001`

## Accretion points

Extending these is **one entry**, and the whole app picks it up. Prefer adding
here over adding a branch anywhere else:

| Registry | Adding an entry gives you |
|---|---|
| `lib/render/filterPresets.ts` | a new camera look, live in inspector + preview + export |
| `components/editor/timeline/toolbarConfig.ts` | a new contextual timeline action |
| `components/editor/timeline/trackTheme.tsx` | visual identity for a new track type |
| `lib/editor/model/defaults.ts` | new caption style presets |
| `docs/invariants.md` | a new protected behavior (with its test) |

## Leaving the system better than you found it

Every session ends with one of these, or explicitly none:

- Found a behavior worth protecting? Add an `INV-*` row **and its test**.
- Hit a surprise that cost you >2 tool calls to resolve? Add a line to
  `docs/decisions.md#surprise-ledger`. That is the cheapest thing you can do
  for the next agent.
- Made a structural choice a future agent might undo? Write the ADR.
- Discovered a doc claim is false? Fix the doc **in the same commit** as the
  code. A stale invariant is worse than a missing one — it manufactures bugs.

## Conventions

- Comments explain **why**, not what. The existing code does this well; match it.
- Prefer extending a registry over adding a conditional.
- Tests name the user-visible symptom they prevent, not the function they call.
- `@/` maps to `src/`.
