"use client";

import { useEffect, useRef } from "react";
import { useEditorStore, playbackController } from "@/lib/stores/editorStore";
import {
  beginPerformanceInteraction,
  finishPerformanceInteraction,
} from "@/lib/performance/devTrace";
import { RULER_HEIGHT } from "./trackTheme";

/**
 * The playhead line spanning ruler + all track rows.
 * Draggable via its handle; also draggable anywhere on the ruler.
 *
 * Position is updated imperatively via a direct store subscription so 60-120fps
 * playback triggers zero React re-renders on the timeline playhead.
 */
export default function TimelinePlayhead({
  pxPerUs,
  heightRef,
  offsetPx = 0,
}: {
  pxPerUs: number;
  heightRef: React.RefObject<HTMLDivElement | null>;
  /** Width of the track gutter, which shares the scroll container. */
  offsetPx?: number;
}) {
  const lineRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const syncPosition = (playheadUs: number) => {
      if (lineRef.current) {
        lineRef.current.style.left = `${offsetPx + playheadUs * pxPerUs}px`;
      }
      finishPerformanceInteraction("scrub-visual");
    };
    syncPosition(useEditorStore.getState().playheadUs);
    return useEditorStore.subscribe((state, prev) => {
      if (state.playheadUs === prev.playheadUs) return;
      syncPosition(state.playheadUs);
    });
  }, [offsetPx, pxPerUs]);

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
      className="pointer-events-none absolute top-0 z-10 w-px bg-primary"
      style={{
        left: offsetPx + useEditorStore.getState().playheadUs * pxPerUs,
        boxShadow: "0 0 6px var(--cobalt-glow)",
      }}
    >
      {/* Handle — a flag sitting in the ruler band. */}
      <div
        // Sticky rather than absolute: the ruler is pinned to the top of the
        // scroll container, so its scrubber flag has to stay with it instead of
        // sliding away up the timeline. Centring is done with a margin — a
        // `left` offset would make it stick horizontally too.
        className="pointer-events-auto sticky top-0 -ml-[6px] flex w-[13px] cursor-ew-resize items-start justify-center rounded-b-[4px] bg-primary shadow-e1"
        title="Drag to scrub"
        style={{ height: RULER_HEIGHT - 12 }}
        onPointerDown={(e) => {
          e.preventDefault();
          e.stopPropagation();
          // Scrub semantics: pause during the drag, resume on release.
          playbackController.beginScrub();
          const startX = e.clientX;
          const lastUs = useEditorStore.getState().playheadUs;
          const onMove = (ev: PointerEvent) => {
            beginPerformanceInteraction("scrub-visual");
            const deltaUs = (ev.clientX - startX) / pxPerUs;
            playbackController.seekTo(Math.max(0, lastUs + deltaUs));
          };
          const onUp = () => {
            window.removeEventListener("pointermove", onMove);
            window.removeEventListener("pointerup", onUp);
            playbackController.endScrub();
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
