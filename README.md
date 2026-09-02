# Reelcut — Browser-native Short-form Video Editor

A production-quality, browser-based editor for TikTok / Reels / Shorts-style
UGC videos. Built with **Vite + React + TypeScript + Tailwind + Zustand**, decoded
and encoded entirely with the **WebCodecs API** and muxed with
[mediabunny](https://github.com/Vanilagy/mediabunny) — no FFmpeg in the
rendering path.

> **Working on this codebase?** Start at [AGENTS.md](AGENTS.md) — the router
> for contributors and agents. The rules that must not be broken live in
> [docs/invariants.md](docs/invariants.md); the system model lives in
> [docs/architecture.md](docs/architecture.md). This README is the product and
> configuration overview and deliberately does not restate them.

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

The load-bearing rules — one renderer for preview and export, integer
microseconds as the only timeline unit, no media processing on the React
thread, explicit resource release — are stated once, with their failure
symptoms and enforcing tests, in **[docs/invariants.md](docs/invariants.md)**
(`INV-RENDER-001`, `INV-TIME-001`, `INV-EXPORT-003`, `INV-RES-003`). They are
not repeated here: three copies of a rule drift, and once did.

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
npm run dev     # http://localhost:5173/
```

The app is a single page with no router — `<Editor/>` mounts at the root.
(`/editor` also resolves in dev via Vite's SPA history fallback, but it is not
a route; see `PLAN-P0-1`.)

## Performance profiling

In development, open the browser console and run `reelcutPerf.report()` after
scrubbing, dragging a clip, or previewing media. It reports recent React commit
times, scrub-to-visual latency, preview render time, preview latency, and long
tasks. Run `reelcutPerf.reset()` before each scenario to collect a clean sample.

## Observability (telemetry)

Three layers, one module (`src/lib/telemetry/`), shipped on **PostHog +
Sentry** plus locally-aggregated performance events:

1. **Usage analytics** — typed product events on PostHog: `editor_session_started/ended`,
   `asset_import_started/completed/failed`, `clip_added/deleted/split`,
   `text_added`, `transition_added`, `filter_applied`, `drag_ended`,
   `export_started/completed/failed/cancelled`.
2. **Performance telemetry** — frame times are sampled via rAF deltas during
   scrub and playback gestures and aggregated **locally** into ONE summary
   event per gesture (`scrub_ended` / `playback_ended`: frames, dropped
   frames, avg/p50/p95/max frame time, `smooth`/`degraded`/`poor` bucket).
   Per-frame or per-mousemove events are never sent. Sentry's browser
   tracing adds transaction-level spans on top.
3. **Failure telemetry** — `window.onerror` / `unhandledrejection` capture,
   `captureError()` delivering to **Sentry (stack traces, tags) AND PostHog
   (exception counts)**, MediaError codes on import failure, and export
   failures with the failing stage and error message.

Every event carries an `editor_session_id`, the `project_id`, and a
**project-complexity** model (assets by type/size, layers, clips, captions,
transitions, filters, max resolution, fps) so performance and failures can be
correlated with project size (e.g. "scrubbing degrades above N layers"). The
session/project ids are mirrored onto Sentry tags, so a Sentry exception can
be joined with the PostHog session and its replay.

### Configuration

```bash
# .env.local
VITE_POSTHOG_KEY=phc_...            # absent → PostHog is a full no-op
VITE_POSTHOG_HOST=/ingest           # reverse-proxy path (see below)
VITE_POSTHOG_REPLAY=true            # opt-in session replay
VITE_SENTRY_DSN=https://...ingest.us.sentry.io/...   # absent → Sentry no-op
VITE_SENTRY_TRACES_SAMPLE_RATE=1.0  # Sentry transaction sample rate
```

### Ad-blocker survival (the `/ingest` reverse proxy)

Analytics domains are on every ad blocker's filter list, and `net::
ERR_BLOCKED_BY_CLIENT` means the browser itself dropped a PostHog request.
Bypass it by routing PostHog through the app's own origin:

- **Production** — `vercel.json` rewrites `/ingest/*` → `https://us.i.posthog.com/*`
- **Dev** — `vite.config.ts` `server.proxy` mirrors the same rewrite

With `VITE_POSTHOG_HOST=/ingest`, posthog-js talks to same-origin `/ingest/…`
URLs, which blockers don't touch. Sentry is left direct — it's not on
blocklists. (PostHog itself recommends this setup for Vercel.)

With no keys, posthog-js and @sentry/react are dead-code-eliminated from the
build (zero bundle cost); with keys they load as lazy chunks after first
paint. Autocapture is disabled by design — the editor uses a purpose-built
event model. In dev, `reelcutTelemetry.recent()` inspects the last 50
captured events; unit tests exercise the module in its no-op mode.

