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

## Move 2 · extract, then fix

Each of these is logic trapped in a component, which is why none can be tested
in 0.9s today. Extract the pure function into `lib/editor/timeline/` first —
the layer law already wants it there — then fix. That converts UX work into
rung-1-defended work.

| # | Issue | Status | Verified by |
|---|---|---|---|
| 01 | Multi-selection doesn't survive a drag — `beginDrag` moves one clip while Delete/Duplicate/Copy honour the whole set | todo | unit, once group-move resolution is extracted |
| 02 | "Add video layer" creates a lane `visibleTracks` then hides — the command produces no visible change | todo | unit |
| 08 | No wheel/pinch zoom, and no zoom anchoring: zooming pivots on the timeline origin, so the thing you were looking at flies off screen | todo | unit for the anchor math |
| 06 | Mobile has no zoom at all — `pxPerSec` is derived and floors at 48px/s, where one frame is 1.6pt against a 16pt handle | todo | unit for the anchor math |
| 18 | Rotating the phone rescales the timeline and drops your scroll position | todo | unit for the anchor math |
| 16 | Lanes appear/disappear as clips come and go, so rows shift vertically under the cursor | todo | unit |
| 17 | Mobile "Start position" routes through `trimClip`, so it moves the clip **and** silently reslices the source; commits on every keystroke | todo | unit |

Findings 08, 06 and 18 are one shared fix: a
`(oldPxPerUs, newPxPerUs, scrollLeft, anchorPx) → newScrollLeft` helper. Build
it once.

---

## Move 3 · needs the browser tier

Recommended: build `PLAN-P0-4` steps 1–3 **before** starting these, rather than
shipping eight changes that can only be eyeballed.

| # | Issue | Status | Verified by |
|---|---|---|---|
| 05 | Mobile cannot move a clip at all — no drag, no lane change | blocked | browser |
| 09 | Library→timeline drags show no landing preview (HTML5 DnD can't reach `timelineDragPreview`); it's the first drag any user performs | blocked | browser |
| 13 | Scrubbing into undecoded media paints the background — black reads as broken, not loading | blocked | browser |
| 19 | Selection ring is 1.5px in the track's own hue; multi-select has no aggregate signal | blocked | browser |
| 21 | Dropping onto an occupied span silently opens a new lane, with no forewarning | blocked | browser |
| 24 | Trim handles are hover-only and 10px wide; on a short clip they cover it entirely | blocked | browser |

---

## Unscheduled

Real, but not yet slotted into a move.

| # | Issue | Status | Verified by |
|---|---|---|---|
| 07 | Autosave is invisible (900ms debounce, no save state) and nothing guards the tab — no `beforeunload` anywhere | todo | unit + browser |
| 12 | `showToast` is a single-slot string, so destructive actions can't offer Undo; mobile's only undo is a header icon opposite the thumb that pressed Delete | todo | unit |
| 10 | Files dropped on the timeline are rejected — only `text/x-asset-id` is accepted, though the empty state says "drag media here" | todo | browser |
| 14 | No import progress for large or many files; the Import button doesn't even go busy | todo | browser |
| 20 | Empty-lane drag doesn't scrub — one seek, then nothing, and no `beginScrub` lifecycle | todo | browser |
| 22 | `select-none` on the app root makes the export error message uncopyable | todo | browser |
| 23 | Fixed track heights, no lane collapse — six lanes don't fit on a 13" screen | todo | browser |

---

## Cross-cutting note

In five places — drag threshold, no-op commit guard, selection ring, trim
commit, scrub lifecycle — the mobile scrubber or the preview stage already does
the right thing and the desktop timeline does not. These are not gaps in
knowledge; they are one solution solved once and not carried across. Worth
checking for the pattern before writing anything new.
