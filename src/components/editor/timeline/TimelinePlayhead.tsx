"use client";

import { useEffect, useRef } from "react";
import { useEditorStore, playbackController } from "@/lib/stores/editorStore";

/**
 * The playhead line spanning ruler + all track rows.
 * Draggable via its handle; also draggable anywhere on the ruler.
 */
export default function TimelinePlayhead({
  pxPerUs,
  heightRef,
}: {
  pxPerUs: number;
  heightRef: React.RefObject<HTMLDivElement>;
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
      className="absolute top-0 w-px bg-white z-20 pointer-events-none"
      style={{ left: playheadUs * pxPerUs }}
    >
      {/* Handle */}
      <div
        className="absolute -top-0 -translate-x-1/2 w-4 h-4 rounded-b-md bg-white cursor-ew-resize pointer-events-auto"
        title="Drag to scrub"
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
        <div className="w-1 h-1 bg-black rounded-full absolute left-1/2 top-1.5 -translate-x-1/2" />
      </div>
    </div>
  );
}
