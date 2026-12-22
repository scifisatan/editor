"use client";

import { useEffect, useMemo, useRef, useState, useCallback } from "react";
import { useEditorStore, playbackController } from "@/lib/stores/editorStore";
import type { EditorProject } from "@/lib/editor/model/types";
import { MediaEngine } from "@/lib/media/MediaEngine";
import { renderProject } from "@/lib/render/Compositor";
import { hitTestMediaClipAtPoint } from "@/lib/render/previewGeometry";
import TransformGizmo from "./TransformGizmo";
import { getActiveClips, projectDurationUs } from "@/lib/editor/timeline/TimelineEngine";
import {
  collectUpcomingMediaFrames,
  computePreviewFrameSignature,
} from "@/lib/render/frameSignature";
import {
  recordPerformance,
  recordPreviewFramePainted,
  recordPreviewFrameSkipped,
} from "@/lib/performance/devTrace";
import { IconButton, Tooltip, cx } from "@/components/ui";
import {
  IconFilm,
  IconLoop,
  IconPause,
  IconPlay,
  IconRestart,
  IconStepBack,
  IconStepForward,
  IconUpload,
} from "@/components/icons";

/**
 * Preview surface. Renders through the shared Compositor so preview and
 * export are pixel-identical by construction.
 *
 * Rendering is driven by a direct store subscription (not React state) so
 * 30–60fps playback never re-renders the component tree.
 *
 * The stage is also a direct-manipulation surface: a click on an asset
 * selects it (shift/cmd-click extends the selection), a click on empty
 * stage toggles play/pause. Playback itself lives on the transport buttons,
 * Space/K, and the timeline — the old hover play overlay is gone because it
 * fought the selection affordance.
 */
/**
 * The playhead readout, isolated in its own component on purpose: it is the
 * only thing on this surface that changes every playback frame. While it
 * lived in VideoPreview, the whole stage — transport, overlays and the
 * TransformGizmo beneath it — re-rendered at 60fps during playback, stealing
 * main-thread time from frame decode and compositing.
 */
function PlayheadSeconds({ className }: { className?: string }) {
  const seconds = useEditorStore((s) => (s.playheadUs / 1e6).toFixed(2));
  return <span className={className}>{seconds}</span>;
}

