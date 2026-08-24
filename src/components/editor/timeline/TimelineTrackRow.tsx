"use client";

import { useEffect, useRef, useState } from "react";
import { useEditorStore } from "@/lib/stores/editorStore";
import type { TimelineClip as ClipModel, TimelineTrack } from "@/lib/editor/model/types";
import { TRACK_HEIGHTS, TRACK_THEME } from "./trackTheme";
import { cx } from "@/components/ui";
import { IconVolumeMute } from "@/components/icons";

export { TRACK_HEIGHTS };

interface DragState {
  clipId: string;
  mode: "move" | "trim-start" | "trim-end";
  startX: number;
  origStartUs: number;
  origDurationUs: number;
  previewStartUs: number;
  previewDurationUs: number;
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
  const mediaAssets = useEditorStore((s) => s.project.mediaAssets);
  const [drag, setDrag] = useState<DragState | null>(null);
  const dragRef = useRef<DragState | null>(null);

  const height = TRACK_HEIGHTS[track.type];
  const theme = TRACK_THEME[track.type];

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
  const snapTo = (us: number): number => {
    let best = us;
    let bestDist = Infinity;
    for (const p of snapPoints) {
      const d = Math.abs(p - us);
      if (d < bestDist) {
        bestDist = d;
        best = p;
      }
    }
    return bestDist <= snapThresholdUs ? best : us;
  };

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

      if (mode === "move") {
        nextStart = Math.max(0, cur.origStartUs + deltaUs);
        // Snap by clip start and end.
        const snappedStart = snapTo(nextStart);
        const snappedEnd = snapTo(nextStart + nextDur);
        if (Math.abs(snappedStart - nextStart) <= Math.abs(snappedEnd - (nextStart + nextDur))) {
          nextStart = snappedStart;
        } else {
          nextStart = Math.max(0, snappedEnd - nextDur);
        }
      } else if (mode === "trim-start") {
        const minDur = Math.min(cur.origDurationUs - 100_000, cur.origStartUs + cur.origDurationUs);
        let newStart = Math.max(0, Math.min(minDur, cur.origStartUs + deltaUs));
        newStart = snapTo(newStart);
        newStart = Math.max(0, Math.min(newStart, cur.origStartUs + cur.origDurationUs - 100_000));
        nextDur = cur.origStartUs + cur.origDurationUs - newStart;
        nextStart = newStart;
      } else if (mode === "trim-end") {
        nextDur = Math.max(100_000, snapTo(cur.origStartUs + cur.origDurationUs + deltaUs) - cur.origStartUs);
      }

