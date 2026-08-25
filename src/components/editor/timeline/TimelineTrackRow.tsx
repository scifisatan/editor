"use client";

import { useEffect, useRef, useState } from "react";
import { useEditorStore } from "@/lib/stores/editorStore";
import type { TimelineClip as ClipModel, TimelineTrack, TrackType } from "@/lib/editor/model/types";
import { MIN_CLIP_DURATION_US } from "@/lib/editor/timeline/TimelineOperations";

const TRACK_COLORS: Record<TrackType, { bg: string; border: string; label: string }> = {
  video: { bg: "#1d2b4a", border: "#3e6bff", label: "VIDEO" },
  caption: { bg: "#241f3a", border: "#7c6cff", label: "CAPTION" },
  hook: { bg: "#33290f", border: "#ffe81a", label: "HOOK" },
  cta: { bg: "#38141d", border: "#ff2d55", label: "CTA" },
  text: { bg: "#1f2b26", border: "#30d158", label: "TEXT" },
  audio: { bg: "#14291f", border: "#30d158", label: "AUDIO" },
};

export const TRACK_HEIGHTS: Record<TrackType, number> = {
  video: 52,
  caption: 36,
  hook: 32,
  cta: 32,
  text: 32,
  audio: 40,
};

interface DragState {
  clipId: string;
  mode: "move" | "trim-start" | "trim-end";
  startX: number;
  origStartUs: number;
  origDurationUs: number;
  previewStartUs: number;
  previewDurationUs: number;
  /** Timeline position the drag locked onto, if any — drawn as a guide. */
  snappedUs: number | null;
}

/**
 * A single timeline track row with draggable / trimmable clips.
 */
