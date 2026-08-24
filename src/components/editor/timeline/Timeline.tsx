"use client";

import { useEffect, useMemo, useRef } from "react";
import { useEditorStore, playbackController } from "@/lib/stores/editorStore";
import TimelineRuler from "./TimelineRuler";
import TimelineTrackRow from "./TimelineTrackRow";
import TimelinePlayhead from "./TimelinePlayhead";
import { projectDurationUs } from "@/lib/editor/timeline/TimelineEngine";
import { GUTTER_WIDTH, RULER_HEIGHT, TRACK_HEIGHTS, TRACK_THEME } from "./trackTheme";
import { Button, IconButton, Tooltip, cx } from "@/components/ui";
import { IconKeyboard, IconMinus, IconPlus, IconScissors, IconTrash } from "@/components/icons";

const DISPLAY_ORDER = ["video", "caption", "hook", "cta", "audio"] as const;
const MIN_VIEWPORT_SECONDS = 30;

const SHORTCUTS = [
  ["Space", "Play / pause"],
  ["S", "Split at playhead"],
  ["Del", "Delete clip"],
  ["← →", "Step one frame"],
  ["⇧ ← →", "Step one second"],
  ["Home", "Jump to start"],
];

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

  const lanesHeight = orderedTracks.reduce((sum, t) => sum + TRACK_HEIGHTS[t.type], 0);

  return (
    <section
      className="z-10 flex shrink-0 flex-col border-t border-line-subtle bg-surface-1"
      style={{ height: RULER_HEIGHT + lanesHeight + 42 }}
    >
      {/* Toolbar */}
      <div className="flex h-[42px] shrink-0 items-center gap-1.5 border-b border-line-subtle px-2.5">
        <Button
          size="sm"
          icon={<IconScissors size={13} />}
          disabled={!selectedClipId}
          title="Split at playhead (S)"
          onClick={() => useEditorStore.getState().splitSelectedAtPlayhead()}
        >
          Split
        </Button>
        <Button
          size="sm"
          icon={<IconTrash size={13} />}
          disabled={!selectedClipId}
          title="Delete selected clip (Del)"
          onClick={() => {
            if (selectedClipId) useEditorStore.getState().deleteClipById(selectedClipId);
          }}
        >
          Delete
        </Button>

        <Tooltip
          side="top"
          label={
            <span className="grid grid-cols-[auto_auto] gap-x-3 gap-y-1 py-0.5 text-left">
              {SHORTCUTS.map(([key, desc]) => (
                <span key={key} className="contents">
                  <kbd className="rounded-[4px] border border-line bg-surface-2 px-1 font-mono text-[10px] text-ink-muted">
                    {key}
                  </kbd>
                  <span className="text-ink-muted">{desc}</span>
                </span>
              ))}
            </span>
          }
        >
          <span className="ml-1 flex h-7 w-7 items-center justify-center rounded-sm text-ink-faint transition-colors hover:text-ink-muted">
            <IconKeyboard size={15} />
          </span>
        </Tooltip>

        <div className="flex-1" />

        <span className="font-mono text-xs tabular-nums text-ink-muted">
          {(playheadUs / 1e6).toFixed(2)}s
        </span>

        <div className="mx-1.5 h-5 w-px bg-line-subtle" />

        <IconButton
          label="Zoom out"
          icon={<IconMinus size={14} />}
          size="sm"
          tooltipSide="top"
          onClick={() => setZoom(zoom / 1.4)}
        />
        <input
          type="range"
          min={12}
          max={300}
          value={zoom}
          onChange={(e) => setZoom(Number(e.target.value))}
          className="w-24"
          aria-label="Timeline zoom"
          title={`${Math.round(zoom)} px / second`}
        />
        <IconButton
          label="Zoom in"
          icon={<IconPlus size={14} />}
          size="sm"
          tooltipSide="top"
          onClick={() => setZoom(zoom * 1.4)}
        />
      </div>

      {/* Gutter + lanes */}
      <div className="flex min-h-0 flex-1">
        {/* Track gutter — stays put while the lanes scroll. */}
        <div
          className="shrink-0 border-r border-line-subtle bg-surface-1"
          style={{ width: GUTTER_WIDTH }}
        >
          <div
            className="border-b border-line-subtle"
            style={{ height: RULER_HEIGHT }}
          />
          {orderedTracks.map((track) => {
            const theme = TRACK_THEME[track.type];
            return (
              <div
                key={track.id}
                className="flex items-center gap-2 border-b border-line-subtle px-2.5"
                style={{ height: TRACK_HEIGHTS[track.type] }}
              >
                <span style={{ color: theme.color }} className="shrink-0">
                  {theme.icon}
                </span>
                <span className="truncate text-[11px] font-medium text-ink-muted">
                  {theme.label}
                </span>
                {track.clips.length > 0 && (
                  <span className="ml-auto font-mono text-[10px] tabular-nums text-ink-faint">
                    {track.clips.length}
                  </span>
                )}
              </div>
            );
          })}
        </div>

        {/* Scrollable lanes */}
        <div
          ref={scrollRef}
          className={cx("relative min-h-0 flex-1 overflow-x-auto overflow-y-hidden")}
        >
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
      </div>
    </section>
  );
}
