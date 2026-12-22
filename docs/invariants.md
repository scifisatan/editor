# Invariant registry

**The invariant is the atom of this system.** A change is safe if and only if it
violates no invariant — or violates one *deliberately*, with the registry row
updated in the same commit.

This file is the **single source of truth**. Every other document references
these by ID and never restates the rule. If you find a rule stated in prose
somewhere else, that copy is a bug: replace it with the ID.

## How to use this

- **Before editing:** `grep -n "src/lib/render/Compositor" docs/invariants.md`
  → every invariant that file owns.
- **After a test fails:** the test name maps to a row; the row's *Symptom*
  tells you what the user would have seen.
- **When changing behavior on purpose:** find the row, edit the statement,
  edit the test, note it in `docs/decisions.md`. Never silently drift.

## Anatomy of a row

| Field | Meaning |
|---|---|
| **ID** | Stable forever. Never renumber; retire with `(retired)` and a reason. |
| **Tier** | Cheapest rung that catches a violation — `type` \| `unit` \| `build` \| `browser` \| `review` |
| **Owner** | The file(s) that must uphold it |
| **Enforced by** | The test, or `—` if nothing catches it yet (these are the dangerous ones) |
| **Symptom** | What the user sees when it breaks. This is the reason the rule exists. |

**Unenforced invariants are the system's real risk surface.** They are marked
⚠️ below. Adding a test for one is always a welcome contribution.

---

## INV-TIME — the timing model

### INV-TIME-001 — Integer microseconds are the authoritative timeline unit
- **Tier:** unit · **Owner:** `src/lib/editor/model/`, all of `lib/editor/timeline/`
- **Enforced by:** `tests/unit/timing.test.ts`
- **Statement:** Every time value in `EditorProject` is an integer µs. `secondsToUs`
  **rounds** — never floors, never returns a float. Conversion to seconds happens
  *only* at the mediabunny boundary.
- **Symptom:** Floats leak into the timeline → trim/split land a fraction of a
  frame off, the export frame scheduler becomes nondeterministic, and exported
  video drifts from preview.

### INV-TIME-002 — Clip source coverage is continuous across a split
- **Tier:** unit · **Owner:** `src/lib/editor/timeline/TimelineOperations.ts`
- **Enforced by:** `tests/unit/timelineOperations.test.ts`
- **Statement:** Splitting a media clip preserves total source coverage:
  `sourceStartUs + sourceDurationUs` is continuous across the two halves.
- **Symptom:** A frame is duplicated or dropped at the cut.

### INV-VIEW-001 — A scale change holds a reference time still
- **Tier:** unit · **Owner:** `lib/editor/timeline/TimelineViewport.ts`,
  `Timeline.tsx` (`zoomTo`), `MobileScrubber.tsx`
- **Enforced by:** `tests/unit/timelineViewport.test.ts`
- **Statement:** Any change to `pxPerUs` / `pxPerSec` is paired with a
  `scrollLeft` correction that keeps a chosen time at the same viewport
  position — pointer for wheel zoom, pinch midpoint for touch, playhead or
  viewport centre otherwise. Never call `setZoom` alone.
- **Symptom:** Zoom pivoted on the timeline origin, so zooming in on a cut at
  forty seconds threw it off the right edge. On mobile, `pxPerSec` derives from
  viewport width, so rotating the phone rescaled the timeline and left the view
  pointing at a different moment.
- **Watch for:** effects that also depend on `pxPerUs` and write `scrollLeft`.
  The playhead auto-follow did, and undid the anchoring on every zoom until it
  was gated on the playhead having actually moved.

### INV-TIME-003 — Trims clamp to source duration and `MIN_CLIP_DURATION_US`
- **Tier:** unit · **Owner:** `TimelineOperations.trimClip`
- **Enforced by:** `tests/unit/timelineOperations.test.ts`
- **Statement:** `resolveTrim` is the one place that decides where a trim lands
  (neighbours, footage, minimum length). `trimClip` and both drag previews
  (`TimelineTrackRow`, `MobileScrubber`) use it. A head trim never moves the
  tail; `newStartUs` + `newDurationUs` together describe an END.
- **Symptom:** Zero-length or past-the-end clips; decoder asked for frames that
  do not exist. Pulling the head of an untrimmed clip left slid the whole clip
  along the lane, and the handle sprang back on release.

### INV-TIME-004 — Deleting footage closes the hole it leaves
- **Tier:** unit · **Owner:** `TimelineOperations.deleteClips`, `editorStore`
  (`deleteClipById`, `deleteSelectedClips`, `removeAsset`)
- **Enforced by:** `tests/unit/timelineOperations.test.ts`, `tests/unit/editorStore.test.ts`
- **Statement:** Only the main video lane (the first video lane) ripples, and
  only by the deleted clip's own span: gaps made on purpose survive. Clips on
  other unlocked lanes that start after the hole move with the footage; one that
  spans it stays whole. Captions spoken in a deleted clip go with it; captions
  made from another lane follow that lane. It is one undo step, the toast says
  how many captions went, and the playhead stays on its frame. Deleting from any
  other lane moves nothing. ⌘X leaves the space, so a paste can refill it.
- **Symptom:** Every cut left a black hole to close by hand, with captions for
  words nobody says any more hanging over it.

---

## INV-RENDER — the single render path

### INV-RENDER-001 — One renderer, two consumers
- **Tier:** review ⚠️ · **Owner:** `src/lib/render/Compositor.ts`
- **Enforced by:** — (a fork type-checks and passes every test)
- **Statement:** `renderProject()` is the *only* implementation of "what a frame
  looks like". Preview (`VideoPreview.tsx`) and export
  (`workers/export.worker.ts`) both call it. Extend it; never fork it.