export default function VideoPreview() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const frameRef = useRef<HTMLDivElement>(null);
  const stageInputRef = useRef<HTMLInputElement>(null);
  const [frame, setFrame] = useState({ width: 0, height: 0 });
  const [stageDragging, setStageDragging] = useState(false);
  /** True while the frame on screen is stale because nothing could decode. */
  const [awaitingMedia, setAwaitingMedia] = useState(false);
  const project = useEditorStore((s) => s.project);
  const isPlaying = useEditorStore((s) => s.isPlaying);
  const loopPlayback = useEditorStore((s) => s.loopPlayback);
  const toggleLoop = useEditorStore((s) => s.toggleLoop);
  const setSelectedClip = useEditorStore((s) => s.setSelectedClip);
  const toggleClipSelection = useEditorStore((s) => s.toggleClipSelection);
  const addMainVideo = useEditorStore((s) => s.addMainVideo);
  const importQueue = useEditorStore((s) => s.importQueue);

  // Measure the available area and size the stage to fit inside it.
  //
  // Pure CSS cannot express "contain, but the box itself matches the media" —
  // an aspect-ratio box with width:100% overflows vertically for square and
  // landscape canvases, which pushed the transport off screen. Measuring is
  // exact for every ratio and costs one ResizeObserver.
  useEffect(() => {
    const el = frameRef.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      setFrame({ width, height });
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const stage = useMemo(() => {
    const ratio = project.canvas.width / project.canvas.height;
    if (!frame.width || !frame.height) return null;
    let width = frame.width;
    let height = width / ratio;
    if (height > frame.height) {
      height = frame.height;
      width = height * ratio;
    }
    return { width: Math.floor(width), height: Math.floor(height) };
  }, [frame.width, frame.height, project.canvas.width, project.canvas.height]);

  // Ref bridge so the imperative render loop always sees the latest stage size
  // without tearing down and recreating the store subscription on resize.
  const stageRef = useRef(stage);
  const triggerRepaintRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    stageRef.current = stage;
    triggerRepaintRef.current?.();
  }, [stage]);

  // Direct subscription render loop.
  useEffect(() => {
    let rendering = false;
    let queuedUs: number | null = null;
    let lastPaintedSig: string | null = null;
    let lastRequestedUs = -1;
    let awaitingMediaLocal = false;
    // Adaptive playback resolution multiplier (1.0 → 0.5 under multi-layer load).
    let adaptiveFactor = 1;
    let renderEmaMs = 0;

    const setAwaiting = (next: boolean) => {
      if (awaitingMediaLocal === next) return;
      awaitingMediaLocal = next;
      setAwaitingMedia(next);
    };

    const computeBackingTarget = (
      project: EditorProject,
      playing: boolean,
      activeMediaCount: number,
    ) => {
      const currentStage = stageRef.current;
      const dpr = Math.min(2, typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1);
      const canvasW = project.canvas.width;
      const canvasH = project.canvas.height;

      // Full Retina sharpness matched to the visible stage box (never supersample
      // past the project canvas or display pixels).
      const crispScale =
        currentStage && currentStage.width > 0
          ? Math.min(1, (currentStage.width * dpr) / canvasW)
          : Math.min(1, 720 / Math.max(canvasW, canvasH));

      // Stable decode ceiling for the current stage: avoids invalidating
      // MediaEngine's frame cache when toggling between play and pause while
      // still downscaling 4K/oversized sources off the main thread.
      const decodeMaxDim =
        currentStage && currentStage.width > 0
          ? Math.min(
              1920,
              Math.max(
                720,
                Math.ceil(Math.max(currentStage.width, currentStage.height) * dpr),
              ),
            )
          : 1280;

      let effectiveScale = crispScale;
      if (playing && currentStage && currentStage.width > 0) {
        // Multi-layer playback caps initial DPR to 1.5x (imperceptible in motion,
        // ~44% fewer shaded pixels per layer) and adapts smoothly if frame times
        // approach the project frame budget.
        const playDprCap = activeMediaCount >= 2 ? Math.min(dpr, 1.5) : dpr;
        const playBase = Math.min(crispScale, (currentStage.width * playDprCap) / canvasW);
        const minScale = Math.min(playBase, Math.min(1, 360 / canvasW));
        effectiveScale = Math.max(minScale, playBase * adaptiveFactor);
      }

      const backingW = Math.max(2, Math.round(canvasW * effectiveScale));
      const backingH = Math.max(2, Math.round(canvasH * effectiveScale));
      const renderScale = backingW / canvasW;
      return { backingW, backingH, renderScale, decodeMaxDim };
    };

    const drawFrame = async (project: EditorProject, timeUs: number) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const startedAt = performance.now();
      const ctx = canvas.getContext("2d", { alpha: false });
      if (!ctx) return;

      const playing = useEditorStore.getState().isPlaying;

      /**
       * Hold the last good frame rather than painting black.
       *
       * The compositor's two-phase render is atomic, so it never shows a
       * HALF-composed frame — but it cannot prevent an entirely empty one.
       * When every visible media clip resolves null (a fast scrub across
       * freshly imported footage, or the moments after a reload before
       * sessions open) it painted background only, and black reads as a
       * broken decode rather than as waiting.
       *
       * Skipping the paint keeps the previous frame on screen, which is what
       * makes a late update read as smooth. Perceived latency is governed by
       * what you show while waiting, not by the length of the wait.
       */
      // A file that is gone will never resolve, so it isn't worth waiting for.
      const { missingAssetIds } = useEditorStore.getState();
      const mediaClips = getActiveClips(project, timeUs, ["video"]).filter(
        (a) => a.clip.assetId && !missingAssetIds.includes(a.clip.assetId),
      );
      let ready = 0;
      for (const a of mediaClips) {
        if (MediaEngine.hasSession(a.clip.assetId!)) ready++;
      }
      if (mediaClips.length > 0 && ready === 0) {
        setAwaiting(true);
        return;
      }
      setAwaiting(false);

      const { backingW, backingH, renderScale, decodeMaxDim } = computeBackingTarget(
        project,
        playing,
        mediaClips.length,
      );

      // Skip redundant composites on 60Hz/120Hz displays when every visible
      // layer's quantized source frame and animation state are unchanged.
      const sig = computePreviewFrameSignature(project, timeUs, backingW, backingH, {
        getFrameStepUs: (id) => MediaEngine.getFrameStepUs(id),
        hasSession: (id) => MediaEngine.hasSession(id),
        isImageAsset: (id) => MediaEngine.isImageAsset(id),
      });
      if (sig === lastPaintedSig && canvas.width === backingW && canvas.height === backingH) {
        recordPreviewFrameSkipped();
        return;
      }

      let paintStartedAt = 0;
      await renderProject(ctx, project, timeUs, {
        renderScale,
        resolveFrame: (assetId, sourceTimeUs) => {
          if (!MediaEngine.hasSession(assetId)) return null;
          return MediaEngine.requestFrame(assetId, sourceTimeUs, {
            maxDimension: decodeMaxDim,
          });
        },
        onBeforePaint: () => {
          // Resize synchronously right before Phase 2 draws so changing backing
          // resolution never flashes a blank frame mid-decode (INV-RENDER-002).
          if (canvas.width !== backingW || canvas.height !== backingH) {
            canvas.width = backingW;
            canvas.height = backingH;
          }
          paintStartedAt = performance.now();
        },
      });

      const finishedAt = performance.now();
      const totalMs = finishedAt - startedAt;
      if (paintStartedAt > 0) {
        recordPerformance("preview-paint", finishedAt - paintStartedAt);
      }
      recordPerformance("preview-render", totalMs);
      recordPreviewFramePainted(renderScale);
      lastPaintedSig = sig;

      // Adapt playback scale smoothly against frame budget so multi-layer
      // scenes stay fluid instead of falling behind the audio clock.
      if (playing) {
        const budgetMs = 1000 / (project.canvas.fps || 30);
        renderEmaMs = renderEmaMs === 0 ? totalMs : renderEmaMs * 0.75 + totalMs * 0.25;
        if (renderEmaMs > budgetMs * 0.65 && adaptiveFactor > 0.5) {
          adaptiveFactor = Math.max(0.5, adaptiveFactor - 0.125);
        } else if (renderEmaMs < budgetMs * 0.35 && adaptiveFactor < 1) {
          adaptiveFactor = Math.min(1, adaptiveFactor + 0.0625);
        }

        // Proactively warm the next 3 playback frames + any overlay cuts
        // entering within 450ms on background decode workers.
        const upcoming = collectUpcomingMediaFrames(
          project,
          timeUs,
          3,
          450_000,
          (id) => MediaEngine.getFrameStepUs(id),
        );
        for (const target of upcoming) {
          if (MediaEngine.hasSession(target.assetId)) {
            MediaEngine.prefetchFrame(target.assetId, target.sourceTimeUs, {
              maxDimension: decodeMaxDim,
            });
          }
        }
      }
    };

    const pump = async () => {
      if (rendering) return; // latest queued time will be picked up below
      rendering = true;
      try {
        while (queuedUs !== null) {
          const timeUs = queuedUs;
          queuedUs = null;
          const startedAt = performance.now();
          await drawFrame(useEditorStore.getState().project, timeUs);
          recordPerformance("preview-latency", performance.now() - startedAt);
        }
      } catch (err) {
        console.warn("[preview] render error", err);
      } finally {
        rendering = false;
      }
    };

    triggerRepaintRef.current = () => {
      queuedUs = useEditorStore.getState().playheadUs;
      void pump();
    };

    const unsubscribe = useEditorStore.subscribe((state, prev) => {
      const playheadChanged = state.playheadUs !== prev.playheadUs;
      const projectChanged = state.project !== prev.project;
      const playbackStopped = prev.isPlaying && !state.isPlaying;

      if (!playheadChanged && !projectChanged && !playbackStopped) return;

      if (playbackStopped) {
        // Snap back to crisp full-DPR resolution on pause and stop speculative
        // lookahead decoding immediately.
        adaptiveFactor = 1;
        renderEmaMs = 0;
        MediaEngine.cancelPrefetch();
      } else if (
        playheadChanged &&
        lastRequestedUs >= 0 &&
        (state.playheadUs < lastRequestedUs || state.playheadUs - lastRequestedUs > 500_000)
      ) {
        // Non-monotonic seek / fast scrub: cancel stale prefetches so decoders
        // serve the new scrub position immediately.
        MediaEngine.cancelPrefetch();
      }

      lastRequestedUs = state.playheadUs;
      queuedUs = state.playheadUs;
      void pump();
    });

    // Initial paint.
    queuedUs = useEditorStore.getState().playheadUs;
    lastRequestedUs = queuedUs;
    void pump();

    return () => {
      triggerRepaintRef.current = null;
      MediaEngine.cancelPrefetch();
      unsubscribe();
    };
  }, []);

  const togglePlay = useCallback(() => playbackController.toggle(), []);
  const durationUs = projectDurationUs(project);
  const isEmpty = durationUs <= 0;

  // --- Click-to-select on the stage ---------------------------------------
  //
  // Detected manually (pointerdown → pointerup under a 4px travel threshold)
  // rather than via `click`: the gizmo's drag handlers stop propagation on
  // pointerdown, so a gizmo drag that ends over the stage can never be
  // mistaken for a stage click (which would toggle play/pause).
  const downPos = useRef<{ x: number; y: number } | null>(null);

  const handleStagePointerDown = useCallback((e: React.PointerEvent) => {
    downPos.current = { x: e.clientX, y: e.clientY };
  }, []);

  const handleStagePointerUp = useCallback(
    (e: React.PointerEvent) => {
      const down = downPos.current;
      downPos.current = null;
      if (!down) return; // gesture started on the gizmo — not a stage click
      if (Math.hypot(e.clientX - down.x, e.clientY - down.y) > 4) return; // drag
      if (isEmpty) return;

      // While playing, any stage click pauses — the universal video gesture.
      if (isPlaying) {
        playbackController.pause();
        return;
      }

      const canvas = canvasRef.current;
      if (!canvas) return;
      const rect = canvas.getBoundingClientRect();
      const stageSize = { width: rect.width, height: rect.height };
      const hit = hitTestMediaClipAtPoint(
        useEditorStore.getState().project,
        useEditorStore.getState().playheadUs,
        stageSize,
        e.clientX - rect.left,
        e.clientY - rect.top,
      );
      if (hit) {
        if (e.shiftKey || e.metaKey || e.ctrlKey) toggleClipSelection(hit);
        else setSelectedClip(hit);
      } else {
        playbackController.toggle();
      }
    },
    [isEmpty, isPlaying, setSelectedClip, toggleClipSelection],
  );

  return (
    <div className="stage-backdrop relative flex min-h-0 flex-1 select-none flex-col items-center justify-center gap-2 sm:gap-4 p-2 sm:p-5">
      {/* Held-frame hint. A hairline rather than a spinner over the picture:
          the frame below is real, just one moment behind. */}
      {awaitingMedia && (
        <div
          aria-hidden
          className="pointer-events-none absolute inset-x-0 top-0 z-20 h-0.5 overflow-hidden"
        >
          <div className="h-full w-1/3 animate-[slide_1.1s_ease-in-out_infinite] bg-primary/70" />
        </div>
      )}
      {/* Stage */}
      <div
        ref={frameRef}
        className="relative flex min-h-0 w-full flex-1 items-center justify-center"
      >
        <div
          className="group/stage stage-canvas relative overflow-hidden rounded-[4px] bg-black"
          style={
            stage
              ? { width: stage.width, height: stage.height }
              : // Before the first measurement, stay invisible rather than
                // flashing at the wrong size.
                { width: 0, height: 0, opacity: 0 }
          }
          onPointerDown={handleStagePointerDown}
          onPointerUp={handleStagePointerUp}
        >
          <canvas
            ref={canvasRef}
            className="block h-full w-full"
          />

          {/* Interactive empty stage — lets creators drop or pick video directly
              on the canvas instead of hunting through the sidebar. */}
          {isEmpty && (
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setStageDragging(true);
              }}
              onDragLeave={() => setStageDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setStageDragging(false);
                if (e.dataTransfer.files?.length) {
                  void addMainVideo(e.dataTransfer.files);
                }
              }}
              className={cx(
                "absolute inset-0 flex flex-col items-center justify-center gap-3 px-6 text-center transition-colors duration-(--dur-1)",
                stageDragging
                  ? "bg-primary-soft/45 ring-2 ring-inset ring-primary"
                  : "bg-gradient-to-b from-surface-1/40 to-sunken/80",
              )}
            >
              <input
                ref={stageInputRef}
                type="file"
                accept="video/*,image/*,.mp4,.webm,.mov,.png,.jpg,.jpeg,.webp"
                multiple
                hidden
                onChange={async (e) => {
                  if (e.target.files?.length) {
                    await addMainVideo(e.target.files);
                  }
                  e.target.value = "";
                }}
              />
              <button
                type="button"
                disabled={!!importQueue}
                onClick={(e) => {
                  e.stopPropagation();
                  stageInputRef.current?.click();
                }}
                className={cx(
                  "group/cta flex cursor-pointer flex-col items-center gap-2.5 rounded-2xl border border-dashed px-6 py-5 transition-all duration-(--dur-1)",
                  stageDragging
                    ? "border-primary bg-primary-soft/60"
                    : "border-line hover:border-primary-line hover:bg-surface-2/80",
                )}
              >
                <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-primary/15 text-primary ring-1 ring-inset ring-primary-line transition-transform duration-(--dur-1) group-hover/cta:scale-105">
                  {stageDragging ? <IconUpload size={20} /> : <IconFilm size={20} />}
                </span>
                <span className="text-xs font-semibold tracking-[-0.01em] text-ink">
                  {importQueue
                    ? `Importing ${importQueue.done + 1} of ${importQueue.total}…`
                    : stageDragging
                      ? "Drop to start editing"
                      : "Drop video here or click to start"}
                </span>
                <span className="max-w-48 text-[11px] leading-relaxed text-ink-faint">
                  MP4, MOV, WebM · {project.aspectRatio} ({project.canvas.width}×{project.canvas.height})
                </span>
              </button>
            </div>
          )}

          {/* Resolution badge */}
          <span className="pointer-events-none absolute left-2 top-2 rounded-[5px] bg-black/55 px-1.5 py-0.5 font-mono text-[10px] tabular-nums text-white/80 opacity-0 backdrop-blur-xs transition-opacity duration-200 group-hover/stage:opacity-100">
            {project.aspectRatio} · {project.canvas.width}×{project.canvas.height}
          </span>

          {/* Mobile floating timecode */}
          {!isEmpty && (
            <div className="pointer-events-none absolute bottom-2 left-2 right-2 flex items-center justify-between sm:hidden">
              <span className="rounded-md bg-black/70 px-2 py-0.5 font-mono text-[11px] tabular-nums text-white/90 shadow-sm backdrop-blur-xs">
                <PlayheadSeconds className="font-semibold text-primary" />
                <span className="text-white/60"> / {(durationUs / 1e6).toFixed(2)}s</span>
              </span>
              {isPlaying && (
                <span className="flex items-center gap-1.5 rounded-full bg-primary/90 px-2 py-0.5 text-[9px] font-semibold uppercase tracking-wider text-white shadow-sm">
                  <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-white" />
                  Live
                </span>
              )}
            </div>
          )}

          {/* On-canvas transform handles for selected video/image overlays. */}
          <TransformGizmo stage={stage} />
        </div>
      </div>

      {/* Desktop transport — floating darkroom studio capsule */}
      <div className="hidden sm:flex shrink-0 items-center gap-1 rounded-xl border border-line bg-surface-1/95 px-1.5 py-1 shadow-e2 backdrop-blur-sm edge-light">
        <IconButton
          label="Restart  Home"
          icon={<IconRestart size={14} />}
          size="sm"
          tooltipSide="top"
          disabled={isEmpty}
          onClick={() => playbackController.restart()}
        />
        <IconButton
          label="Previous frame  ←"
          icon={<IconStepBack size={14} />}
          size="sm"
          tooltipSide="top"
          disabled={isEmpty}
          onClick={() => playbackController.stepFrames(-1)}
        />

        <Tooltip
          label={isEmpty ? "Add a clip to play" : isPlaying ? "Pause  Space" : "Play  Space"}
          side="top"
        >
          <button
            type="button"
            onClick={togglePlay}
            disabled={isEmpty}
            aria-label={isPlaying ? "Pause" : "Play"}
            className={cx(
              "mx-1 flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg",
              "bg-primary text-primary-foreground shadow-e1 transition-all duration-(--dur-1)",
              "hover:bg-primary-hover active:scale-95 active:bg-primary-press",
              "disabled:pointer-events-none disabled:opacity-35",
              !isPlaying && "pl-0.5",
            )}
          >
            {isPlaying ? <IconPause size={15} /> : <IconPlay size={15} />}
          </button>
        </Tooltip>

        <IconButton
          label="Next frame  →"
          icon={<IconStepForward size={14} />}
          size="sm"
          tooltipSide="top"
          disabled={isEmpty}
          onClick={() => playbackController.stepFrames(1)}
        />

        <IconButton
          label={loopPlayback ? "Loop on" : "Loop off"}
          icon={<IconLoop size={14} />}
          size="sm"
          tooltipSide="top"
          active={loopPlayback}
          disabled={isEmpty}
          onClick={toggleLoop}
        />

        <div className="mx-1.5 h-4 w-px bg-line-subtle" />

        <span className="px-2 font-mono text-[11.5px] tabular-nums">
          <PlayheadSeconds className="font-semibold text-ink" />
          <span className="text-ink-faint"> / {(durationUs / 1e6).toFixed(2)}s</span>
        </span>
      </div>
    </div>
  );
}
