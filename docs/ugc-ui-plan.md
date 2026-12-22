# UGC editor UI/UX delivery plan

**Status:** Pass 1 code complete; browser acceptance pending. Updated 2026-09-28.
**User priority:** get a useful UI improvement quickly, then polish gradually.
**Constraint:** conserve the user's Plus allowance; caption implementation can wait.

## Start here

Read `AGENTS.md`, [the progress file](ugc-ui-progress.md), the design contract
below, and only your assigned task. Use `rg` to open the relevant code. Do not
repeat the product audit or read `editorStore.ts` end-to-end.

Implement **one pass per requested work session**. Finish its checks and update
the progress file before ending. The plan does not schedule future runs or
authorize implementation by itself. A later request to start a pass authorizes
its tasks and integration; routine choices inside that scope need no reconfirmation.

Before the first code edit, restore dependencies with `npm ci` using the existing
`package-lock.json` and establish the baseline. Planning-time checks found
missing React/mediabunny/Zustand dependencies. Do not mistake the resulting
type/test failures for regressions introduced by the UI work.

## Outcome and scope

A creator can add a main video, type a headline, add an image/video overlay,
adjust existing music volume, and find caption controls without learning the
editor's internal track types. Every pass leaves the editor usable.

Preserve the current renderer, project format, history, persistence, and export.
Reuse the existing UI primitives, icons, colors, and timeline implementation.
This is an interaction and layout improvement, not a visual rebrand.

**Deferred:** new caption timing/style capabilities, audio
ducking/fades/looping, stock libraries, source attachments,
saved creator templates, new render effects, store rewrites, a full browser
control plane, and a second timeline engine. Do not add controls for these.
(Real transcription and closing gaps on delete were on this list; both shipped
2026-12-22 → D-012, `INV-TIME-004`.) Placeholder captions in older projects must
stay honestly identified.

## Design contract

- **Desktop:** header; stable tool rail; one working panel; dominant preview;
  existing timeline below. Remove the default competition between a permanently
  open media library and a separate inspector. The working panel can collapse.
- **Tools:** Media, Text, Music. Text creates headlines, CTAs and plain text,
  and holds a Captions section (see `D-010`). Overlays are placed from Media
  (see `D-009`); Music is a focused
  view of imported media, not a new library. Use visible labels alongside
  unfamiliar icons.
- **Task and selection are separate.** Clicking a clip never removes the tool
  navigation or silently replaces the active workspace. Matching selections
  reveal their controls in that workspace. A different selection gets a small
  summary and explicit `Edit …` action that opens its tool.
- Keep play/pause, undo/redo, export, and the current selection discoverable.
  Do not require deselection to reach project tools. Do not reset an unfinished
  text draft or transcript position merely because another tool was opened.
- **First use:** `Add your main video` imports and places the first video using
  existing store actions. Regular library import remains distinct from placement.
- **Text:** type first; choose Headline or CTA; add; edit. AI suggestions are a
  secondary option. Existing start/end placement is labeled honestly.
- **Captions:** a section of the Text tool, not a tool. Retain the transcript
  while selecting/editing a segment. Label
  existing style settings `All captions`; do not imply per-word/per-clip styling.
- **Timeline:** compact initial height; readable main-video lane and populated
  supporting lanes; obvious expand and fit controls. Empty-lane presentation
  must not delete tracks or change the project. Keep a lane stable during a drag.
- **Mobile:** preserve a visible preview, use existing dock/sheet primitives,
  keep task labels consistent, and never remove the only playback control.
  Desktop changes must not break mobile while mobile polish is pending.
- Preserve keyboard focus and shortcuts, accessible labels, reduced-motion
  behavior, and usable zoom. Aim for 44px touch hit areas, 14px working-panel
  body text, and 12px secondary labels; use existing tokens where possible.

## Delivery cadence

Calendar ranges are targets from the first implementation session, not guaranteed
completion times. Usage availability and observed regressions govern the pace.

| Pass | Target | Tasks | Reviewable result |
|---|---|---|---|
| 1 — useful first draft | Next work session; day 1 target | U1 + U2, integrate and inspect | Stable tools, one panel, larger preview, straightforward text entry, persistent transcript |
| 2 — finish the common workflow | One session on days 2–3 | U3 + U4, integrate and inspect | Obvious media placement, accessible music controls, compact timeline |
| 3 — usability polish | One small session during days 4–7 | U5 + one review | Responsive consistency, keyboard/focus fixes, copy and spacing cleanup |

**V1 ends after Pass 2**, provided its acceptance checks pass and mobile has no
regressions. Pass 3 improves it using actual feedback. Later work is one observed
friction point per session; do not automatically expand the roadmap.

If a pass is too large for the available allowance, finish the smallest coherent
task, verify it, and checkpoint the remainder. Never leave a half-wired shell as
a completed milestone. Reserve the final part of each session for integration
and checks rather than starting another feature.