- **Symptom:** Export silently diverges from preview. The user renders a video
  that does not match what they edited — and only finds out after the encode.
- **Note:** This is the most important rule in the codebase and the *least*
  mechanically defended. `compositor.test.ts` will not catch a fork.
  `PLAN-P1-4` proposes a structural guard.

### INV-RENDER-006 — Never paint an empty frame; hold the last good one
- **Tier:** review ⚠️ · **Owner:** `VideoPreview.drawFrame`
- **Enforced by:** — (needs the browser tier)
- **Statement:** When every visible media clip resolves null, the preview skips
  the paint and keeps the previous frame, flagging it with the held-frame hint.
  `INV-RENDER-002` guarantees a frame is never HALF composed; this one covers
  the case it cannot — a frame that is entirely empty.
- **Symptom:** a fast scrub across freshly imported footage, or the moments
  after a reload before sessions open, painted background only. Black reads as
  a broken decode, not as waiting — and it is also exactly what a real failure
  looks like, so the two were indistinguishable.

### INV-RENDER-002 — Renders are atomic: resolve all frames before painting
- **Tier:** unit · **Owner:** `Compositor.renderProject` (Phase 1 / Phase 2)
- **Enforced by:** `tests/unit/compositor.test.ts` — "resolves all video frames
  BEFORE painting"
- **Statement:** Every visual frame (video *and* image, incoming *and*
  transition-outgoing) is awaited in Phase 1. Phase 2 paints synchronously.
- **Symptom:** The canvas passes through a background-only state between
  frames → black/white flicker during playback.

### INV-RENDER-003 — Layer order
- **Tier:** unit · **Owner:** `Compositor.renderProject`
- **Enforced by:** `tests/unit/compositor.test.ts`
- **Statement:** background → media layers in track order (video + image;
  outgoing transition layer beneath its incoming clip) → captions → text
  overlays (`hook`, `cta`, `text`, in that order), each stacked per track.
- **Symptom:** Captions render behind video; CTAs render under hooks.

### INV-RENDER-004 — Cover-fit is centre-anchored
- **Tier:** unit · **Owner:** `Compositor`, `lib/render/previewGeometry.ts`
- **Enforced by:** `tests/unit/compositor.test.ts`, `previewGeometry.test.ts`
- **Statement:** `translate(w/2, h/2)` then `drawImage(-w/2, -h/2)`. Never
  origin-anchored.
- **Symptom:** Video pinned to the top-left corner with empty canvas beside it.

### INV-RENDER-005 — Canvas filter state never leaks
- **Tier:** unit · **Owner:** `Compositor` clip-filter block
- **Enforced by:** `tests/unit/compositor.test.ts` — "resets ctx.filter to 'none'
  before painting captions over a filtered clip"
- **Statement:** `ctx.filter` set for a clip's draw is reset immediately after,
  before captions and overlays are painted on the same context.
- **Symptom:** A clip's Vivid/Sepia look bleeds onto captions and overlays
  painted later in the same frame — the whole lower third turns sepia.

### INV-RENDER-007 — Text decoration scales with the canvas
- **Tier:** unit · **Owner:** `render/TextRenderer.ts` (`designPx`)
- **Enforced by:** `tests/unit/textRenderer.test.ts`
- **Statement:** Stroke widths, box padding and corner radii are authored in
  pixels of a 1080-short-side canvas and scaled to the real one. Font sizes are
  already canvas fractions.
- **Symptom:** The same caption had a 1.5× heavier outline in a 720p export than
  in the 1080p preview.

---

## INV-CAPTION — caption semantics

### INV-CAPTION-001 — Word timings are CLIP-RELATIVE
- **Tier:** unit · **Owner:** `model/types.ts` (`CaptionWord`),
  `TimelineOperations`, `render/TextRenderer.ts`
- **Enforced by:** `tests/unit/timelineOperations.test.ts`,
  `tests/unit/textRenderer.test.ts`
- **Statement:** `CaptionWord.startUs/endUs` are offsets from the owning clip's
  `startUs`. `TextRenderer` highlights against the clip's **local** time.
  Therefore: `trimClip` shifts and clips words; `splitClipAt` re-times the right
  half; `updateCaptionText` reconciles via `reconcileCaptionWords`;
  `hydrateFromSaved` migrates legacy absolute-timing projects.
- **Symptom:** Move or trim a caption clip and the karaoke/highlight animation
  desyncs from the words — highlighting a word seconds before or after it is
  spoken.
- **⚠️ Historical note:** an earlier revision of `tests/README.md` asserted the
  opposite ("keep word timings **absolute**"). That was false, and it sat next
  to the correct statement in the same file. This row is the truth; the code
  agrees with it. Cited in `docs/decisions.md#surprise-ledger`.

### INV-CAPTION-002 — Splits partition words by spoken midpoint
- **Tier:** unit · **Owner:** `TimelineOperations.splitClipAt`
- **Enforced by:** `tests/unit/timelineOperations.test.ts`
- **Statement:** A word belongs to the half containing its midpoint; each half's
  `text` is rebuilt from its own word list.
- **Symptom:** Words duplicated across both halves, or text that disagrees with
  the words actually highlighted. (This logic shipped with a duplication bug.)

### INV-CAPTION-003 — Caption clips cannot be split below `MIN_CLIP_DURATION_US`
- **Tier:** unit · **Owner:** `TimelineOperations.splitClipAt`
- **Enforced by:** `tests/unit/timelineOperations.test.ts`
- **Symptom:** Empty caption clips that render nothing and cannot be selected.