      const updated: DragState = { ...cur, previewStartUs: nextStart, previewDurationUs: nextDur };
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
      className="relative border-b border-line-subtle"
      style={{ height }}
      data-track-type={track.type}
      onPointerDown={() => onSelectClip(null)}
    >
      {/* Lane bed — a faint stripe so empty tracks still read as targets. */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-x-0 inset-y-[3px] rounded-[3px]"
        style={{ background: "rgba(255,255,255,0.014)" }}
      />

      {/* Clips */}
      {track.clips.map((clip) => {
        const isDraggingThis =
          drag !== null && drag.clipId === clip.id;
        const startUs = isDraggingThis ? drag!.previewStartUs : clip.startUs;
        const durUs = isDraggingThis ? drag!.previewDurationUs : clip.durationUs;

        const left = startUs * pxPerUs;
        const width = Math.max(6, durUs * pxPerUs);
        const selected = selectedClipId === clip.id;
        const thumbs = clip.assetId ? filmstrips[clip.assetId] : undefined;
        const assetName = clip.assetId
          ? mediaAssets.find((a) => a.id === clip.assetId)?.name
          : undefined;
        const label =
          clip.caption?.text ??
          clip.overlay?.text ??
          (track.type === "audio" ? assetName ?? "" : "");

        // Gain is only meaningful on audio; show it rather than hide it.
        const gain = clip.gain ?? 1;
        const muted = track.type === "audio" && gain === 0;

        return (
          <div
            key={clip.id}
            data-clip-id={clip.id}
            className={cx(
              "group absolute top-[3px] bottom-[3px] overflow-hidden rounded-[5px]",
              "transition-shadow duration-150",
              selected ? "z-[5]" : "",
            )}
            style={{
              left,
              width,
              background: theme.fill,
              boxShadow: selected
                ? `inset 0 0 0 1.5px ${theme.color}, 0 0 0 1px var(--bg), 0 4px 14px -4px rgba(0,0,0,0.8)`
                : `inset 0 0 0 1px rgba(255,255,255,0.07)`,
              opacity: isDraggingThis ? 0.9 : 1,
              cursor: "grab",
            }}
            onPointerDown={(e) => {
              e.stopPropagation();
              onSelectClip(clip.id);
              beginDrag(e, clip, "move");
            }}
          >
            {/* Track-colour cap along the top edge */}
            <span
              aria-hidden
              className="pointer-events-none absolute inset-x-0 top-0 h-[2px]"
              style={{ background: theme.color, opacity: selected ? 1 : 0.75 }}
            />

            {/* Video filmstrip */}
            {track.type === "video" && thumbs && thumbs.length > 0 ? (
              <div className="pointer-events-none absolute inset-0 top-[2px] flex opacity-85">
                {Array.from({ length: Math.ceil(width / 64) }).map((_, i) => (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    key={i}
                    src={thumbs[i % thumbs.length]}
                    alt=""
                    className="h-full shrink-0 object-cover"
                    style={{ width: 64 }}
                    draggable={false}
                  />
                ))}
              </div>
            ) : null}

            {/* Audio waveform */}
            {track.type === "audio" && clip.assetId && waveforms[clip.assetId] ? (
              <WaveformBlock
                peaks={waveforms[clip.assetId]}
                width={width}
                height={height - 6}
                color={`rgba(55, 211, 153, ${(0.22 + Math.min(gain, 2) * 0.29).toFixed(3)})`}
              />
            ) : null}

            {/* Label */}
            {label && (
              <div className="pointer-events-none absolute inset-x-1.5 bottom-[3px] truncate text-[10px] font-medium leading-tight text-white/95 [text-shadow:0_1px_2px_rgba(0,0,0,0.9)]">
                {label}
              </div>
            )}

            {muted && (
              <span
                className="pointer-events-none absolute right-1 top-1 flex h-4 w-4 items-center justify-center rounded-full bg-black/70 text-danger"
                title="Muted"
              >
                <IconVolumeMute size={10} />
              </span>
            )}

            {/* Trim handles */}
            <TrimHandle side="start" onPointerDown={(e) => beginDrag(e, clip, "trim-start")} />
            <TrimHandle side="end" onPointerDown={(e) => beginDrag(e, clip, "trim-end")} />
          </div>
        );
      })}
    </div>
  );
}

/** Edge grip revealed on hover — the bar is the affordance, not the cursor. */
function TrimHandle({
  side,
  onPointerDown,
}: {
  side: "start" | "end";
  onPointerDown: (e: React.PointerEvent) => void;
}) {
  return (
    <div
      onPointerDown={onPointerDown}
      className={cx(
        "absolute inset-y-0 flex w-2.5 items-center justify-center opacity-0 transition-opacity duration-150",
        "bg-black/45 group-hover:opacity-100",
        side === "start" ? "left-0 cursor-w-resize" : "right-0 cursor-e-resize",
      )}
    >
      <span className="h-3.5 w-px rounded-full bg-white/70" />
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
      // Rounded caps keep the waveform from looking like a barcode; older
      // engines without roundRect fall back to plain bars.
      const y = (height - bh) / 2;
      if (typeof ctx.roundRect === "function") {
        ctx.beginPath();
        ctx.roundRect(x, y, barW, bh, 1);
        ctx.fill();
      } else {
        ctx.fillRect(x, y, barW, bh);
      }
    }
  }, [peaks, width, height, color]);

  return <canvas ref={canvasRef} className="pointer-events-none absolute inset-y-0 left-0" />;
}
