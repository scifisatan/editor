# Architecture — the system, not the parts

## The one-sentence model

**Reelcut is a pure document transformed by pure functions, projected through a
single renderer, and wrapped in four impure shells.**

The document is `EditorProject`. The pure functions are `lib/editor/timeline/`.
The single renderer is `renderProject()`. The shells are: WebCodecs media I/O,
IndexedDB persistence, the React UI, and the export worker.

Everything else in this file is a consequence of that sentence. If a proposed
change makes that sentence less true, it is probably the wrong change.

---

## The tower

Five layers. **Imports point downward only** (`INV-LAYER-001`).

```
┌─ L4  components/ ─────────────────────────────────────────────────────┐
│  React. Renders store state; calls store actions. Owns no domain      │
│  logic. Desktop (Editor/Sidebar/Inspector/Timeline) + mobile          │
│  (MobileDock/Panels/Scrubber/Sheet) are two views of one store.       │
├─ L3  lib/stores/editorStore.ts ───────────────────────────────────────┤
│  Zustand. Transient UI state + delegation. The ONLY door components   │
│  use to reach the domain (INV-LAYER-003).                             │
├─ L2  services & I/O ──────────────────────────────────────────────────┤
│  editor/services/  commandHistory · mediaLibrary · previewAudio       │
│  editor/persistence/  ProjectRepository (IndexedDB)                   │
│  editor/playback/  PlaybackController (the clock)                     │
│  editor/ai/  transcription (Whisper) · content (mock)                 │
│  media/  MediaEngine · SequentialFrameReader · FrameCache ·           │
│          capability · errors · audioMix · export/                     │
├─ L1  pure transforms ─────────────────────────────────────────────────┤
│  editor/timeline/  TimelineEngine (queries) · TimelineOperations      │
│                    (mutations) · TimelineSnapping · TimelineClipboard │
│  render/  Compositor · TextRenderer · filters · filterPresets ·       │
│           previewGeometry        ← MUST be worker-safe (INV-LAYER-002)│
├─ L0  lib/editor/model/ ───────────────────────────────────────────────┤
│  types.ts (the document schema) · defaults.ts (factories, presets)    │
│  Imports nothing from the app. Integer µs everywhere (INV-TIME-001).  │
└───────────────────────────────────────────────────────────────────────┘
```

### Why the layering is load-bearing, not decorative

Because L0+L1 are pure and DOM-free, **233 tests run in 0.9 seconds in Node**
with no browser, no fixtures, no mocking framework beyond `vi.fn()`. That
number is the single most valuable property this codebase has for an agent: it
means a hypothesis costs one second to test. Every React import that creeps
into `lib/editor/**` erodes it. Guard it.

### The orthogonal axis: worker-safety

Layering is not the only constraint. A second, crosscutting one:

```
main thread                          export worker
  VideoPreview ──┐                 ┌── export.worker.ts
                 ├── renderProject ─┤
  (LRU cache      │  TextRenderer   │   (no cache,
   owns bitmaps) ─┘  filters       └──  closes bitmaps)
```

`renderProject` runs in **both** contexts. Therefore everything it can reach
must be DOM-free — `OffscreenCanvas`, not `HTMLCanvasElement`; no `document`,
no `window`. This is the one class of bug that typecheck and unit tests both
miss and only `npm run build` catches (`INV-LAYER-002`).

---

## The spine: how a pixel gets made

Follow this once and the codebase stops being surprising.

```
 File drop
   │
   ▼
 editorStore.importFiles ──► mediaLibrary.importFile ──► MediaEngine
   │                            │  capability probe        │ metadata,
   │                            │  (INV-EXPORT-001 input)  │ thumbs, peaks
   │                            └──► ProjectRepository ────┘ (IndexedDB)
   ▼                                 (INV-RES-001: here, and at removal, ONLY)
 MediaAsset in project.mediaAssets
   │
   ▼  user drops it on a lane
 editorStore.dropAssetToTrack ──► execute(command) ──► CommandHistory
   │                                                    clone → apply → push
   │                                                    (INV-HIST-001)
   ▼
 EditorProject  ◄──── the single source of truth ────►  autosave (~1s debounce)
   │
   ├──────────────────────────┬──────────────────────────────────┐
   ▼                          ▼                                  ▼
 PlaybackController      renderProject(project, t)          export.worker
 anchored to the         ▲                    ▲             deterministic
 AudioContext clock      │                    │             frame scheduler
 (INV-AUDIO-001)     SequentialFrameReader  TextRenderer         │
   │                 (INV-DECODE-001..3)                          ▼
   ▼                     │                                  VideoEncoder
 playheadUs ─────────────┘                                       │
   │                                                              ▼
   ▼                                                        mediabunny mux
 VideoPreview canvas                                              │
   + previewAudio (OfflineAudio-scheduled mix)                    ▼
     (INV-AUDIO-004: same meaning, second path)              MP4 / WebM
```