### INV-CAPTION-004 — A caption is always fully inside the frame
- **Tier:** unit · **Owner:** `render/TextRenderer.ts` (`fitCaptionLayout`)
- **Enforced by:** `tests/unit/textRenderer.test.ts`
- **Statement:** `positionY` is where the block wants its centre. A block that
  would cross an edge slides back inside; the font shrinks only when one word is
  wider than the column or the block is taller than the frame.
- **Symptom:** The default style lost its last line off the bottom of the video.

### INV-CAPTION-005 — Placeholder captions are labelled until rewritten
- **Tier:** unit · **Owner:** `editorStore` (`generateCaptions`,
  `updateCaptionText`), `CaptionPanel`, `ExportDialog`
- **Enforced by:** `tests/unit/editorStore.test.ts`
- **Statement:** Projects made before real transcription hold captions marked
  `sample: true`. The panel and the export dialog warn while any remain; editing
  the text clears the flag, regenerating replaces them, merging keeps it. Nothing
  sets the flag any more.
- **Symptom:** Canned sentences presented as a transcript, published by mistake.

### INV-CAPTION-006 — Generated captions hold only words that were said, on this device
- **Tier:** unit (audio selection, noise, cancel, retry); running the real model
  is **manual** · **Owner:** `ai/speech.ts`, `ai/whisperProvider.ts`,
  `workers/transcribe.worker.ts`
- **Enforced by:** `tests/unit/transcription.test.ts`, `tests/unit/editorStore.test.ts`
- **Statement:** Silence is never sent to the model, and what it makes of music
  or noise is discarded. No speech found leaves existing captions alone. Audio
  never leaves the browser; the model and runtime are pinned, and once cached
  need no network. Cancelling terminates the worker.
- **Symptom:** A silent clip captioned "you", a song captioned "Music"; captions
  failing offline although the model was already downloaded.

### INV-CAPTION-007 — Captions land where the footage is now
- **Tier:** unit · **Owner:** `timeline/captionPlacement.ts`, `editorStore.generateCaptions`
- **Enforced by:** `tests/unit/captionPlacement.test.ts`, `tests/unit/editorStore.test.ts`
- **Statement:** Transcription runs for seconds to minutes with the editor live.
  Phrases are anchored to source time and placed on the track as it is when they
  arrive: moved, trimmed, split or deleted clips are followed. Finishing never
  changes the open panel or the selection.
- **Symptom:** Captions over the wrong words after trimming a clip mid-way.

---

## INV-DECODE — frame service

### INV-DECODE-001 — The decoder never races ahead of the playhead
- **Tier:** unit · **Owner:** `src/lib/media/SequentialFrameReader.ts`
- **Enforced by:** `tests/unit/sequentialFrameReader.test.ts` test **A**
- **Statement:** The lookahead bound is checked *before* pulling a frame, not
  after.
- **Symptom:** The "DJ scratch" bug. Decoding is ~50× real time, so served
  frames drifted up to 440 ms into the future, then snapped backward on
  restart — the preview visibly bounced.

### INV-DECODE-002 — Repeated requests for one timestamp serve the same frame
- **Tier:** unit · **Owner:** `SequentialFrameReader`
- **Enforced by:** `sequentialFrameReader.test.ts` test **C**
- **Symptom:** A paused preview slowly crawls forward on its own.

### INV-DECODE-003 — Backward seeks restart via keyframe seek
- **Tier:** unit · **Owner:** `SequentialFrameReader`
- **Enforced by:** `sequentialFrameReader.test.ts` test **D**
- **Statement:** Encoded frames are not independently decodable; a backward seek
  must re-enter at a keyframe.
- **Symptom:** Garbled/green frames, or a decoder error, when scrubbing left.

### INV-DECODE-004 — Container rotation is baked into decoded bitmaps and metadata uses display dimensions
- **Tier:** unit · **Owner:** `src/lib/media/SequentialFrameReader.ts`
  (`videoSampleToBitmap`), `src/lib/media/MediaEngine.ts` (`probe`,
  `getVideoDisplayDimensions`), `src/lib/editor/services/mediaLibrary.ts`
  (`restoreAssets`)
- **Enforced by:** `tests/unit/sequentialFrameReader.test.ts`
  ("videoSampleToBitmap orientation"), `tests/unit/mediaOrientation.test.ts`
- **Statement:** WebCodecs decodes video frames in raw coded/sensor orientation,
  while MP4/MOV `tkhd` rotation lives on `VideoSample.rotation` and is ignored by
  `createImageBitmap`. Whenever `sample.rotation !== 0`, `videoSampleToBitmap`
  must bake the rotation (and any `maxDimension` downscale) via `sample.draw()`
  onto a worker-safe `OffscreenCanvas` sized to `displayWidth × displayHeight`
  — never passing rotated display dimensions to `createImageBitmap` on an
  unrotated frame. `MediaEngine.probe()` records `getDisplayWidth()` /
  `getDisplayHeight()` (not raw `codedWidth` / `codedHeight`), and
  `mediaLibrary.restoreAssets()` refreshes video dimensions from the opened
  track so older saved projects heal on load.
- **Symptom:** Portrait phone videos (coded landscape with 90°/270° rotation) or
  rotated landscape videos rendered sideways, squashed into transposed preview
  dimensions, or in the wrong orientation in preview and export, while the
  `TransformGizmo` selection overlay showed the opposite orientation from the
  rendered video frame.

