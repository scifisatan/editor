# UX tracker

Interaction defects found in the review of 2026-09-02, with current status.
Full write-up, including the reasoning behind each one:
**https://claude.ai/code/artifact/4731af25-896b-4ce7-ad3c-f3d7d5fbe27d**

Status: `todo` · `wip` · `done` · `blocked`
Verified-by is the cheapest rung that can prove the fix (see `AGENTS.md#the-loop`).
`browser` means **no rung can prove it today** — the tier does not exist yet
(`PLAN-P0-2`, `PLAN-P0-4`). Those ship unverified until it does.

---

## Move 1 · stop the silent damage — DONE

Shipped together. 236 tests pass (was 233); typecheck, lint and build clean.

| # | Issue | Status | Verified by |
|---|---|---|---|
| 03 | `removeAsset` tore down media beside an undoable command, so ⌘Z restored clips that rendered black and vanished from the export | **done** | unit — `INV-RES-004` |
| 04 | No drag threshold: a 2px twitch while selecting committed a real move | **done** | browser ⚠️ |
| 11 | Trim handles committed a no-op to undo history when touched but not moved | **done** | browser ⚠️ |
| 15 | Bare-letter shortcuts (incl. destructive `Q`/`W`) fired under popovers and context menus | **done** | rung 0 |

**Note on 15:** the fix is an explicit allowlist, *not* the `[data-slot$="-popup"]`
suffix match the review proposed. `tooltip-popup` and `toast-popup` also end in
`-popup`, so a suffix match would have disabled every shortcut whenever the
pointer rested on a button. See the comment in `Editor.tsx`.

**Known bound on 03:** the sweep runs on removal and `resetToNewProject`, not on
every `execute()`. An asset whose removal falls off the 50-entry history stack
stays registered until the next sweep. Documented in `INV-RES-004`.

---

## Move 2 · extract, then fix — DONE

Four commits. 258 tests pass (was 236); typecheck, lint and build clean
throughout. Three new invariants: `INV-VIEW-001`, `INV-STORE-004`,
`INV-STORE-005`.

| # | Issue | Status | Verified by |
|---|---|---|---|
| 08 | No wheel/pinch zoom, and zoom pivoted on the origin so the thing you were looking at flew off screen | **done** | unit — `INV-VIEW-001` |
| 06 | Mobile had no zoom at all; 48px/s floor put one frame at 1.6pt against a 16pt handle | **done** | unit (math) · browser ⚠️ (pinch) |
| 18 | Rotating the phone rescaled the timeline and dropped your scroll position | **done** | unit — `INV-VIEW-001` |
| 01 | Multi-selection didn't survive a drag | **done** | unit — `INV-STORE-004` |
| 02 | "Add video layer" created a lane `visibleTracks` immediately hid | **done** | unit — `INV-STORE-005` |
| 16 | Lanes appeared/disappeared as clips came and went, shifting rows under the cursor | **done** | unit — `INV-STORE-005` |
| 21 | Dropping onto an occupied span silently opened a new lane | **done** | browser ⚠️ |
| 17 | Mobile "Start position" reslized the source and committed per keystroke | **done** | rung 0 |

**Phantom lane.** Findings 02, 16 and 21 resolved together, plus a capability
that did not exist before: dragging a *clip* onto a new layer. `trackAtPoint`
only found real `[data-track-id]` rows, so the drop zone was invisible to
pointer drags — the only way to get a clip onto its own layer was to delete it
and re-drag the asset. All three routes now preview a phantom row that is drawn
during the drag, never in the project, and made real only on drop.

**Finding 21 came forward** from Move 3, because it is the same mechanism.

**Lane visibility** is derived from reachable history rather than tracked in
state: a lane stays visible while undo can reach a state where it held a clip.
Pure, no `setState`-in-effect, and it self-cleans off the 50-entry stack.

**Not carried out:** finding 17's full timecode-with-frames display. The fields
are seconds with a one-frame step and an fps hint, which fixes the accuracy
problem; a real timecode widget is a larger change and did not earn its place
here.

---

## Move 3 · needs the browser tier

Recommended: build `PLAN-P0-4` steps 1–3 **before** starting these, rather than
shipping eight changes that can only be eyeballed.

| # | Issue | Status | Verified by |
|---|---|---|---|
| 19 | Selection ring was 1.5px in the track's own hue | **done** | browser ✅ |
| 24 | Trim handles were hover-only and a fixed 10px; on a short clip they covered it | **done** | browser ✅ |
| 09 | Library→timeline drags showed no landing preview | **done** | browser ◐ |
| 05 | Mobile could not move a clip at all — long-press to lift now | **done** | browser ◐ |
| 13 | Scrubbing into undecoded media painted black; the last good frame is held | **done** | browser ◐ |

