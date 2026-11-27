# UGC UI/UX progress

Plan: [ugc-ui-plan.md](ugc-ui-plan.md). The lead updates this checkpoint.

## Current checkpoint

- Updated: 2026-11-16.
- State: **Pass 2 code complete; agent walkthrough done; user acceptance
  pending.** If accepted, V1 is done (plan: "V1 ends after Pass 2").
- Pass 1: accepted by the user (browser walkthrough).
- Current pass: Pass 2 (U3 + U4). Pass 3 (U5) only on a new request.
- User priorities: quick improvement, conserve usage, caption implementation deferred.
- Active file owners: none.
- Next action: user runs the Pass 2 walkthrough to accept V1.

## Post-V1 cleanup (2026-11-27)

- Overlays tool removed; overlay clips edit in Media (`D-009`).
- Captions tool removed; captions are a section of Text (`D-010`). Three tools:
  Media, Text, Music. Caption clips and caption generation route to Text.
- Phone header aspect button opens the aspect sheet instead of cycling blindly;
  the sheet had been unreachable since the dock's Aspect button was removed.
- Text tool gains a third kind, **Text**: plain text at the playhead on a `text`
  lane (`addText`). The inspector no longer labels `text` clips "Hook".
- Deleted unused `HookPanel.tsx` / `CTAPanel.tsx`.
- Rungs 0–3 pass, 301 tests. Browser-checked on the shared dev server: four
  tools on desktop; Text → kind "Text" adds a `text` lane clip and shows "Text
  on timeline"; at 375×812 the header aspect button opens the aspect sheet.
- Known, not changed: overlays fade in over 350ms, so text is invisible at its
  exact start time. Plain text lands at the playhead, so it appears blank until
  the playhead moves.

## Pass 2 — U3 + U4 (2026-11-16)

U3 — media, overlays, music:
- Empty editor leads with **Add your main video**: imports AND places on the
  main lane (`addMainVideo`, one undo step; undo keeps the files in the
  library). The header Import stays library-only.
- Cards say where they land: video → **To video** / **Overlay here**; image →
  **Add overlay here**; audio → **Add music here**. With no footage yet, the
  only offer is Add to video. A hint line names the playhead time ("here").
- Overlays go on a NEW visual layer at the playhead (`addOverlayAtPlayhead`).
  Fixed: the image add path placed overlays at 0s.
- Music tool lists music on the timeline with per-clip volume and lane mute.
- Selected video clips with audio get a Volume control in the inspector.
- `setClipGain` coalesces per clip: a slider drag is one undo step.

U4 — compact timeline:
- **Fit** (whole edit in view) and **Expand/Collapse** (borrow all spare
  height; saved height untouched; zoom and selection kept) in the toolbar.
- Auto-fit once per project when it first has content. Zoom floor 12 → 2 px/s
  so a 3-minute clip can actually fit (`TimelineViewport.fitZoom/clampZoom`).
- Main video lane is taller (68px) and bold; empty kept lanes say "empty" and
  dim. Selected clip timing shows in the toolbar (start → end · duration).
- Desktop tool rail scrolls when the middle row is short (expanded timeline).

Found and fixed during the walkthrough:
- Shortcuts died while a slider kept focus (⌘Z after a volume drag did
  nothing). Now only text fields own every key → INV-UI-002.
- Mobile scrubber playhead drew over open sheets (z-index tie); scrubber now
  `isolate`s its stacking context.
- Card placement buttons are 44px on phones.

Verified in the in-app browser (1024×768 and 390×844), synthetic 12s video +
6s WAV: first-use import placed at 0s and auto-fit; headline typed and added
at 0–3s; two caption segments edited with transcript retained; overlay added at
4.1s on a new B-roll lane (Main untouched, preview composited it under the
caption); music added at 4.1s, volume dragged (one undo step); main clip
trimmed by handle then ⌘Z restored; Fit 250→51.5 px/s; Expand 220→490px and
back; reload restored everything; export at 720p completed (MP4 H.264+AAC,
720×1280, 16.09s, 1.57 MB — inspected in-page, not downloaded). Phone: no
horizontal overflow, actions reachable in Media/Music sheets.
NOT checked: 1440×900, 200% zoom, audio audibility, export visual content
frame by frame, real-device touch.
Checks: typecheck, 295 tests, lint, build.