---

## INV-RES — resource ownership

### INV-RES-001 — Media blobs are persisted at import and removal ONLY
- **Tier:** review ⚠️ · **Owner:** `lib/editor/services/mediaLibrary.ts`
- **Enforced by:** — (`PLAN-P1-3` proposes a call-count test)
- **Statement:** Never persist media from `execute()`.
- **Symptom:** The caption inspector fires `execute()` per keystroke. Persisting
  there rewrote **every source video into IndexedDB on every character typed** —
  the editor froze while typing a caption.

### INV-RES-002 — Bitmap ownership at the render boundary
- **Tier:** unit · **Owner:** `Compositor` (`options.releaseFrame`),
  `VideoPreview.tsx`, `workers/export.worker.ts`
- **Enforced by:** `tests/unit/compositor.test.ts`
- **Statement:** `renderProject` hands each resolved bitmap to
  `options.releaseFrame` after painting. **Preview omits it** — its LRU cache
  owns the bitmaps. **The export worker supplies it** — it has no cache.
  Symmetrically, in `SequentialFrameReader`: frames evicted from the buffer go to
  `onFrame` (callee owns them); the returned bitmap is a fresh clone (caller
  closes it).
- **Symptom:** Omitting it in the worker leaks one full-resolution bitmap per
  frame — a 60-second 1080p export exhausts memory and the tab dies mid-encode.
  Adding it in preview closes bitmaps the cache still holds → blank frames.

### INV-RES-003 — Explicit release of decoder resources
- **Tier:** review ⚠️ (LRU part: unit) · **Owner:** `lib/media/MediaEngine.ts`,
  `FrameCache.ts`, `export.worker.ts`
- **Enforced by:** `tests/unit/frameCache.test.ts` (LRU replace + eviction);
  the rest is review
- **Statement:** `VideoSample.close()`, LRU eviction, decoder iterator teardown,
  and worker termination are all explicit. Nothing relies on GC. Overwriting an
  LRU key disposes the old value; `MediaEngine.requestFrame` never overwrites a
  cached key at all — it closes the incoming, unshared bitmap instead, so a
  frame mid-paint is never closed under a render.
- **Symptom:** Memory climbs across a session until the tab is killed. The
  served clone and the later-evicted buffer frame for one timestamp share a
  cache key; replacing silently orphaned one full-res bitmap per collision,
  per clip — playback with several clips slowed down as it ran.

### INV-PERSIST-001 — Unsaved work is visible, and blocks the tab closing
- **Tier:** review ⚠️ · **Owner:** `editorStore.scheduleAutosave`,
  `EditorHeader.SaveIndicator`, `Editor.tsx` (`beforeunload`), `ExportDialog`
  (`isExporting`)
- **Enforced by:** — (the guard itself needs the browser tier; `PLAN-P0-4`)
- **Statement:** `saveState` covers the 900ms debounce window as well as the
  write, because during it the edit is real and unsaved. `beforeunload` refuses
  while `saveState` is `saving`/`error` or an export is running.
- **Symptom:** closing the tab within 900ms of the last edit lost it with no
  warning. Nothing rendered save state at all, and a failed write — quota
  exceeded is the realistic one — was only `console.warn`ed. For an editor with
  no account and no cloud, "is my work safe?" is the whole trust question.

### INV-PERSIST-002 — Work the browser could not store is never lost quietly
- **Tier:** unit · **Owner:** `editorStore` (`persistAsset`, `flushAutosave`,
  `returnToProjects`, `saveNow`), `mediaLibrary` (`persist`, `restoreAssets`)
- **Enforced by:** `tests/unit/multiProject.test.ts`
- **Statement:** A refused media write lands in `unstoredAssetIds`: the header
  says so, the tab refuses to close, and ⌘S retries. Leaving for Projects after a
  failed save needs an explicit "Leave anyway". An asset whose file cannot be
  read back stays in the project and is listed in `missingAssetIds`.
- **Symptom:** `persist` swallowed quota errors, so the header read "Saved" for a
  video that was gone on reload. `restoreAssets` then dropped the asset, and the
  next autosave erased the reference for good.

### INV-RES-004 — Media outlives every history state that can reach it
- **Tier:** unit · **Owner:** `lib/stores/editorStore.ts`
  (`releaseUnreachableAssets`), `lib/editor/services/mediaLibrary.ts`,
  `lib/editor/services/commandHistory.ts` (`reachableProjects`)
- **Enforced by:** `tests/unit/editorStore.test.ts`
- **Statement:** A media file or decode session may only be released once **no
  reachable history state** names its asset. Never tear media down beside an
  `execute()` that is itself undoable — release it by sweeping
  `history.reachableProjects` instead.
- **Symptom:** `removeAsset` used to call `mediaLibrary.remove()` and
  `previewAudio.forgetAsset()` directly after its `execute()`. The clip removal
  was undoable; the teardown was not. ⌘Z restored clips whose `assetId` no
  longer resolved — they **rendered black in the preview and were silently
  dropped from the export**, with no error anywhere.
- **Known bound:** the sweep runs on removal and on `resetToNewProject`, not on
  every `execute()` (that is `INV-RES-001` territory). An asset whose removal
  is evicted from the 50-entry stack therefore stays registered until the next
  sweep. Retaining a `File` handle is cheap; releasing one undo can still reach
  is not.

---

## INV-HIST — undo/redo

### INV-HIST-001 — Every mutation goes through `execute()`
- **Tier:** unit · **Owner:** `lib/editor/services/commandHistory.ts`,
  `lib/stores/editorStore.ts`
