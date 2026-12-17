"use client";

import { useEffect, useRef } from "react";
import { useEditorStore, playbackController } from "@/lib/stores/editorStore";
import { beginPerformanceInteraction, finishPerformanceInteraction } from "@/lib/performance/devTrace";
import { RULER_HEIGHT } from "./trackTheme";

/** GPU-composited playhead line driven by direct store subscription (zero React renders during 60fps playback). */
export default function TimelinePlayhead({
  pxPerUs, heightRef, offsetPx = 0,
}: { pxPerUs: number; heightRef: React.RefObject<HTMLDivElement | null>; offsetPx?: number }) {
  const lineRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const place = (us: number) => {
      if (lineRef.current) lineRef.current.style.transform = `translateX(${offsetPx + us * pxPerUs}px)`;
      finishPerformanceInteraction("scrub-visual");
    };
    place(useEditorStore.getState().playheadUs);
    return useEditorStore.subscribe((s, p) => { if (s.playheadUs !== p.playheadUs) place(s.playheadUs); });
  }, [pxPerUs, offsetPx]);

  useEffect(() => {
    const syncH = () => { if (heightRef.current && lineRef.current) lineRef.current.style.height = `${heightRef.current.scrollHeight}px`; };
    syncH();
    const obs = new MutationObserver(syncH);
    if (heightRef.current) obs.observe(heightRef.current, { childList: true, subtree: true });
    return () => obs.disconnect();
  }, [heightRef]);

  return (
    <div ref={lineRef} className="pointer-events-none absolute left-0 top-0 z-10 w-px bg-primary will-change-transform" style={{ boxShadow: "0 0 6px var(--cobalt-glow)" }}>
      <div
        className="pointer-events-auto sticky top-0 -ml-[6.5px] flex w-[14px] cursor-ew-resize items-start justify-center rounded-t-[2px] rounded-b-[5px] bg-primary shadow-e1"
        title="Drag to scrub"
        style={{ height: RULER_HEIGHT - 10 }}
        onPointerDown={(e) => {
          e.preventDefault(); e.stopPropagation();
          playbackController.beginScrub();
          const startX = e.clientX, startUs = useEditorStore.getState().playheadUs;
          const move = (ev: PointerEvent) => { beginPerformanceInteraction("scrub-visual"); playbackController.seekTo(Math.max(0, startUs + (ev.clientX - startX) / pxPerUs)); };
          const up = () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); playbackController.endScrub(); };
          window.addEventListener("pointermove", move);
          window.addEventListener("pointerup", up);
        }}
      >
        <span className="mt-[5px] flex gap-[2px]"><span className="h-[7px] w-px rounded-full bg-white/55" /><span className="h-[7px] w-px rounded-full bg-white/55" /></span>
      </div>
    </div>
  );
}
