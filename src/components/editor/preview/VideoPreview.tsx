"use client";

import { useEffect, useRef, useCallback } from "react";
import { useEditorStore, playbackController } from "@/lib/stores/editorStore";
import type { EditorProject } from "@/lib/editor/model/types";
import { MediaEngine } from "@/lib/media/MediaEngine";
import { renderProject } from "@/lib/render/Compositor";
import { projectDurationUs } from "@/lib/editor/timeline/TimelineEngine";

/**
 * Preview surface. Renders through the shared Compositor so preview and
 * export are pixel-identical by construction.
 *
 * Rendering is driven by a direct store subscription (not React state) so
 * 30–60fps playback never re-renders the component tree.
 */
export default function VideoPreview() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const project = useEditorStore((s) => s.project);
  const playhead = useEditorStore((s) => s.playheadUs);
  const isPlaying = useEditorStore((s) => s.isPlaying);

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
      const ctx = canvas.getContext("2d", { alpha: false });
      if (!ctx) return;

      await renderProject(ctx, project, timeUs, {
        resolveFrame: (assetId, sourceTimeUs) => {
          if (!MediaEngine.hasSession(assetId)) return null;
          return MediaEngine.requestFrame(assetId, sourceTimeUs);
        },
      });
    };

    const pump = async () => {
      if (rendering) return; // latest queued time will be picked up below
      rendering = true;
      try {
        while (queuedUs !== null) {
          const timeUs = queuedUs;
          queuedUs = null;
          await drawFrame(useEditorStore.getState().project, timeUs);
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
  const displayRatio = `${project.canvas.width} × ${project.canvas.height}`;
  const isEmpty = project.tracks.every((t) => t.clips.length === 0);

  return (
    <section className="editor-surface flex-1 min-h-0 flex flex-col p-3 sm:p-5 gap-3">
      <div className="flex items-center justify-between shrink-0 px-1">
        <div className="flex items-center gap-2.5">
          <span className="eyebrow">Preview</span>
          <span className="w-1 h-1 rounded-full bg-[var(--text-faint)]" />
          <span className="text-[10px] text-[var(--text-dim)] font-mono tabular-nums">{displayRatio}</span>
        </div>
        <span className="text-[10px] text-[var(--text-faint)] hidden sm:inline">Click the canvas to play or pause</span>
      </div>
      <div className="relative flex-1 min-h-0 w-full flex items-center justify-center checkerboard rounded-2xl border border-[var(--border)] shadow-inner shadow-black/20 overflow-hidden p-4">
        <div
          className="relative max-w-full max-h-full shadow-2xl shadow-black/50 rounded-xl overflow-hidden border border-[#44525b] bg-black ring-1 ring-white/5"
          style={{
            aspectRatio: `${project.canvas.width} / ${project.canvas.height}`,
            width:
              project.canvas.width >= project.canvas.height ? "100%" : "auto",
            height:
              project.canvas.height > project.canvas.width ? "100%" : "auto",
          }}
        >
          {isEmpty && (
            <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-2 text-center px-6 pointer-events-none">
              <span className="text-[var(--text-dim)] text-sm font-medium">
                Nothing on the timeline yet
              </span>
              <span className="text-[11px] text-[var(--text-faint)] leading-relaxed max-w-[24ch]">
                Import a video to see it composed here, captions and all.
              </span>
            </div>
          )}
          <canvas
            ref={canvasRef}
            width={project.canvas.width}
            height={project.canvas.height}
            onClick={togglePlay}
            className="w-full h-full block cursor-pointer"
          />
        </div>
      </div>

      {/* Transport */}
      <div className="flex items-center justify-center gap-1.5 shrink-0 rounded-xl border border-[var(--border)] bg-[var(--panel)] px-2 py-1.5 shadow-lg shadow-black/10">
        <TransportButton label="↺" title="Restart" onClick={() => playbackController.restart()} />
        <TransportButton label="‹" title="Previous frame" onClick={() => playbackController.stepFrames(-1)} />
        <button
          onClick={togglePlay}
          className="btn-accent w-10 h-10 rounded-lg text-sm flex items-center justify-center transition-all"
          title={isPlaying ? "Pause (Space)" : "Play (Space)"}
        >
          {isPlaying ? "❚❚" : "▶"}
        </button>
        <TransportButton label="›" title="Next frame" onClick={() => playbackController.stepFrames(1)} />
        <span className="ml-2 pl-2 border-l border-[var(--border)] text-[11px] font-mono tabular-nums text-[var(--text-dim)]">
          <span className="text-white">{(playhead / 1e6).toFixed(2)}</span> / {(durationUs / 1e6).toFixed(2)}
        </span>
      </div>
    </section>
  );
}

function TransportButton({
  label,
  title,
  onClick,
}: {
  label: string;
  title: string;
  onClick: () => void;
}) {
  return (
    <button
      onClick={onClick}
      title={title}
      className="w-8 h-8 rounded-lg text-base leading-none bg-[var(--panel-2)] border border-[var(--border)] text-[var(--text-dim)] hover:text-white hover:bg-[var(--panel-hover)] hover:border-[var(--border-strong)] transition-colors"
    >
      {label}
    </button>
  );
}