- **Enforced by:** `tests/unit/commandHistory.test.ts`,
  `tests/unit/editorStore.test.ts`
- **Statement:** clone → apply → push history. `renameProject` deliberately
  bypasses history (it is UI-only metadata).
- **Symptom:** An edit that cannot be undone — the user loses work with no
  recovery path.

### INV-HIST-002 — Validate before executing; never execute-then-undo
- **Tier:** unit · **Owner:** `editorStore.splitSelectedAtPlayhead`,
  `mergeSelectedCaptions`
- **Enforced by:** `tests/unit/editorStore.test.ts`
- **Statement:** Gate with `canSplitAt` / `canMergeCaptions` **before** calling
  `execute()`. The rollback pattern is forbidden because `execute()` clears the
  redo stack unconditionally.
- **Symptom:** Shipped bug — pressing Split with nothing selected silently
  destroyed the entire redo history.

### INV-HIST-003 — Coalescing is opt-in per command
- **Tier:** unit · **Owner:** `lib/editor/commands.ts`, `commandHistory.ts`
- **Enforced by:** `tests/unit/commandHistory.test.ts`
- **Statement:** Back-to-back commands sharing a `coalesceKey` collapse into one
  history entry. Discrete actions omit the key.
- **Symptom:** Typing a 40-character caption creates 40 undo steps.
- **Also keyed:** `setClipGain` (`gain:<clipId>`) — a volume slider drag is one
  step (`editorStore.test.ts`, "a volume drag is one undo step") — and
  `updateCaptionStyle` (per property), for the caption size slider.

### INV-HIST-005 — A destructive action says so, and offers the way back
- **Tier:** unit · **Owner:** `editorStore` (`showToast`, `undoAction`,
  `deleteSelectedClips`, `deleteClipById`, `cutSelectedClips`, `removeAsset`,
  `removeTimelineTrack`, `generateCaptions` when it replaces), `Editor.tsx` toast stack
- **Enforced by:** `tests/unit/editorStore.test.ts`
- **Statement:** Anything that makes content disappear raises a toast carrying
  an **Undo** action. The action captures `past.length` at the time it is
  created and refuses to fire once history has moved on. Toasts are a queue of
  at most three, cleared whenever the project is replaced.
- **Symptom:** `showToast` took a bare string and the shell rendered one
  non-interactive div, so a delete offered nothing. On desktop ⌘Z covered it;
  on mobile the only undo is a 15px header icon diagonally opposite the thumb
  that just pressed Delete in the dock, so a one-handed user had to re-grip the
  phone to take back an accident. `removeAsset` additionally never said how
  many clips it was about to take with it.
- **Why the depth check:** without it a stale toast is a trap — delete a clip,
  make two more edits, press the Undo still on screen, and you revert the
  wrong thing.

### INV-HIST-004 — Failed operations do not corrupt the stacks
- **Tier:** unit · **Owner:** `commandHistory.ts`
- **Enforced by:** `tests/unit/commandHistory.test.ts`
- **Symptom:** Undo stops working, or undoes something that never happened.

---

## INV-STORE — store integrity

### INV-STORE-001 — Store state and `CommandHistory` never desync
- **Tier:** unit · **Owner:** `lib/stores/editorStore.ts`
- **Enforced by:** `tests/unit/editorStore.test.ts` (its `beforeEach` uses
  `replaceProject`, which is itself the demonstration)
- **Statement:** Mutate the project only via `execute()`, `replaceProject()`, or
  `resetToNewProject()`. Never `setState({ project })`.
- **Symptom:** Undo restores a project the UI never showed; edits vanish.

### INV-STORE-002 — Track locks hold on every path
- **Tier:** unit · **Owner:** `editorStore.trackOfClip` and every clip-mutating action
- **Enforced by:** `tests/unit/multiTrack.test.ts`
- **Statement:** A lock is checked at the *store action*, not at the row's drag
  handler — because gizmo transforms, inspector edits and clipboard paste all
  reach the same clips by other routes.
- **Symptom:** A "locked" lane that a user can still edit via the inspector.

### INV-STORE-005 — A layer is never created without something to put on it
- **Tier:** unit · **Owner:** `editorStore.moveClipToNewTrack`,
  `dropAssetToNewTrack`, `Timeline.tsx` (`PhantomLaneRow`, `visibleTracks`)
- **Enforced by:** `tests/unit/editorStore.test.ts`
- **Statement:** Every route that adds a lane adds it *with* its clip, in one
  `execute()`, so the lane and its contents undo together. A drag that would
  create a lane previews it as a **phantom row** — drawn, never in the project,
  real only if the drop is finalised. Only `video` and `audio` lanes stack.
- **Symptom:** `addTimelineTrack` created an empty track and `visibleTracks`
  hid it, so the "Add video layer" context-menu item produced no perceptible
  change whatsoever while silently growing the undo stack. Both commands are
  gone; do not reintroduce a bare lane-creation action.
- **Companion rule:** a lane stays visible while any reachable history state
  shows it holding a clip. The old rule hid a lane the moment its last clip
  left, which shifted every row below it mid-gesture.

### INV-STORE-004 — A multi-clip drag is a rigid translation
- **Tier:** unit · **Owner:** `TimelineOperations.resolveGroupMoveUs`,
  `editorStore.moveClips`, `TimelineTrackRow` (`groupIds`)
- **Enforced by:** `tests/unit/groupMove.test.ts`,
  `tests/unit/editorStore.test.ts`