## Agent ownership and spending rules

- **Lead/integrator:** owns `Editor.tsx`, `EditorHeader.tsx`, `Sidebar.tsx`,
  `Inspector.tsx`, `InspectorContent.tsx`, new workspace routing/configuration,
  `editorStore.ts`, `globals.css`, shared types/primitives, and progress updates.
- **One helper at a time:** owns exactly the task files assigned below. Use a
  second agent only for genuinely independent work; concurrency reduces waiting,
  not necessarily allowance use. No recursive delegation or separate research team.
- Pass 1: lead builds U1 while helper builds U2. Pass 2: lead builds U3 while
  helper builds U4. Pass 3: lead builds U5; reuse the helper for one review once
  the diff is stable. The reviewer reports issues and does not race with edits.
- All work uses the same checkout unless isolation is actually needed. Assign
  exclusive file ownership before dispatch. Helpers request shared-file changes
  from the lead; they must not edit the store, global CSS, or routing themselves.
- Agree on exported component names/props before parallel work. Keep panels
  compatible with their existing entry points until the lead integrates them.
- Pass a task packet and focused context, not the entire conversation. Reuse
  existing agents with useful context. Keep handoffs to about 200 words plus paths.
- No repeated whole-repo scans, design alternatives, dependency additions, broad
  refactors, screenshot galleries, or unrelated bug fixing during these passes.
- Keep current model settings unless the user requests a change. Do not infer a
  fixed token budget from subscription price or silently buy credits/use resets.
- At session boundaries, check current usage if available; do not poll it after
  every action. Compare with the previous checkpoint to learn actual consumption.
  Record only percentages and timing, never account IDs or reset-credit IDs.

