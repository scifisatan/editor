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

  return (
    <div className="flex-1 min-h-0 flex flex-col items-center justify-center checkerboard p-4 gap-3">
      <div className="relative flex-1 min-h-0 w-full flex items-center justify-center">
        <div
          className="relative max-w-full max-h-full shadow-2xl rounded-lg overflow-hidden border border-[var(--border)] bg-black"
          style={{
            aspectRatio: `${project.canvas.width} / ${project.canvas.height}`,
            width:
              project.canvas.width >= project.canvas.height ? "100%" : "auto",
            height:
              project.canvas.height > project.canvas.width ? "100%" : "auto",
          }}
        >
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
      <div className="flex items-center gap-2 shrink-0">
        <TransportButton label="⏮" title="Restart" onClick={() => playbackController.restart()} />
        <TransportButton label="◀|" title="Previous frame" onClick={() => playbackController.stepFrames(-1)} />
        <button
          onClick={togglePlay}
          className="btn-accent w-10 h-10 rounded-full text-base flex items-center justify-center"
          title={isPlaying ? "Pause (Space)" : "Play (Space)"}
        >
          {isPlaying ? "❚❚" : "▶"}
        </button>
        <TransportButton label="|▶" title="Next frame" onClick={() => playbackController.stepFrames(1)} />
        <span className="ml-2 text-xs font-mono text-[var(--text-dim)]">
          {(playhead / 1e6).toFixed(2)} / {(durationUs / 1e6).toFixed(2)}s
        </span>
      </div>
    </div>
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
      className="w-9 h-9 rounded-lg bg-[var(--panel-2)] border border-[var(--border)] text-xs text-[var(--text-dim)] hover:text-white hover:border-white/25 transition-colors"
    >
      {label}
    </button>
  );
}