- **Statement:** Every clip in the selection moves by the SAME offset or none
  of them do. The offset is clamped to the least room any member has against
  its own lane's unselected neighbours; selected clips are never obstacles to
  each other. One `execute()` per gesture, so undo restores the group at once.
- **Symptom:** `beginDrag` used to close over a single clip, so dragging one of
  three selected clips moved only that one while the other two stayed put —
  and stayed highlighted. Delete, Duplicate, Copy and Cut all honoured the full
  selection, so "selected" meant the group for four verbs and one clip for the
  fifth, and no single rule could be learned.
- **Do not** fix this by looping `moveClip`: each call re-corrects through
  `findClosestFreeStartUs` independently, so some members land and others get
  pushed elsewhere, silently destroying the spacing the selection preserved.

### INV-STORE-003 — Audio assets route to audio tracks
- **Tier:** unit · **Owner:** `editorStore.addAssetToTimeline` / `dropAsset*`
- **Enforced by:** `tests/unit/editorStore.test.ts` — "audio asset routing"
- **Symptom:** An MP3 lands on the video lane, where the compositor tries to
  draw it and the mixer ignores it — silent, invisible clip.

---

## INV-AUDIO — audio is a first-class timeline concern

### INV-AUDIO-001 — The AudioContext clock is the playback clock
- **Tier:** unit · **Owner:** `lib/editor/playback/PlaybackController.ts`
- **Enforced by:** `tests/unit/playbackController.test.ts`
- **Statement:** `play()` anchors the playhead to `getAudioClockUs()` and derives
  every subsequent frame position from it. rAF deltas are the **fallback only**
  when no audio clock exists. Never reintroduce pure rAF-delta accumulation.
- **Symptom:** Under load, rAF deltas accumulate error — video drifts away from
  audio, and preview no longer matches the exported file.

### INV-AUDIO-002 — `collectAudioEvents` gathers from video *and* audio tracks
- **Tier:** unit · **Owner:** `lib/media/audioMix.ts`
- **Enforced by:** `tests/unit/audioMix.test.ts`
- **Statement:** Embedded audio on video clips counts, in chronological order,
  honouring the `hasAudio` predicate (video assets may be silent).
- **Symptom:** Exported video is missing the audio from its own video clips.

### INV-AUDIO-003 — Overlapping clips mix additively with per-clip gain
- **Tier:** unit · **Owner:** `audioMix.renderTimelineAudio`
- **Enforced by:** `tests/unit/audioMix.test.ts`
- **Statement:** One `OfflineAudioContext` source node per clip; `gain` applies
  per clip; muted tracks are excluded.
- **Symptom:** Music ducks out under voiceover instead of mixing; volume
  sliders do nothing in the export.

### INV-AUDIO-004 — Preview and export audio paths change together
- **Tier:** review ⚠️ · **Owner:** `services/previewAudio.ts` + `audioMix.ts`
- **Enforced by:** — (two paths, one meaning; `PLAN-P1-5` proposes a shared
  schedule function)
- **Statement:** Preview reschedules on play, on seek-while-playing, on every
  loop wrap, and (debounced) when an edit during playback changes
  `collectAudioEvents`; export renders the full mix and feeds the encoder in
  chunks. **If either changes, test both.** Preview sources start on the clock
  value the playhead is anchored to: any scheduling lead is audible lag.
- **Partly enforced:** the loop and edit cases, in `playbackController.test.ts`
  and `editorStore.test.ts`.
- **Symptom:** The mix you hear while editing is not the mix in the file. A
  looping preview was silent from its second pass; muting a lane during playback
  did nothing until the next pause.

---

## INV-EXPORT — encode strategy

### INV-EXPORT-001 — Strict codec fallback order
- **Tier:** unit · **Owner:** `lib/media/export/codecStrategy.ts`
- **Enforced by:** `tests/unit/codecStrategy.test.ts`
- **Statement:** MP4/H.264+AAC → WebM/VP9+Opus → WebM/VP8+Opus. Probe with
  `canEncodeVideo` / `getFirstEncodableAudioCodec` before committing.
- **Symptom:** The encoder is handed a config the browser cannot support and
  the export fails after the user has waited through the render.

### INV-EXPORT-002 — Never drop audio to preserve MP4
- **Tier:** unit · **Owner:** `codecStrategy.ts`
- **Enforced by:** `tests/unit/codecStrategy.test.ts`
- **Statement:** If AAC is unavailable, fall down to WebM **with** audio rather
  than emitting a silent MP4.
- **Symptom:** A silent export, discovered only on upload.

### INV-EXPORT-003 — The React thread never blocks on export
- **Tier:** review ⚠️ (cancel: unit) · **Owner:** `lib/media/export/ExportService.ts`,
  `lib/workers/export.worker.ts`
- **Enforced by:** `tests/unit/exportService.test.ts` for cancel; the rest is
  browser tier, see `docs/agent-interface.md`
- **Statement:** The full decode → compose → encode → mux pipeline runs in the
  worker. Progress and cancellation cross the bridge as messages. The audio mix
  runs before the worker exists, so cancelling then aborts the job directly.
- **Symptom:** The UI freezes for the length of the export; cancel does nothing.

### INV-EXPORT-004 — A finished export is only offered while it matches the timeline
- **Tier:** review ⚠️ · **Owner:** `components/editor/export/ExportDialog.tsx`
- **Enforced by:** — (needs the browser tier)
- **Statement:** The done screen survives a close, but falls back to settings as
  soon as the project differs from the one rendered.
- **Symptom:** Export, edit, Export again: the dialog handed out the old cut.

---

