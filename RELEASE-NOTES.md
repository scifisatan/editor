# Reelcut — interaction pass

**Branch:** `ux/interaction-fixes` → `dev` · **12 commits** · 2026-09-02

All 24 interaction defects from the 2026-09-02 review are resolved. This release
touches selection, dragging, zoom, trimming, scrubbing, import, autosave and the
mobile shell. No rendering, decode or export behavior changed.

## Gate status

| Rung | Result |
|---|---|
| `npx tsc --noEmit` | clean |
| `npm test` | **276 passed** / 22 files |
| `npm run lint` | clean |
| `npm run build` | clean (one pre-existing chunk-size warning) |

Baseline before this work was 233 tests, so **+43 tests**. Six new invariants —
`INV-VIEW-001`, `INV-STORE-004`, `INV-STORE-005`, `INV-HIST-005`,
`INV-PERSIST-001`, `INV-RES-004` — plus `INV-RENDER-006` registered unenforced.

> `TODO.md` claims 287 tests. The measured count on this branch is 276. The
> tracker figure is stale; trust the runner.

---

## 🟢 Green — verified (15 of 24)

Proven by a test, by the typechecker, or watched working in the browser. Safe to
regard as working.

### Data integrity and history

| # | What changed | Proof |
|---|---|---|
| 03 | `removeAsset` tore down media beside an undoable command, so ⌘Z restored clips that rendered black and vanished from the export. Media teardown is now swept, not torn down inline. | unit — `INV-RES-004` |
| 12 | `showToast` was a single-slot string, so destructive actions offered no way back. Toasts now carry an Undo action, guarded against staleness by capturing `past.length`. | unit — `INV-HIST-005` |
| 01 | A multi-clip selection did not survive a drag. It does now. | unit — `INV-STORE-004` |
| 15 | Bare-letter shortcuts — including destructive `Q` and `W` — fired while popovers and context menus were open. Fixed with an explicit allowlist. | rung 0 |

### Timeline structure

| # | What changed | Proof |
|---|---|---|
| 02 | "Add video layer" created a lane that `visibleTracks` immediately hid. | unit — `INV-STORE-005` |
| 16 | Lanes appeared and disappeared as clips came and went, shifting rows out from under the cursor. Lane visibility is now derived from reachable history: a lane stays while undo can reach a state where it held a clip. | unit — `INV-STORE-005` |
| 08 | No wheel or pinch zoom, and zoom pivoted on the origin, so whatever you were looking at flew off screen. Every scale change now anchors on a reference time. | unit — `INV-VIEW-001` |
| 18 | Rotating the phone rescaled the timeline and dropped your scroll position. | unit — `INV-VIEW-001` |

### Legibility and input

| # | What changed | Proof |
|---|---|---|
| 19 | The selection ring was 1.5px in the track's own hue — invisible against the clip it marked. | browser ✅ |
| 24 | Trim handles were hover-only at a fixed 10px; on a short clip they covered the whole thing. | browser ✅ |
| 23 | Fixed track heights with no lane collapse. Lanes now collapse. | browser ✅ |
| 17 | Mobile "Start position" resliced the source and committed on every keystroke. Fields are now seconds with a one-frame step and an fps hint. | rung 0 |
| 22 | `select-none` on the app root made export error text uncopyable — you could see the failure and not report it. | rung 0 |

### Import and first run

| # | What changed | Proof |
|---|---|---|
| 10 | Files dropped on the timeline were rejected, though the empty state invites exactly that. Multi-file drops create one lane per kind, clips end to end. | unit |
| 14 | No import progress, and the Import button did not even go busy. | unit ✅ |

---

## 🟡 Yellow — shipped, not proven (9 of 24)

These are believed correct and reviewed, but **no rung can prove them today**.
The browser tier does not exist (`PLAN-P0-2`, `PLAN-P0-4`). Treat any claim
about these as unverified.

### ⚠️ Logic landed, gesture never watched

| # | What changed | Why it is yellow |
|---|---|---|
| 04 | No drag threshold — a 2px twitch while selecting committed a real move. | Threshold is in code; the twitch has not been reproduced against it. |
| 11 | Trim handles committed a no-op to undo history when touched but not moved. | Same: the guard exists, the touch-without-move was not replayed. |
| 21 | Dropping onto an occupied span silently opened a new lane. Now previews a phantom row, drawn during the drag, made real only on drop. | The phantom row was not observed through a real OS drag. |
| 06 | Mobile had no zoom at all; a 48px/s floor put one frame at 1.6pt against a 16pt handle. | **Split:** the math is unit-tested; the pinch gesture is not. |
| 07 | Autosave was invisible and there was no `beforeunload` — closing within 900ms of an edit lost it silently. `isExporting` was dead state, declared and never set; the export dialog now feeds it. | **Split:** the state is unit-tested; the unload guard itself is not. |

### ◐ Halves proven, never joined

The handler was proven to execute with correct values, and the rendering was
proven separately — but not the two joined by a real gesture.

| # | What changed | Why it is yellow |
|---|---|---|
| 09 | Library→timeline drags showed no landing preview. | Handler and rendering proven apart, never by one real drag. |
| 05 | Mobile could not move a clip at all. Long-press now lifts it. | No touch device available. |
| 13 | Scrubbing into undecoded media painted black; the last good frame is held instead. | No way to starve the decoder on demand. |
| 20 | Dragging an empty lane did not scrub. | Synthesized `PointerEvent`s do not reach React's delegated listener on the lane row, and real tool clicks were inert too — a ruler click in untouched code was equally dead. That is the harness, not the app, but it means this was never watched working. |

**To turn these green:** `PLAN-P0-2` — a real, assertion-carrying e2e. Today's
`npm run test:e2e` is a false signal: no assertions, a hardcoded Chrome path, a
port nothing serves, and unversioned `/tmp` fixtures. Do not cite it.

---

## Notes for whoever picks this up

- **The port is fixed** (`PLAN-P0-1`), so `preview_start` works. That was the
  only thing blocking the browser tier.
- In dev, `await import('/src/lib/stores/editorStore.ts')` hands you the live
  store — most of `PLAN-P0-4` step 1 for free, no `window.reelcut` shim.
- **Hard-reload after every edit.** Vite HMR re-creates the store module, so a
  handle taken before the edit writes to a different instance than the
  components read. The symptom is writes that silently vanish.
- Set the viewport explicitly *before* loading, or the app renders its mobile
  shell and no `[data-track-id]` rows exist.

### Known bounds

- **03** — the sweep runs on removal and `resetToNewProject`, not on every
  `execute()`. An asset whose removal falls off the 50-entry history stack stays
  registered until the next sweep. Documented in `INV-RES-004`.
- **17** — the full timecode-with-frames display was not built. The accuracy
  problem is fixed; a real timecode widget is a larger change.
- **15** — the fix is an allowlist, *not* the `[data-slot$="-popup"]` suffix
  match the review proposed. `tooltip-popup` and `toast-popup` also end in
  `-popup`, so a suffix match would have killed every shortcut whenever the
  pointer rested on a button.

### One pattern worth carrying

In five places — drag threshold, no-op commit guard, selection ring, trim
commit, scrub lifecycle — the mobile scrubber or the preview stage already did
the right thing and the desktop timeline did not. One solution, solved once,
never carried across. Check for it before writing anything new.