Plus usage varies with model, task complexity, context and tool use; the plan
therefore uses bounded tasks, not invented token quotas. See
[official usage guidance](https://learn.chatgpt.com/docs/pricing#what-are-the-usage-limits-for-my-plan).

## U1 — stable workspace shell

**Owner:** lead. **Dependency:** none.
**Read/edit:** shell files listed under ownership; store UI types/actions only.

Introduce the five-tool rail and one working panel. Initially route to existing
panels or thin adapters. Use one canonical active-tool state; selection must be
independent. Explicitly reconcile existing `InspectorTool`, panel visibility,
mobile sheet routing, and panel shortcuts rather than keeping competing states.
If MediaPanel needs optional mode/filter props for routing, the lead owns that
small change in this pass. Retain its default behavior for existing callers.

Agree on draft lifetime before dispatch: keep visited panel instances mounted
inside the active desktop/mobile layout, hide inactive panels from layout and
focus (`hidden`/`inert`), and reset them when project identity changes. Preserve
their scroll position. Do not mount duplicate desktop/mobile panels. Cross-layout
draft preservation may use small lifted UI state if needed; the lead owns that
contract and passes it to U2 before either side implements it.

Reduce the default timeline share through shell sizing, retaining its existing
resize behavior and saved user preference. Give the preview the recovered space.
Preserve current mobile behavior; avoid rewriting MobileDock during this task.

**Done when:** every tool remains reachable with a selected clip; only one working
panel occupies desktop space; opening/collapsing it does not move the playhead,
clear selection, or mutate the project; header actions and current shortcuts work.
At 390×844, existing dock/sheet actions still open the correct panels and retain
playback access; new desktop state must not misroute mobile tools.

## U2 — text entry and stable caption editing

**Owner:** helper. **Dependency:** U1 routing integration, but panel work can run
in parallel using existing store APIs.
**Own:** `panels/TextPanel.tsx` (new), `HookPanel.tsx`, `CTAPanel.tsx`,
`OverlayEditor.tsx`, `CaptionPanel.tsx`, `CaptionInspector.tsx`.

Expose a small Text panel: type a headline or CTA, then add it through `addHook`
or `addCta`. Keep generation secondary. Expose existing styling and timing with
plain labels; do not create a new text model. Headline placement near the start
and CTA placement near the end must match their labels.

Keep caption list and selected-caption editor in the same workspace. Separate
caption text/timing from the existing global style section and label its scope.
Lead removes the old selection-first routing that currently hides CaptionPanel.

**Done when:** a user can add and revise their own headline without generation;
selecting a caption retains the transcript; global style scope is visible; tool
switching preserves drafts; project mutations continue through store commands.

## U3 — purposeful media, overlays, and music

**Owner:** lead. **Dependency:** Pass 1 accepted.
**Own:** `panels/MediaPanel.tsx`, `AudioClipInspector.tsx`, thin media-mode panels,
and any necessary shared routing/store changes.

Make the empty editor's first action import and place a video. For subsequent
assets, distinguish `Add to video`, `Add overlay here`, and `Add music here`.
Route overlay placement through existing track-target/new-track actions with the
playhead time; the current generic image-add path places overlays at time zero.
Use an explicit new visual layer so a video overlay does not append to the main
video. Keep its existing audio behavior visible and expose mute/volume when useful.

Music shows imported audio, the selected track, and current volume/mute controls.
Do not advertise automatic fitting, fades, ducking, or stock search. Retain import
progress, usable error messages, empty states and undo behavior.

**Done when:** first-video entry lands visibly; image and video overlay actions
place at the intended time; music is reachable without guessing asset filters;
add and delete retain correct undo behavior. Test any changed placement semantics.

## U4 — compact, readable timeline

**Owner:** helper. **Dependency:** Pass 1; parallel with U3.
**Own:** `timeline/Timeline.tsx`, `TimelineTrackRow.tsx`, `trackTheme.tsx`,
`toolbarConfig.ts`, and directly relevant timeline presentation tests.

Improve the existing timeline's density and labels. Emphasize the main video,
reduce empty-lane noise without hiding populated layers, and offer fit/expand.
If shell props or store state are needed, send the lead the minimal contract.
Keep ordering, layer semantics, trim/split, drag/drop, snapping, locks and selection
unchanged. No second simplified timeline or new edit operation.

**Done when:** the initial project is understandable without horizontal hunting;
all populated layers remain discoverable; selected items reveal their timing;
expansion retains zoom/selection sensibly; drag targets remain reachable and do
not disappear mid-gesture. Existing timeline tests pass.

## U5 — responsive and interaction polish

**Owner:** lead, followed by helper review. **Dependency:** Pass 2 accepted.
**Own:** `mobile/MobileDock.tsx`, `MobilePanels.tsx`, `MobileSheet.tsx`,
`MobileScrubber.tsx`; lead integrates any shell/panel/global style corrections.

Align mobile tool names and selection behavior with desktop. Fix only observed
problems with focus, touch targets, text size, clipping, sheet/keyboard behavior,
empty states and wording. Reuse shared panels. Keep the preview and playback
available while editing; opening the text keyboard must not hide the editor field.

**Done when:** the same common workflow is reachable at narrow widths; keyboard
navigation and focus restoration work; no new layout overflow; feedback is
recorded and the next optional polish task is singular and concrete.

## Verification and completion

Run required typecheck, unit tests and lint after integrating each code pass.
Run the production build for shared wiring or anything render/media/worker
reachable. Batch checks once per stable integration; rerun after relevant fixes.
Do not write tests that merely mirror JSX or cosmetic spacing. Add meaningful
tests for changed state/placement/history behavior and required invariants.

Browser inspection is required to accept UI behavior: use available browser
tools or record a user-run walkthrough. Use `docs/agent-interface.md` for current
entry points, verifying tool availability first. Do not rely on its unbuilt
control plane or cite the existing assertion-free `test:e2e` as proof. Do not
turn missing browser infrastructure into a large new project in this UI pass.

At minimum inspect 1440×900, 1024×768, and 390×844; check 200% zoom and keyboard
navigation on the modified surfaces. Use one existing local fixture project,
or a minimal reusable fixture if none is available. Treat any seeded/sample
captions as sample text, not proof of transcription.

Pass 1 walkthrough: use an existing project, switch every tool with and without
a selection, type a headline, edit a caption while retaining the transcript,
switch away/back to check drafts, then verify header and mobile dock/sheet actions.

Pass 2 / full V1 walkthrough: add a video → type headline → select/edit two caption segments →
add overlay at a nonzero playhead → add audio/adjust volume → trim a clip → undo
→ switch tools → reload → open export. Verify the common workflow is reachable
at 390×844 as well as desktop before accepting V1. Pass 3 repeats only affected
scenarios plus its responsive/focus checks. Only claim playback/export correctness if
actually observed; opening a dialog does not verify export. Record unavailable
checks explicitly. Mark code complete but acceptance pending when UI verification
is unavailable; do not call that pass fully accepted.

An accepted pass has a bounded diff, passing required checks, observed acceptance
criteria, and an updated checkpoint. Each session records an invariant/test, a
surprise/decision doc update, or explicitly `none` under the repo's leaving-better rule.

## Dispatch and resume prompts

Lead: `Implement Pass 1 of docs/ugc-ui-plan.md. Read the progress file first.
Use at most one helper for U2, retain exclusive ownership of shared files, and
stop after integration, checks, and the checkpoint. Keep deferred work out.`

Helper template: `Implement U{n} from docs/ugc-ui-plan.md. You own {exact paths}.
Shared contracts: {props/API}. Read AGENTS.md and the relevant contract/task only.
Use existing store actions. Request shared-file changes from the lead. Do not
spawn agents. Report changed paths, checks, and blockers in about 200 words.`

Resume: `Continue the next unfinished task in docs/ugc-ui-progress.md, within
its current pass. Inspect existing changes first; do not repeat completed work.
Finish the pass's checks and checkpoint, then stop.`