## INV-LAYER — structural boundaries

### INV-LAYER-001 — Imports point downward only
- **Tier:** review ⚠️ · **Owner:** the whole tree
- **Enforced by:** — (`PLAN-P0-3` proposes a lint rule; today this holds only
  by convention and is true as of this writing)
- **Statement:** L0 model ← L1 pure ← L2 services ← L3 store ← L4 components.
  In particular: **zero React imports** under `lib/editor/**` and `lib/render/**`.
- **Symptom:** The domain becomes untestable in Node, unit tests need a DOM,
  and the 0.9s test rung is lost.

### INV-LAYER-002 — Worker-reachable modules are DOM-free
- **Tier:** build · **Owner:** everything reachable from
  `lib/workers/export.worker.ts`
- **Enforced by:** `npm run build` (the worker is bundled via
  `new Worker(new URL(...))`; a DOM reference in a shared module fails there)
- **Statement:** No `document`, no `window`, no React in `lib/render/**` or the
  shared parts of `lib/media/**`. `TextRenderer` in particular must stay
  DOM-free — it runs on `OffscreenCanvas` inside the worker.
- **Symptom:** Export throws `document is not defined` at runtime, after the
  user clicked Export. **Typecheck and unit tests both pass.** This is why
  rung 3 exists.

### INV-LAYER-003 — The store exposes actions, not services
- **Tier:** review ⚠️ · **Owner:** `lib/stores/editorStore.ts`
- **Enforced by:** —
- **Statement:** Components never import `commandHistory`, `mediaLibrary` or
  `previewAudio` directly. The store is the only door.
- **Symptom:** Two sources of truth for the same state; the façade stops being
  refactorable.

---

## INV-TELEM — observability contract

### INV-TELEM-001 — Telemetry is a no-op without keys, and never throws
- **Tier:** unit · **Owner:** `lib/telemetry/`
- **Enforced by:** `tests/unit/telemetry.test.ts`
- **Statement:** Absent `VITE_POSTHOG_KEY` / `VITE_SENTRY_DSN`, both SDKs are
  dead-code-eliminated. Every capture path swallows its own errors.
- **Symptom:** Analytics failure takes down the editor.

### INV-TELEM-002 — Per-frame events are aggregated locally, never sent
- **Tier:** unit · **Owner:** `lib/telemetry/frameStats.ts`
- **Enforced by:** `tests/unit/telemetry.test.ts`
- **Statement:** Frame times are sampled via rAF deltas during a gesture and
  reduced to **one** summary event per gesture (`scrub_ended` / `playback_ended`).
  Never one event per frame or per mousemove.
- **Symptom:** A 10-second scrub emits 600 events; the ingest bill and the
  main thread both suffer.

### INV-TELEM-003 — Every event carries session, project and complexity
- **Tier:** unit · **Owner:** `lib/telemetry/session.ts`, `complexity.ts`
- **Enforced by:** `tests/unit/telemetry.test.ts`
- **Statement:** `editor_session_id` + `project_id` + the project-complexity
  model ride on every event, and are mirrored onto Sentry tags.
- **Symptom:** A performance regression cannot be correlated with project size,
  and a Sentry exception cannot be joined to its PostHog session.

---

## Index by file

| File | Invariants |
|---|---|
| `lib/editor/model/` | INV-TIME-001 |
| `lib/editor/timeline/TimelineViewport.ts` | INV-VIEW-001 |
| `lib/editor/timeline/TimelineOperations.ts` | INV-TIME-002/003/004, INV-CAPTION-001/002/003/005, INV-STORE-004 |
| `lib/editor/timeline/captionPlacement.ts` | INV-CAPTION-001/007 |
| `lib/editor/ai/speech.ts`, `ai/whisperProvider.ts`, `lib/workers/transcribe.worker.ts` | INV-CAPTION-006, INV-LAYER-002 |
| `lib/editor/commands.ts`, `services/commandHistory.ts` | INV-HIST-001…004, INV-RES-004 |
| `lib/editor/services/mediaLibrary.ts` | INV-RES-001, INV-RES-004, INV-DECODE-004, INV-PERSIST-002 |
| `lib/editor/services/previewAudio.ts` | INV-AUDIO-004 |
| `lib/editor/playback/PlaybackController.ts` | INV-AUDIO-001, INV-AUDIO-004 |
| `lib/render/Compositor.ts` | INV-RENDER-001…005, INV-RES-002 |
| `lib/render/TextRenderer.ts` | INV-CAPTION-001/004, INV-RENDER-007, INV-LAYER-002 |
| `lib/media/SequentialFrameReader.ts` | INV-DECODE-001…004, INV-RES-002 |
| `lib/media/MediaEngine.ts`, `FrameCache.ts` | INV-RES-003, INV-DECODE-004 |
| `lib/media/audioMix.ts` | INV-AUDIO-002/003 |
| `lib/media/export/codecStrategy.ts` | INV-EXPORT-001/002 |
| `lib/media/export/ExportService.ts`, `lib/workers/export.worker.ts` | INV-EXPORT-003, INV-RES-002, INV-LAYER-002 |
| `lib/stores/editorStore.ts` | INV-STORE-001…008, INV-HIST-002/005, INV-RES-004, INV-PERSIST-001/002, INV-CAPTION-005/006/007, INV-TIME-004, INV-LAYER-003 |
| `lib/telemetry/` | INV-TELEM-001/002/003 |

## INV-UI — workspace continuity

### INV-UI-001 — Tool navigation is independent of selection and editing history