## Pass 1 acceptance fix — single mobile nav (2026-11-16)

Pass 1 put the shared tool row on mobile but left MobileDock's old project mode
in place, so phones showed two stacked nav bars: Media/Captions/Text twice with
different meanings (dock "Text" = headline only, dock "CTA" = Text tool), Aspect
duplicating the header button, and the row lighting the last-used tool while
no sheet was open. Fixed (this pulls one item forward from U5):
- ToolNavigation is the only mobile nav; on mobile it lights a tool only while
  its sheet is open. Desktop highlighting is unchanged.
- MobileDock is now the clip action strip only (renders null with no
  selection), sitting between the scrubber and the tool row. "Edit Text" now
  also covers `text` tracks.
- Play/Pause moved into the scrubber toolbar, so it is present with and
  without a selection.
- Verified in the in-app browser at 375×812 with a synthetic clip: one nav,
  one visible Play, clip strip appears on select, Captions lights while its
  sheet is open and clears on close, Play starts playback. Desktop (1024) rail
  unchanged. Typecheck, 278 tests, lint, build pass.

## Delivered

- Stable Media / Text / Music navigation (Overlays folded into Media and
  Captions into Text, 2026-11-27), one collapsible
  working panel, and a 220px default timeline (saved size still wins).
- Selection stays independent of the task. A mismatched selection has an explicit
  Edit action; matching media/audio controls appear in the working panel.
- Type-first headline/CTA entry using existing actions, secondary demo suggestions,
  existing text styling/timing, and honest placement labels.
- Transcript stays mounted beside selected-segment editing; global styles are
  labeled All captions. Mock transcription is explicitly identified.
- Existing mobile dock/sheet actions map to the shared tools. A stable mobile tool
  row remains available with selections; playback controls remain in the dock.
- Mobile sheet focus is contained and restored, Escape closes it, and timeline
  keyboard shortcuts are suppressed while the sheet is open.

## Shared contracts

- Store: activeTool + workspaceOpen replace inspectorTool and two panel booleans.
  textKind remembers Headline/CTA choice; legacy mobile hooks/cta requests map
  to Text with the appropriate kind.
- mobileSheetPanel is workspace or a utility sheet, never a second active tool.
- Workspace is mounted once across desktop/mobile. Tool containers stay mounted,
  hidden and inert when inactive, with independent scroll positions.
- Workspace is keyed by project.id to reset drafts on project changes.
- TextPanel accepts optional controlled kind/onKindChange and initialKind fallback.
  Its single text draft survives both tool and Headline/CTA switches.

## Changed files

Paths below are relative to the workspace:
- src/components/editor/{Editor,EditorHeader,Sidebar,Inspector,InspectorContent,Workspace}.tsx
- src/components/editor/mobile/{MobileDock,MobileSheet}.tsx
- src/components/editor/panels/{TextPanel,HookPanel,CTAPanel,OverlayEditor}.tsx
- src/components/editor/panels/{CaptionPanel,CaptionInspector,MediaPanel}.tsx
- src/components/editor/timeline/Timeline.tsx (explicit Edit routing only)
- src/lib/stores/{editorStore,workspace}.ts
- tests/unit/editorStore.test.ts
- docs/{ugc-ui-plan,ugc-ui-progress,invariants,decisions}.md

## Verification

- Restored baseline: typecheck, 276 tests, and lint passed.
- Final: typecheck, 278 tests in 22 suites, lint, production build, and
  git diff --check passed.
- Build warns about chunk size and TextRenderer's mixed static/dynamic imports.
- Browser launcher preview_start is not exposed; no app was listening on 5173.
  No replacement browser infrastructure was added.
- NOT observed: 1440×900, 1024×768, 390×844; 200% zoom; keyboard/focus;
  existing-project tool switching, draft retention, caption editing, mobile sheets.
  Browser acceptance, rendering, playback, and export remain unverified.
- Leaving-better: INV-UI-001 + two navigation/history regression tests; documented
  shared workspace lifetime decision and dependency-install surprise.

## Task status

| Task | Status | Remaining |
|---|---|---|
| U1 — workspace shell | Accepted | — |
| U2 — text/caption workspace | Accepted | — |
| U3 — media/music workflow | Code complete, agent-walked | User acceptance |
| U4 — compact timeline | Code complete, agent-walked | User acceptance |
| U5 — responsive polish | Not started | Pass 3 |