**Read the diagram this way:** the project document sits in the middle. To its
left is everything that mutates it. To its right are two consumers that
*only read* it — preview and export — and they share `renderProject`. That
symmetry is the WYSIWYG guarantee (`INV-RENDER-001`).

---

## The store is a switchboard

`editorStore.ts` is 1.7k lines and the largest file in the repo. **Do not read
it end-to-end.** Two moves, in this order:

1. **Read the `EditorStore` interface** (`grep -n "export interface EditorStore"`).
   It is the complete API surface in ~140 lines — read that instead of the
   implementation whenever you only need to know what exists.
2. **Jump to the action** with `grep -n "^  actionName" src/lib/stores/editorStore.ts`.

Line numbers are deliberately not listed here: they drift on the first
insertion, and a stale table is worse than no table because it sends you to
confidently wrong code. The order below is stable; the offsets are not.

| Section (in file order) | What lives there |
|---|---|
| Header + types | `EditorUIState`, `MobileSheetPanel`, `LayoutMode`, `trackOfClip` lock guard, the `PlaybackController` host adapter |
| Lifecycle | `initialize`, `loadProject`, `replaceProject`, `execute`, `undo`, `redo` |
| UI state | panels, selection, zoom, layout, toasts, mobile sheet |
| Media | `importFiles`, `addAssetToTimeline`, `dropAssetToTrack`, `dropAssetToNewTrack`, `removeAsset` |
| Clip edits | split, delete, move, trim, merge, caption text, overlays, gain, transform, filters, transitions |
| Tracks | add/remove/reorder/rename, mute/hide/lock, cross-track moves, snapping |
| Clipboard | copy/cut/paste/duplicate, trim-to-side |
| AI + project | captions, hooks, CTAs, caption style, aspect ratio, rename |

The action object closes well before the end of the file; everything after it
is module-local helpers, not store surface.

Its three delegates carry the real state:

```
editorStore (UI state + delegation)
├── CommandHistory   — the project + undo/redo stacks   (INV-HIST-*, INV-STORE-001)
├── MediaLibrary     — file registry, import, enrichment, WAV extract, restore
└── PreviewAudio     — AudioContext playback synced to the playhead (INV-AUDIO-004)
```

---

## Structural patterns worth preserving

**Registries over conditionals.** `filterPresets.ts`, `toolbarConfig.ts`,
`trackTheme.tsx`, and the caption-style list in `defaults.ts` are data tables.
Adding a look, an action, a track appearance, or a caption preset is *one entry*
that preview, export, inspector and timeline all pick up. This is the codebase's
main accretion mechanism — prefer it to a new `if`.

**Structural absence over disabled UI.** `toolbarConfig` returns only actions
that exist for the current selection kind, so "Split on a text clip" is not
disabled — it is unrepresentable. Keep that.

**Provider-shaped AI.** `editor/ai/transcription.ts` and `content.ts` are
interfaces. Captions are real: `whisperProvider.ts` runs Whisper in
`transcribe.worker.ts`, with the pure parts (what to listen to, how words become
captions) in `speech.ts` → D-012. Hooks and CTAs are still a deterministic local
mock. Tests stand in a fake for either; do not let provider details leak into
the store.

**Command objects, not diffs.** `EditorCommand` is `{ label, coalesceKey?,
apply(draft) }`. History clones then applies. Coalescing is opt-in per command
(`INV-HIST-003`) — that's how 40 keystrokes become one undo step.

**Two views, one store.** Mobile components are not a fork; they are a second
projection of the same store. A new editing capability should reach both, or
explicitly say why not.

---

## Deliberate non-goals

- **No FFmpeg** in the rendering path. It may only be introduced as a
  documented fallback for source codecs WebCodecs cannot handle. Nothing
  currently depends on it.
- **No server.** Import, decode, render, encode and persistence are all
  client-side. There is no upload.
- **No second renderer.** See `INV-RENDER-001`.
- **No autocapture telemetry.** The event model is purpose-built
  (`INV-TELEM-002`).

---

## Known structural tensions

Recorded honestly so the next agent does not mistake them for oversights.

1. **`editorStore` is a thin façade that is also the biggest file.** The
   delegation is real, but ~90 actions in one object is a lot of surface. It is
   navigable (see the table above) but it is the natural next refactor.
   `PLAN-P2-1`.
2. **`INV-RENDER-001` — the most important rule — is the least enforced.** A
   forked renderer type-checks and passes every test. `PLAN-P1-4`.
3. **Audio has two scheduling implementations** with one meaning
   (`INV-AUDIO-004`). `PLAN-P1-5`.
4. **The browser tier of verification does not exist.** Everything above the
   build rung is currently human-only. This is the single largest gap for an
   agent operator — see `docs/agent-interface.md`.
