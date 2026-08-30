# Reelcut — Browser-native Short-form Video Editor

A production-quality, browser-based editor for TikTok / Reels / Shorts-style
UGC videos. Built with **Vite + React + TypeScript + Tailwind + Zustand**, decoded
and encoded entirely with the **WebCodecs API** and muxed with
[mediabunny](https://github.com/Vanilagy/mediabunny) — no FFmpeg in the
rendering path.

## Features

- **Import** — drag & drop or file picker (MP4 / WebM), multi-file support,
  capability detection before decoding, metadata probing (duration, size,
  codec, fps, audio tracks), filmstrip thumbnails and waveform peaks.
- **Timeline editing** — 9:16 / 1:1 / 16:9 canvases (integer-microsecond
  timeline), drop-zone lane assignment (drop on empty space → new content-typed
  lane; drop directly on a clip → overlay lane), semantic lane names
  (Main / B-roll / Overlay, double-click to rename), empty lanes hidden,
  drag-to-move clips with snapping, trim handles, split at playhead,
  delete, zoomable ruler, draggable playhead, undo/redo via command pattern.
- **Captions** — transcription through an abstracted browser-local mock provider. Word-level timestamps
  power highlight/karaoke/pop styles. 7 presets: Minimal, Bold, Highlight,
  Box, Karaoke, Pop, Hormozi — each previewed live on canvas. Captions appear
  as editable clips on a caption track (edit text/timing, merge, split).
- **AI Hooks & CTAs** — abstracted `ContentGenerationProvider` backed by a
  curated browser-local mock generator. Selecting a suggestion
  adds a text overlay clip to the Hook track (0–3s) or the CTA track
  (last 3s of the project).
- **Export** — real client-side render+encode in a Web Worker:
  deterministic frame scheduler → compositor → `VideoEncoder` → muxer →
  MP4 (H.264/AAC) with automatic fallback to WebM (VP9/VP8 + Opus).
  Progress reporting and cancellation; the UI never freezes.

## Architecture

```
src/
├── main.tsx                     # Vite SPA entry
├── components/editor/
│   ├── Editor.tsx                # Layout shell + shortcuts
│   ├── EditorHeader.tsx          # Project name, aspect ratio, undo/redo, export
│   ├── Sidebar.tsx               # Media / Captions / Hooks / CTA panels
│   ├── preview/VideoPreview.tsx  # Canvas driven by the shared Compositor
│   ├── timeline/                 # Ruler, tracks, clips, playhead
│   ├── panels/                   # Media, CaptionPanel, StylePicker, Inspector…
│   └── export/ExportDialog.tsx   # Settings, progress, cancel, download
└── lib/
    ├── editor/                   # Domain layer (no React)
    │   ├── model/                # Types + factories (µs timing everywhere)
    │   ├── timeline/             # Pure queries + mutation operations
    │   ├── playback/             # PlaybackController (rAF)
    │   ├── persistence/          # IndexedDB ProjectRepository / MediaRepository
    │   └── ai/                   # Transcription & content provider abstractions
    ├── media/
    │   ├── MediaEngine.ts        # Per-asset sessions, frames, thumbs, waveforms
    │   ├── capability.ts         # Feature detection + export codec strategy input
    │   ├── errors.ts             # Typed MediaError codes
    │   └── export/               # ExportService (worker bridge) + codec strategy
    ├── render/
    │   ├── Compositor.ts         # renderProject() — shared by preview AND export
    │   └── TextRenderer.ts       # Caption/overlay drawing (DOM-free, worker-safe)
    ├── workers/export.worker.ts  # Full decode→compose→encode→mux pipeline
    └── stores/editorStore.ts     # Zustand store (project state + transient UI)
```

Key invariants:

- **One renderer.** Preview and export both call `renderProject()`; exported
  video is pixel-identical to what you see.
- **Integer microseconds** are the authoritative timeline unit; conversion to
  seconds happens only at the mediabunny boundary.
- **No media processing on the React thread.** Decoding runs through
  mediabunny sinks (WebCodecs underneath); export runs fully in a worker.
- **Explicit resource release.** `VideoSample.close()`, ImageBitmap LRU cache
  eviction, decoder iterator teardown, worker termination.

## Persistence

Projects autosave (~1s debounce) to IndexedDB along with their source files,
filmstrips and waveforms, so a reload restores the full session.

## AI providers

| Capability | Static SPA behavior |
|---|---|
| Transcription | Deterministic local mock transcript with word timings |
| Hooks / CTAs | Contextual local mock suggestions seeded from transcript keywords |

## Codec strategy

Before encoding, the worker probes encodability (`canEncodeVideo`,
`getFirstEncodableAudioCodec`, plus explicit
`VideoEncoder.isConfigSupported` checks on the main thread for UI display):

1. **MP4 · H.264 + AAC** (preferred)
2. **WebM · VP9 + Opus**
3. **WebM · VP8 + Opus**

The chosen format is shown in the export dialog. Browsers without WebCodecs
show an explicit unsupported-browser banner.

### FFmpeg fallback policy

FFmpeg is intentionally **not** part of the architecture. It may only be
introduced as a documented fallback for features that cannot reasonably be
implemented with WebCodecs/browser APIs (e.g., exotic source codecs). No
current feature relies on it.

## Requirements

- Chrome / Edge 94+, Safari 16.4+ (WebCodecs required)
- Minimum comfortable viewport: 1280×720 (desktop-first)

```bash
npm install
npm run dev     # http://localhost:5173/editor
```

## Performance profiling

In development, open the browser console and run `reelcutPerf.report()` after
scrubbing, dragging a clip, or previewing media. It reports recent React commit
times, scrub-to-visual latency, preview render time, preview latency, and long
tasks. Run `reelcutPerf.reset()` before each scenario to collect a clean sample.