Finding 21 moved into Move 2 — the phantom lane resolved it as a side effect.

**The browser tier turned out to be reachable after all.** `PLAN-P0-1` (one true
port) was the only thing blocking it: with 5173 pinned, the app can be driven
directly, and in dev Vite serves ES modules so
`await import('/src/lib/stores/editorStore.ts')` hands you the live store — no
`window.reelcut` shim required. That is most of `PLAN-P0-4` step 1's value for
free. **Caveat:** after an HMR update the store module is re-created, so a
handle taken before the edit writes to a different instance than the components
read. Re-import after every edit, or hard-reload, or you will chase ghosts.

`browser ✅` = observed working. `browser ◐` = the handler was proven to execute
with correct values and the rendering was proven separately, but not the two
joined by a real OS drag.

---

## Move 3 · trust, forgiveness, first run — DONE

Two commits. 268 tests pass (was 258). New invariants: `INV-HIST-005`,
`INV-PERSIST-001`.

| # | Issue | Status | Verified by |
|---|---|---|---|
| 07 | Autosave invisible, no `beforeunload` — closing within 900ms of an edit lost it silently | **done** | unit (state) · browser ⚠️ (guard) |
| 12 | `showToast` was a single-slot string, so destructive actions offered no Undo | **done** | unit — `INV-HIST-005` |
| 10 | Files dropped on the timeline were rejected, though the empty state invites exactly that | **done** | unit |
| 22 | `select-none` on the app root made the export error uncopyable | **done** | rung 0 |

**Undo is guarded against staleness.** The toast action captures `past.length`
and refuses once history has moved on — otherwise a toast left on screen
reverts whatever you did next.

**`isExporting` was dead state**, declared and never set. The export dialog now
mirrors its phase into it, which is what gives the unload guard something real
to read.

**Multi-file drops** create one lane per kind with clips end to end, not one
lane per file.

---

## Move 4 · the remainder — DONE

| # | Issue | Status | Verified by |
|---|---|---|---|
| 23 | Fixed track heights, no lane collapse | **done** | browser ✅ |
| 14 | No import progress; the Import button didn't even go busy | **done** | unit ✅ |
| 20 | Empty-lane drag didn't scrub | **done** | browser ◐ |

**All 24 findings are resolved.** 287 tests (was 233); 6 new invariants
(`INV-VIEW-001`, `INV-STORE-004`, `INV-STORE-005`, `INV-HIST-005`,
`INV-PERSIST-001`, `INV-RES-004`) plus `INV-RENDER-006` registered unenforced.

### What is genuinely still unverified

`browser ◐` means the logic was proven but not the whole gesture end to end:

- **20** — the handler seeks and installs its move/up listeners when invoked
  directly, but synthesized `PointerEvent`s do not reach React's delegated
  listener on the lane row (they do reach the clip rows and `dragover`), and
  real `computer`-tool clicks did not register either — a ruler click, in code
  I never touched, was equally inert. That is the harness, not the app, but it
  means click-drag-to-scrub has not been watched working.
- **05, 13** — no touch device and no way to starve the decoder on demand.
- **09** — handler and rendering proven separately, never joined by a real drag.

**Worth doing before trusting these five:** `PLAN-P0-2`. A real assertion-
carrying e2e would close exactly the gap that defeated me here.

### Harness notes for the next agent

- The port is fixed (`PLAN-P0-1`), so `preview_start` works.
- In dev, `await import('/src/lib/stores/editorStore.ts')` gives the live
  store — most of `PLAN-P0-4` step 1 for free, no shim needed.
- **After any edit, hard-reload before testing.** Vite HMR re-creates the store
  module, so a handle taken earlier writes to a different instance than the
  components read. This cost hours; the symptom is writes that silently vanish.
- Set the viewport (`resize_window` with explicit width/height) *before*
  loading, or the app renders its mobile shell and no `[data-track-id]` rows
  exist.

---

## Cross-cutting note

In five places — drag threshold, no-op commit guard, selection ring, trim
commit, scrub lifecycle — the mobile scrubber or the preview stage already does
the right thing and the desktop timeline does not. These are not gaps in
knowledge; they are one solution solved once and not carried across. Worth
checking for the pattern before writing anything new.
