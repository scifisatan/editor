"use client";

import { useEffect, useMemo, useRef, useState, useCallback } from "react";
import { useEditorStore, playbackController } from "@/lib/stores/editorStore";
import type { EditorProject } from "@/lib/editor/model/types";
import { MediaEngine } from "@/lib/media/MediaEngine";
import { renderProject } from "@/lib/render/Compositor";
import { hitTestMediaClipAtPoint } from "@/lib/render/previewGeometry";
import TransformGizmo from "./TransformGizmo";
import { getActiveClips, projectDurationUs } from "@/lib/editor/timeline/TimelineEngine";
import { recordPerformance } from "@/lib/performance/devTrace";
import { IconButton, Tooltip, cx } from "@/components/ui";
import {
  IconFilm,
  IconLoop,
  IconPause,
  IconPlay,
  IconRestart,
  IconStepBack,
  IconStepForward,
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
  const [frame, setFrame] = useState({ width: 0, height: 0 });
  /** True while the frame on screen is stale because nothing could decode. */
  const [awaitingMedia, setAwaitingMedia] = useState(false);
  const project = useEditorStore((s) => s.project);
  const isPlaying = useEditorStore((s) => s.isPlaying);
  const loopPlayback = useEditorStore((s) => s.loopPlayback);
  const toggleLoop = useEditorStore((s) => s.toggleLoop);
  const setSelectedClip = useEditorStore((s) => s.setSelectedClip);
  const toggleClipSelection = useEditorStore((s) => s.toggleClipSelection);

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

  // Canvas backing resolution follows project canvas.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.width = project.canvas.width;
    canvas.height = project.canvas.height;
  }, [project.canvas.width, project.canvas.height]);

  // Direct subscription render loop.
  useEffect(() => {
    let rendering = false;
    let queuedUs: number | null = null;

    const drawFrame = async (project: EditorProject, timeUs: number) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const startedAt = performance.now();
      const ctx = canvas.getContext("2d", { alpha: false });
      if (!ctx) return;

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
      const mediaClips = getActiveClips(project, timeUs).filter(
        (a) => a.track.type === "video" && a.clip.assetId,
      );
      const ready = mediaClips.filter((a) =>
        MediaEngine.hasSession(a.clip.assetId!),
      ).length;
      if (mediaClips.length > 0 && ready === 0) {
        setAwaitingMedia(true);
        return;
      }
      setAwaitingMedia(false);

      await renderProject(ctx, project, timeUs, {
        resolveFrame: (assetId, sourceTimeUs) => {
          if (!MediaEngine.hasSession(assetId)) return null;
          return MediaEngine.requestFrame(assetId, sourceTimeUs);
        },
      });
      recordPerformance("preview-render", performance.now() - startedAt);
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

    const unsubscribe = useEditorStore.subscribe((state, prev) => {
      if (state.playheadUs === prev.playheadUs && state.project === prev.project) return;
      queuedUs = state.playheadUs;
      void pump();
    });

    // Initial paint.
    queuedUs = useEditorStore.getState().playheadUs;
    void pump();

    return unsubscribe;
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
          className="group/stage relative overflow-hidden rounded-lg bg-black shadow-e3 ring-1 ring-inset ring-line"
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
            width={project.canvas.width}
            height={project.canvas.height}
            className="block h-full w-full"
          />

          {/* The largest surface in the app was a featureless black rectangle
              on first run. A quiet placeholder gives it a job: say what the
              frame is and where content comes from. */}
          {isEmpty && (
            <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-2.5 px-6 text-center">
              <span className="flex h-11 w-11 items-center justify-center rounded-xl border border-line-subtle bg-white/[0.03] text-ink-faint">
                <IconFilm size={20} />
              </span>
              <span className="text-xs font-medium text-ink-muted">
                Nothing on the timeline yet
              </span>
              <span className="max-w-56 text-2xs leading-relaxed text-ink-faint">
                Import a clip from the Media panel, then add it to the timeline to see it here.
              </span>
            </div>
          )}

          {/* Resolution badge */}
          <span className="pointer-events-none absolute left-2 top-2 rounded-[5px] bg-black/55 px-1.5 py-0.5 font-mono text-[10px] tabular-nums text-white/80 opacity-0 backdrop-blur-xs transition-opacity duration-200 group-hover/stage:opacity-100">
            {project.canvas.width}×{project.canvas.height}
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

      {/* Desktop transport — hidden on mobile where dock provides primary playback */}
      <div className="hidden sm:flex shrink-0 items-center gap-1 rounded-lg border border-line bg-surface-1 p-1 shadow-e2 edge-light">
        <IconButton
          label="Restart"
          icon={<IconRestart size={15} />}
          size="sm"
          tooltipSide="top"
          disabled={isEmpty}
          onClick={() => playbackController.restart()}
        />
        <IconButton
          label="Previous frame  ←"
          icon={<IconStepBack size={15} />}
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
            onClick={togglePlay}
            disabled={isEmpty}
            aria-label={isPlaying ? "Pause" : "Play"}
            className={cx(
              "mx-0.5 flex h-9 w-9 cursor-pointer items-center justify-center rounded-lg",
              "bg-primary text-primary-foreground shadow-e1 transition-colors duration-(--dur-1)",
              "hover:bg-primary-hover active:bg-primary-press",
              "disabled:pointer-events-none disabled:opacity-40",
              !isPlaying && "pl-0.5",
            )}
          >
            {isPlaying ? <IconPause size={16} /> : <IconPlay size={16} />}
          </button>
        </Tooltip>

        <IconButton
          label="Next frame  →"
          icon={<IconStepForward size={15} />}
          size="sm"
          tooltipSide="top"
          disabled={isEmpty}
          onClick={() => playbackController.stepFrames(1)}
        />

        <IconButton
          label={loopPlayback ? "Loop on" : "Loop off"}
          icon={<IconLoop size={15} />}
          size="sm"
          tooltipSide="top"
          active={loopPlayback}
          disabled={isEmpty}
          onClick={toggleLoop}
        />

        <div className="mx-1.5 h-5 w-px bg-line-subtle" />

        <span className="pr-2 font-mono text-xs tabular-nums">
          <PlayheadSeconds className="text-ink" />
          <span className="text-ink-faint"> / {(durationUs / 1e6).toFixed(2)}s</span>
        </span>
      </div>
    </div>
  );
}
