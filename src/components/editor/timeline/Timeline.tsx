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
  const isEmpty = project.tracks.every((t) => t.clips.length === 0);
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
    <section className="h-72 shrink-0 border-t border-[var(--border)] bg-[var(--panel)] flex flex-col min-h-0 z-10 shadow-[0_-12px_30px_rgba(0,0,0,0.15)]">
      {/* Toolbar */}
      <div className="h-12 shrink-0 flex items-center gap-2 px-3 sm:px-4 border-b border-[var(--border)] bg-[var(--panel-raised)]">
        <div className="hidden sm:flex items-center gap-2 mr-2">
          <span className="eyebrow text-[9px]">Timeline</span>
          <span className="w-1 h-1 rounded-full bg-[var(--text-faint)]" />
          <span className="text-[10px] text-[var(--text-faint)]">{orderedTracks.length} tracks</span>
        </div>
        <button
          onClick={() => useEditorStore.getState().splitSelectedAtPlayhead()}
          disabled={!selectedClipId}
          title="Split at playhead (S)"
          className="px-2.5 py-1.5 text-[11px] font-semibold rounded-lg border border-[var(--border)] text-[var(--text-dim)] hover:text-white hover:bg-[var(--panel-hover)] hover:border-[var(--border-strong)] disabled:opacity-30 transition-colors"
        >
          <span className="inline-flex items-center gap-1.5"><svg viewBox="0 0 24 24" fill="none" className="w-3.5 h-3.5" aria-hidden="true"><circle cx="6.5" cy="7" r="2.2" stroke="currentColor" strokeWidth="1.8" /><circle cx="6.5" cy="17" r="2.2" stroke="currentColor" strokeWidth="1.8" /><path d="m8.5 8.5 10 6M8.5 15.5l10-6" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /></svg>Split</span>
        </button>
        <button
          onClick={() => {
            if (selectedClipId)
              useEditorStore.getState().deleteClipById(selectedClipId);
          }}
          disabled={!selectedClipId}
          title="Delete selected clip (Del)"
          className="inline-flex px-2.5 py-1.5 text-[11px] font-semibold rounded-lg border border-[var(--border)] text-[var(--text-dim)] hover:text-white hover:bg-[var(--panel-hover)] hover:border-[var(--border-strong)] disabled:opacity-30 transition-colors"
        >
          <span className="inline-flex items-center gap-1.5"><svg viewBox="0 0 24 24" fill="none" className="w-3.5 h-3.5" aria-hidden="true"><path d="M4 7h16M10 11v5M14 11v5M9 4h6l1 3H8l1-3Zm-3 3 1 13h10l1-13" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg>Delete</span>
        </button>

        <span className="text-[10px] text-[var(--text-faint)] ml-2 hidden xl:inline">
          Space to play · S to split · Delete to remove
        </span>

        <div className="flex-1" />

        <span className="text-[10px] font-mono text-[var(--text-dim)] tabular-nums whitespace-nowrap">
          <span className="text-[var(--accent)]">{(playheadUs / 1e6).toFixed(2)}</span>s
        </span>
        <div className="w-px h-5 bg-[var(--border)]" />
        <button
          onClick={() => setZoom(zoom / 1.4)}
          className="w-7 h-7 rounded-md text-[var(--text-dim)] hover:text-white hover:bg-[var(--panel-hover)]"
        >
          −
        </button>
        <input
          type="range"
          min={12}
          max={300}
          value={zoom}
          onChange={(e) => setZoom(Number(e.target.value))}
          className="w-16 sm:w-24"
          title="Timeline zoom"
        />
        <button
          onClick={() => setZoom(zoom * 1.4)}
          className="w-7 h-7 rounded-md text-[var(--text-dim)] hover:text-white hover:bg-[var(--panel-hover)]"
        >
          +
        </button>
      </div>

      {/* Scrollable timeline */}
      <div ref={scrollRef} className="flex-1 overflow-x-auto overflow-y-hidden min-h-0 relative bg-[#0d1317]">
        {isEmpty && (
          <div className="absolute inset-0 z-[15] flex items-center justify-center pointer-events-none">
            <p className="text-[11px] text-[var(--text-faint)] text-center leading-relaxed px-4">
              Your timeline is empty.
              <br />
              Import a clip from the Media panel, then choose{" "}
              <span className="text-[var(--text-dim)]">Add to timeline</span>.
            </p>
          </div>
        )}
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
