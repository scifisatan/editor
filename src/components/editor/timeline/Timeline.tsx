"use client";

import { useEffect, useMemo, useRef } from "react";
import { useEditorStore, playbackController } from "@/lib/stores/editorStore";
import TimelineRuler from "./TimelineRuler";
import TimelineTrackRow from "./TimelineTrackRow";
import TimelinePlayhead from "./TimelinePlayhead";
import { projectDurationUs } from "@/lib/editor/timeline/TimelineEngine";
import {
  GUTTER_WIDTH,
  GROUP_RANK,
  RULER_HEIGHT,
  TRACK_HEIGHTS,
  TRACK_THEME,
  groupOf,
} from "./trackTheme";
import { Button, IconButton, Tooltip, cx } from "@/components/ui";
import {
  IconArrowDown,
  IconArrowUp,
  IconEye,
  IconEyeOff,
  IconKeyboard,
  IconLock,
  IconLockOpen,
  IconMinus,
  IconPlus,
  IconScissors,
  IconTrash,
  IconVolume,
  IconVolumeMute,
} from "@/components/icons";

const MIN_VIEWPORT_SECONDS = 30;

/** The timeline never grows past this — extra layers scroll instead of shrinking the preview. */
const MAX_LANES_HEIGHT = 260;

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
  const selectedClipIds = useEditorStore((s) => s.selectedClipIds);
  const setSelectedClip = useEditorStore((s) => s.setSelectedClip);
  const toggleClipSelection = useEditorStore((s) => s.toggleClipSelection);
  const deleteSelectedClips = useEditorStore((s) => s.deleteSelectedClips);
  const scrollRef = useRef<HTMLDivElement>(null);

  const durationUs = Math.max(projectDurationUs(project), 0);
  const viewDurationUs = Math.max(
    durationUs + 10_000_000,
    MIN_VIEWPORT_SECONDS * 1_000_000,
  );
  const pxPerUs = zoom / 1e6;
  const contentWidth = Math.max(1, viewDurationUs * pxPerUs);

  // Multi-layer display order: media lanes → graphics → audio. Stable sort
  // keeps the project's array order inside each group (that order IS the
  // z-order the compositor uses).
  const orderedTracks = useMemo(
    () =>
      [...project.tracks].sort(
        (a, b) => GROUP_RANK[a.type] - GROUP_RANK[b.type],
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
      style={{
        height:
          RULER_HEIGHT + 42 + Math.min(lanesHeight, MAX_LANES_HEIGHT),
      }}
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
          onClick={() => deleteSelectedClips()}
        >
          Delete
        </Button>

        {/* Layer controls: multi-track is a first-class timeline feature. */}
        <div className="ml-2 flex items-center gap-1">
          <Button
            size="sm"
            icon={<IconPlus size={12} />}
            title="Add a video / overlay layer (stacks on top for PiP)"
            onClick={() => useEditorStore.getState().addTimelineTrack("video")}
          >
            Layer
          </Button>
          <Button
            size="sm"
            icon={<IconPlus size={12} />}
            title="Add an audio lane"
            onClick={() => useEditorStore.getState().addTimelineTrack("audio")}
          >
            Audio
          </Button>
        </div>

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

      {/* Gutter + lanes — scrolls vertically as one unit when tracks exceed the cap. */}
      <div className="flex min-h-0 flex-1 overflow-y-auto">
        {/* Track gutter — stays put while the lanes scroll. */}
        <div
          className="shrink-0 border-r border-line-subtle bg-surface-1"
          style={{ width: GUTTER_WIDTH }}
        >
          <div
            className="border-b border-line-subtle"
            style={{ height: RULER_HEIGHT }}
          />
          {orderedTracks.map((track) => (
            <TrackGutterRow
              key={track.id}
              track={track}
              allTracks={orderedTracks}
              canRaise={(() => {
                const same = orderedTracks.filter((t) => t.type === track.type);
                return same.findIndex((t) => t.id === track.id) > 0 && same.length > 1;
              })()}
              canLower={(() => {
                const same = orderedTracks.filter((t) => t.type === track.type);
                const idx = same.findIndex((t) => t.id === track.id);
                return idx >= 0 && idx < same.length - 1 && same.length > 1;
              })()}
            />
          ))}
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
                selectedClipIds={selectedClipIds}
                onSelectClip={setSelectedClip}
                onToggleSelectClip={toggleClipSelection}
              />
            ))}

            <TimelinePlayhead pxPerUs={pxPerUs} heightRef={scrollRef} />
          </div>
        </div>
      </div>
    </section>
  );
}

