"use client";

import { useEffect, useMemo, useRef } from "react";
import { useEditorStore, playbackController } from "@/lib/stores/editorStore";
import TimelineRuler from "./TimelineRuler";
import TimelineTrackRow from "./TimelineTrackRow";
import TimelinePlayhead from "./TimelinePlayhead";
import { projectDurationUs } from "@/lib/editor/timeline/TimelineEngine";

const DISPLAY_ORDER = ["video", "caption", "hook", "cta", "audio"] as const;
const MIN_VIEWPORT_SECONDS = 30;

export default function Timeline() {
  const project = useEditorStore((s) => s.project);
  const playheadUs = useEditorStore((s) => s.playheadUs);
  const zoom = useEditorStore((s) => s.zoom); // px per second
  const setZoom = useEditorStore((s) => s.setZoom);
  const selectedClipId = useEditorStore((s) => s.selectedClipId);
  const setSelectedClip = useEditorStore((s) => s.setSelectedClip);
  const scrollRef = useRef<HTMLDivElement>(null);

  const durationUs = Math.max(projectDurationUs(project), 0);
  const viewDurationUs = Math.max(
    durationUs + 10_000_000,
    MIN_VIEWPORT_SECONDS * 1_000_000,
  );
  const pxPerUs = zoom / 1e6;
  const contentWidth = Math.max(1, viewDurationUs * pxPerUs);

  const orderedTracks = useMemo(
    () =>
      [...project.tracks].sort(
        (a, b) =>
          DISPLAY_ORDER.indexOf(a.type as (typeof DISPLAY_ORDER)[number]) -
          DISPLAY_ORDER.indexOf(b.type as (typeof DISPLAY_ORDER)[number]),
      ),
    [project.tracks],
  );

  // Auto-scroll to keep the playhead visible during playback.
  useEffect(() => {
    const scroller = scrollRef.current;
    if (!scroller) return;
    const x = playheadUs * pxPerUs;
    const viewLeft = scroller.scrollLeft;
    const viewRight = viewLeft + scroller.clientWidth - 80;
    if (x < viewLeft || x > viewRight) {
      scroller.scrollLeft = Math.max(0, x - scroller.clientWidth / 2);
    }
  }, [playheadUs, pxPerUs]);

  return (
    <section className="h-64 shrink-0 border-t border-[var(--border)] bg-[var(--panel)] flex flex-col min-h-0 z-10">
      {/* Toolbar */}
      <div className="h-10 flex items-center gap-2 px-3 border-b border-[var(--border)] bg-[var(--panel)]">
        <button
          onClick={() => useEditorStore.getState().splitSelectedAtPlayhead()}
          disabled={!selectedClipId}
          title="Split at playhead (S)"
          className="px-2.5 py-1 text-[11px] font-medium rounded-md border border-[var(--border)] text-[var(--text-dim)] hover:text-white hover:border-white/25 disabled:opacity-30"
        >
          ✂ Split
        </button>
        <button
          onClick={() => {
            if (selectedClipId)
              useEditorStore.getState().deleteClipById(selectedClipId);
          }}
          disabled={!selectedClipId}
          title="Delete selected clip (Del)"
          className="px-2.5 py-1 text-[11px] font-medium rounded-md border border-[var(--border)] text-[var(--text-dim)] hover:text-white hover:border-white/25 disabled:opacity-30"
        >
          Delete
        </button>

        <span className="text-[10px] text-[var(--text-dim)] ml-2 hidden lg:inline">
          Space play · S split · Del delete · ←/→ step frames
        </span>

        <div className="flex-1" />

        <span className="text-[10px] font-mono text-[var(--text-dim)] tabular-nums">
          {(playheadUs / 1e6).toFixed(2)}s
        </span>
        <div className="w-px h-5 bg-[var(--border)]" />
        <button
          onClick={() => setZoom(zoom / 1.4)}
          className="w-7 h-7 rounded-md text-[var(--text-dim)] hover:text-white hover:bg-white/10"
        >
          −
        </button>
        <input
          type="range"
          min={12}
          max={300}
          value={zoom}
          onChange={(e) => setZoom(Number(e.target.value))}
          className="w-28"
          title="Timeline zoom"
        />
        <button
          onClick={() => setZoom(zoom * 1.4)}
          className="w-7 h-7 rounded-md text-[var(--text-dim)] hover:text-white hover:bg-white/10"
        >
          +
        </button>
      </div>

      {/* Scrollable timeline */}
      <div ref={scrollRef} className="flex-1 overflow-x-auto overflow-y-hidden min-h-0 relative">
        <div style={{ width: contentWidth }} className="relative min-h-full">
          <TimelineRuler
            widthUs={viewDurationUs}
            pxPerUs={pxPerUs}
            onSeek={(us) => playbackController.seekTo(us)}
          />

          {orderedTracks.map((track) => (
            <TimelineTrackRow
              key={track.id}
              track={track}
              pxPerUs={pxPerUs}
              widthUs={viewDurationUs}
              selectedClipId={selectedClipId}
              onSelectClip={setSelectedClip}
            />
          ))}

          <TimelinePlayhead pxPerUs={pxPerUs} heightRef={scrollRef} />
        </div>
      </div>
    </section>
  );
}