Switching or collapsing the working panel must preserve selection, playhead,
project identity, and undo/redo stacks. Mobile creator shortcuts resolve to the
same active tool; utility sheets do not replace it. Selecting a clip does not
change the active task.

**Failure symptom:** opening Text loses the selected clip, moves playback, or
clears redo; mobile CTA opens an unrelated panel.
**Tier:** unit — `tests/unit/editorStore.test.ts`, working panel navigation.
**Owner:** `lib/stores/editorStore.ts`, `lib/stores/workspace.ts`.

### INV-UI-002 — A focused slider or button never swallows editor shortcuts

Text-entry fields (text/number inputs, textareas, selects, contenteditable)
own every key. Other controls (range sliders, checkboxes, buttons) own only the
keys they respond to — arrows, Home/End, Page keys, Space, Enter — and never a
⌘/Ctrl chord. Everything else reaches the editor's shortcuts.

**Failure symptom:** after dragging a volume or zoom slider, ⌘Z and every
shortcut do nothing until the user clicks somewhere else.
**Tier:** unit — `tests/unit/keyboardFocus.test.ts`.
**Owner:** `components/editor/keyboardFocus.ts`, `Editor.tsx` shortcut handler.

### INV-UI-003 — Placement actions land where their label says

"Add to timeline" / "+ Main" joins the main (first) video lane; "+ Overlay"
creates a new visual layer at the playhead and never appends to the main video;
"+ Add" in Music places audio at the playhead; importing footage while the
timeline is empty (`addMainVideo`) imports and places on the main lane in ONE
undo step, leaving the files in the library on undo.

**Failure symptom:** an overlay added mid-edit appears at 0s off-screen, or is
appended to the end of the main video.
**Tier:** unit — `tests/unit/editorStore.test.ts`, "media placement says where
it lands (U3)".
**Owner:** `editorStore.addMainVideo`, `addOverlayAtPlayhead`,
`addAssetToTimeline`; `panels/MediaPanel.tsx` labels.

### INV-UI-004 — Playback never re-renders the timeline, panels or stage

`playheadUs` changes every playback frame. Only components whose output IS the
playhead may subscribe to it raw: the timeline needle (`TimelinePlayhead`), the
small `PlayheadSeconds` / `PlayheadReadout` / `PlayheadNeedle` readouts, and
`VideoPreview`'s direct `useEditorStore.subscribe` render loop. Everything else
derives a coarse value in the selector (a boolean, an id, a whole-second
label), reads `getState()` at event time, or uses a store subscription for
side effects like auto-scroll.

**Failure symptom:** playback lags, worse with each clip or asset added — the
whole Timeline with every track row, the Media grid, the Caption list, the
mobile strip and the preview stage + gizmo were re-rendering at 60fps and
starving frame decode/composite of main-thread time.
**Tier:** review ⚠️ — `grep -rn "s) => s.playheadUs)" src/components` should
list only the components named above.
**Owner:** `timeline/Timeline.tsx`, `preview/VideoPreview.tsx`,
`preview/TransformGizmo.tsx`, `panels/MediaPanel.tsx`, `panels/CaptionPanel.tsx`,
`mobile/MobileScrubber.tsx`.

### INV-STORE-006 — Dedicated edit sessions flush cleanly and protect shared media on delete

Returning to the Projects Home screen (`returnToProjects`) flushes pending edits
and releases active RAM decode sessions so browsing projects holds zero decoders
in memory. Deleting a project never resurrects it via an outgoing autosave flush,
and only deletes IndexedDB media blobs no remaining saved project references.

**Failure symptom:** returning to Projects dropped recent edits or leaked
decoders; deleting an active project silently re-saved it, or deleted media
blobs still referenced by a duplicated project.
**Tier:** unit — `tests/unit/multiProject.test.ts`.
**Owner:** `lib/stores/editorStore.ts`, `lib/editor/persistence/ProjectRepository.ts`.

### INV-STORE-007 — Slow work stays with the project that started it

Imports, thumbnails and caption generation outlive navigation. Anything that
finishes after another project was opened is discarded, never applied there.

**Failure symptom:** a video from the previous project turned up in the next one.
**Tier:** unit — `tests/unit/multiProject.test.ts` (import; the thumbnail and
caption guards are review only).
**Owner:** `editorStore.importFiles`, `generateCaptions`.

### INV-STORE-008 — A drop that can't be read leaves nothing behind

`createProjectFromFiles` removes the project it made when every file failed,
stays on Projects, and keeps the message that says why.

**Failure symptom:** an empty project named after the broken file.
**Tier:** unit — `tests/unit/multiProject.test.ts`.
**Owner:** `editorStore.createProjectFromFiles`.

### INV-UI-005 — A ⌘ chord is not its bare letter

A ⌘/Ctrl chord the editor does not define is left to the browser. Only
navigation and delete keys keep their plain meaning with a modifier held.
⌘S saves.

**Failure symptom:** ⌘S split the selected clip.
**Tier:** unit — `tests/unit/keyboardFocus.test.ts`.
**Owner:** `components/editor/keyboardFocus.ts` (`chordKeepsPlainShortcut`),
`Editor.tsx`.

### INV-UI-006 — A file dropped anywhere never replaces the editor

Browsers open a file dropped where nothing accepts it. `Editor.tsx` refuses file
drops no zone has claimed; zones claim one with `preventDefault()`.

**Failure symptom:** dropping a photo on the preview or a caption lane navigated
the tab to that photo.
**Tier:** review ⚠️ (browser tier). **Owner:** `Editor.tsx`,
`timeline/TimelineTrackRow.tsx`.