/** Gutter cell: identity + mute/visibility/lock + z-order + remove. */
function TrackGutterRow({
  track,
  allTracks,
  canRaise,
  canLower,
}: {
  track: ReturnType<typeof useEditorStore.getState>["project"]["tracks"][number];
  allTracks: { id: string }[];
  canRaise: boolean;
  canLower: boolean;
}) {
  const theme = TRACK_THEME[track.type];
  const store = useEditorStore;
  const group = groupOf(track.type);
  const isVisual = group !== "audio";

  // Hidden lanes render dimmed in the gutter so their state is legible even
  // when the hover-revealed controls are not showing.
  const dimmed = !!track.hidden;

  return (
    <div
      className={cx(
        "group/gutter flex items-center gap-1 border-b border-line-subtle pl-2 pr-1.5 transition-opacity",
        dimmed && "opacity-50",
      )}
      style={{ height: TRACK_HEIGHTS[track.type], width: GUTTER_WIDTH }}
      data-gutter-track-id={track.id}
    >
      <span style={{ color: theme.color }} className="shrink-0">
        {theme.icon}
      </span>
      <span className="min-w-0 flex-1 truncate text-[11px] font-medium text-ink-muted" title={track.name}>
        {track.name}
      </span>

      {/* Per-layer controls — appear on hover, stay visible when active. */}
      <span className="flex shrink-0 items-center gap-px opacity-0 transition-opacity group-hover/gutter:opacity-100 [&>button[data-active='true']]:opacity-100">
        {group !== "graphics" && (
          <GutterButton
            label={track.muted ? "Unmute track" : "Mute track"}
            active={!!track.muted}
            onClick={() => store.getState().toggleTrackMuted(track.id)}
          >
            {track.muted ? <IconVolumeMute size={11} /> : <IconVolume size={11} />}
          </GutterButton>
        )}
        {isVisual && (
          <GutterButton
            label={track.hidden ? "Show track" : "Hide track"}
            active={!!track.hidden}
            onClick={() => store.getState().toggleTrackHidden(track.id)}
          >
            {track.hidden ? <IconEyeOff size={11} /> : <IconEye size={11} />}
          </GutterButton>
        )}
        <GutterButton
          label={track.locked ? "Unlock track" : "Lock track"}
          active={!!track.locked}
          onClick={() => store.getState().toggleTrackLocked(track.id)}
        >
          {track.locked ? <IconLock size={11} /> : <IconLockOpen size={11} />}
        </GutterButton>
        <GutterButton
          label="Raise layer"
          disabled={!canRaise}
          onClick={() => store.getState().moveTrackLayer(track.id, -1)}
        >
          <IconArrowUp size={11} />
        </GutterButton>
        <GutterButton
          label="Lower layer"
          disabled={!canLower}
          onClick={() => store.getState().moveTrackLayer(track.id, 1)}
        >
          <IconArrowDown size={11} />
        </GutterButton>
        <GutterButton
          label="Remove track"
          danger
          disabled={allTracks.length <= 1}
          onClick={() => store.getState().removeTimelineTrack(track.id)}
        >
          <IconTrash size={11} />
        </GutterButton>
      </span>

      {track.clips.length > 0 && (
        <span className="ml-1 shrink-0 font-mono text-[10px] tabular-nums text-ink-faint group-hover/gutter:hidden">
          {track.clips.length}
        </span>
      )}
    </div>
  );
}

function GutterButton({
  label,
  active,
  danger,
  disabled,
  onClick,
  children,
}: {
  label: string;
  active?: boolean;
  danger?: boolean;
  disabled?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      aria-pressed={active}
      data-active={active ? "true" : undefined}
      disabled={disabled}
      onClick={onClick}
      className={cx(
        "flex h-[18px] w-[18px] items-center justify-center rounded-[4px] transition-colors",
        "text-ink-faint hover:bg-surface-3",
        danger ? "hover:text-danger" : "hover:text-ink",
        active && "text-accent",
        disabled && "pointer-events-none opacity-25",
      )}
    >
      {children}
    </button>
  );
}