export default function TimelineTrackRow({
  track,
  pxPerUs,
  selectedClipId,
  onSelectClip,
}: {
  track: TimelineTrack;
  pxPerUs: number;
  widthUs: number;
  selectedClipId: string | null;
  onSelectClip: (clipId: string | null) => void;
}) {
  const moveClip = useEditorStore((s) => s.moveClip);
  const trimClip = useEditorStore((s) => s.trimClip);
  const playheadUs = useEditorStore((s) => s.playheadUs);
  const filmstrips = useEditorStore((s) => s.filmstrips);
  const waveforms = useEditorStore((s) => s.waveforms);
  const [drag, setDrag] = useState<DragState | null>(null);
  const dragRef = useRef<DragState | null>(null);

  const height = TRACK_HEIGHTS[track.type];
  const colors = TRACK_COLORS[track.type];

  // Snap candidates: playhead + all other clip edges.
  const snapPoints = (() => {
    const pts = new Set<number>([0, playheadUs]);
    for (const t of useEditorStore.getState().project.tracks) {
      if (t.id === track.id) continue;
      for (const c of t.clips) {
        pts.add(c.startUs);
        pts.add(c.startUs + c.durationUs);
      }
    }
    return [...pts];
  })();

  const snapThresholdUs = Math.round(10 / pxPerUs);
  /** Nearest snap point within the threshold, or the value unchanged. */
  const snapResult = (us: number): { us: number; snapped: boolean } => {
    let best = us;
    let bestDist = Infinity;
    for (const p of snapPoints) {
      const d = Math.abs(p - us);
      if (d < bestDist) {
        bestDist = d;
        best = p;
      }
    }
    return bestDist <= snapThresholdUs
      ? { us: best, snapped: true }
      : { us, snapped: false };
  };
  const snapTo = (us: number): number => snapResult(us).us;

  const beginDrag = (
    e: React.PointerEvent,
    clip: ClipModel,
    mode: DragState["mode"],
  ): void => {
    e.stopPropagation();
    e.preventDefault();
    const state: DragState = {
      clipId: clip.id,
      mode,
      startX: e.clientX,
      origStartUs: clip.startUs,
      origDurationUs: clip.durationUs,
      previewStartUs: clip.startUs,
      previewDurationUs: clip.durationUs,
      snappedUs: null,
    };
    dragRef.current = state;
    setDrag(state);
    (e.target as HTMLElement).setPointerCapture?.(e.pointerId);

    const onMove = (ev: PointerEvent) => {
      const cur = dragRef.current;
      if (!cur) return;
      const deltaUs = Math.round((ev.clientX - cur.startX) / pxPerUs);
      let nextStart = cur.origStartUs;
      let nextDur = cur.origDurationUs;

      let snappedUs: number | null = null;

      if (mode === "move") {
        nextStart = Math.max(0, cur.origStartUs + deltaUs);
        // Snap by whichever edge — start or end — lands closer to a guide.
        const start = snapResult(nextStart);
        const end = snapResult(nextStart + nextDur);
        const startGap = Math.abs(start.us - nextStart);
        const endGap = Math.abs(end.us - (nextStart + nextDur));
        if (startGap <= endGap) {
          if (start.snapped) snappedUs = start.us;
          nextStart = start.us;
        } else {
          if (end.snapped) snappedUs = end.us;
          nextStart = Math.max(0, end.us - nextDur);
        }
      } else if (mode === "trim-start") {
        const minDur = Math.min(cur.origDurationUs - MIN_CLIP_DURATION_US, cur.origStartUs + cur.origDurationUs);
        let newStart = Math.max(0, Math.min(minDur, cur.origStartUs + deltaUs));
        const snappedStart = snapResult(newStart);
        if (snappedStart.snapped) snappedUs = snappedStart.us;
        newStart = snappedStart.us;
        newStart = Math.max(0, Math.min(newStart, cur.origStartUs + cur.origDurationUs - MIN_CLIP_DURATION_US));
        nextDur = cur.origStartUs + cur.origDurationUs - newStart;
        nextStart = newStart;
      } else if (mode === "trim-end") {
        const snappedEnd = snapResult(cur.origStartUs + cur.origDurationUs + deltaUs);
        if (snappedEnd.snapped) snappedUs = snappedEnd.us;
        nextDur = Math.max(MIN_CLIP_DURATION_US, snappedEnd.us - cur.origStartUs);
      }

      const updated: DragState = {
        ...cur,
        previewStartUs: nextStart,
        previewDurationUs: nextDur,
        snappedUs,
      };
      dragRef.current = updated;
      setDrag(updated);
    };

    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      const cur = dragRef.current;
      dragRef.current = null;
      setDrag(null);
      if (!cur) return;
      if (cur.mode === "move" && cur.previewStartUs !== cur.origStartUs) {
        moveClip(cur.clipId, cur.previewStartUs);
      } else if (cur.mode === "trim-start") {
        trimClip(cur.clipId, {
          newStartUs: cur.previewStartUs,
          newDurationUs: cur.previewDurationUs,
        });
      } else if (cur.mode === "trim-end") {
        trimClip(cur.clipId, { newDurationUs: cur.previewDurationUs });
      }
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  return (
    <div
      className="relative border-b border-[var(--border)]"
      style={{ height }}
      onPointerDown={() => onSelectClip(null)}
    >
      {/* Snap guide — shows the edge the drag locked onto */}
      {drag?.snappedUs != null && (
        <div
          className="absolute top-0 bottom-0 w-px bg-[var(--accent)] z-[6] pointer-events-none"
          style={{ left: drag.snappedUs * pxPerUs }}
        />
      )}

      {/* Row label */}
      <span
        className="absolute left-2 top-1 z-10 text-[9px] font-bold tracking-wider pointer-events-none"
        style={{ color: colors.border }}
      >
        {colors.label}
      </span>

      {/* Clips */}
      {track.clips.map((clip) => {
        const isDraggingThis =
          drag !== null && drag.clipId === clip.id && track.type !== "audio";
        const startUs = isDraggingThis ? drag!.previewStartUs : clip.startUs;
        const durUs = isDraggingThis ? drag!.previewDurationUs : clip.durationUs;

        const left = startUs * pxPerUs;
        const width = Math.max(6, durUs * pxPerUs);
        const selected = selectedClipId === clip.id;
        const thumbs = clip.assetId ? filmstrips[clip.assetId] : undefined;

        return (
          <div
            key={clip.id}
            className={`absolute top-1 bottom-1 rounded-md overflow-hidden group ${
              selected ? "ring-2 ring-white/80 z-[5]" : ""
            }`}
            style={{
              left,
              width,
              background: colors.bg,
              borderTop: `2px solid ${colors.border}`,
              opacity: isDraggingThis ? 0.85 : 1,
              cursor: track.type === "audio" ? "default" : "grab",
            }}
            onPointerDown={(e) => {
              e.stopPropagation();
              if (track.type !== "audio") {
                onSelectClip(clip.id);
                beginDrag(e, clip, "move");
              }
            }}
          >
            {/* Video filmstrip */}
            {track.type === "video" && thumbs && thumbs.length > 0 ? (
              <div className="absolute inset-0 flex opacity-80 pointer-events-none">
                {Array.from({ length: Math.ceil(width / 64) }).map((_, i) => (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    key={i}
                    src={thumbs[i % thumbs.length]}
                    alt=""
                    className="h-full object-cover shrink-0"
                    style={{ width: 64 }}
                    draggable={false}
                  />
                ))}
              </div>
            ) : null}

            {/* Audio waveform */}
            {track.type === "audio" && clip.assetId && waveforms[clip.assetId] ? (
              <WaveformBlock peaks={waveforms[clip.assetId]} width={width} height={height} color="#30d15888" />
            ) : null}

            {/* Label */}
            <div className="absolute inset-x-1 bottom-0.5 truncate text-[9px] font-medium leading-tight text-white/95 pointer-events-none drop-shadow">
              {clip.caption?.text ?? clip.overlay?.text ?? ""}
            </div>

            {/* Trim handles */}
            {track.type !== "audio" && (
              <>
                <div
                  className="absolute left-0 top-0 bottom-0 w-2 cursor-w-resize opacity-0 group-hover:opacity-100 bg-black/50 transition-opacity"
                  onPointerDown={(e) => beginDrag(e, clip, "trim-start")}
                />
                <div
                  className="absolute right-0 top-0 bottom-0 w-2 cursor-e-resize opacity-0 group-hover:opacity-100 bg-black/50 transition-opacity"
                  onPointerDown={(e) => beginDrag(e, clip, "trim-end")}
                />
              </>
            )}
          </div>
        );
      })}
    </div>
  );
}

function WaveformBlock({
  peaks,
  width,
  height,
  color,
}: {
  peaks: Float32Array;
  width: number;
  height: number;
  color: string;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.width = Math.max(1, Math.ceil(width));
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, canvas.width, height);
    ctx.fillStyle = color;
    const barW = 2;
    const gap = 1;
    for (let x = 0; x < width; x += barW + gap) {
      const bin = Math.min(peaks.length - 1, Math.floor((x / width) * peaks.length));
      const v = peaks[bin] || 0;
      const bh = Math.max(2, v * (height - 8));
      ctx.fillRect(x, (height - bh) / 2, barW, bh);
    }
  }, [peaks, width, height, color]);

  return <canvas ref={canvasRef} className="absolute inset-y-0 left-0 pointer-events-none" />;
}
