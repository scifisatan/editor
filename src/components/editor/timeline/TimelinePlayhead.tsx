"use client";

import { useEffect, useRef } from "react";
import { useEditorStore, playbackController } from "@/lib/stores/editorStore";
import { RULER_HEIGHT } from "./trackTheme";

/**
 * The playhead line spanning ruler + all track rows.
 * Draggable via its handle; also draggable anywhere on the ruler.
 */
export default function TimelinePlayhead({
  pxPerUs,
  heightRef,
}: {
  pxPerUs: number;
  heightRef: React.RefObject<HTMLDivElement | null>;
}) {
  const playheadUs = useEditorStore((s) => s.playheadUs);
  const lineRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const update = () => {
      if (heightRef.current && lineRef.current) {
        lineRef.current.style.height = `${heightRef.current.scrollHeight}px`;
      }
    };
    update();
    const observer = new MutationObserver(update);
    if (heightRef.current) {
      observer.observe(heightRef.current, { childList: true, subtree: true });
    }
    return () => observer.disconnect();
  }, [heightRef]);

  return (
    <div
      ref={lineRef}
      className="pointer-events-none absolute top-0 z-20 w-px bg-accent"
      style={{ left: playheadUs * pxPerUs, boxShadow: "0 0 6px var(--accent-glow)" }}
    >
      {/* Handle — a flag sitting in the ruler band. */}
      <div
        className="pointer-events-auto absolute top-0 left-1/2 flex w-[13px] -translate-x-1/2 cursor-ew-resize items-start justify-center rounded-b-[4px] bg-accent shadow-e1"
        title="Drag to scrub"
        style={{ height: RULER_HEIGHT - 12 }}
        onPointerDown={(e) => {
          e.preventDefault();
          e.stopPropagation();
          const startX = e.clientX;
          const lastUs = useEditorStore.getState().playheadUs;
          const onMove = (ev: PointerEvent) => {
            const deltaUs = (ev.clientX - startX) / pxPerUs;
            playbackController.seekTo(Math.max(0, lastUs + deltaUs));
          };
          const onUp = () => {
            window.removeEventListener("pointermove", onMove);
            window.removeEventListener("pointerup", onUp);
          };
          window.addEventListener("pointermove", onMove);
          window.addEventListener("pointerup", onUp);
        }}
      >
        {/* Grip ridges so the handle reads as draggable. */}
        <span className="mt-[5px] flex gap-[2px]">
          <span className="h-[7px] w-px rounded-full bg-white/55" />
          <span className="h-[7px] w-px rounded-full bg-white/55" />
        </span>
      </div>
    </div>
  );
}
