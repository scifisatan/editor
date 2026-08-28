"use client";

import { useEffect, useMemo, useRef } from "react";
import { useEditorStore, playbackController } from "@/lib/stores/editorStore";
import TimelineRuler from "./TimelineRuler";
import TimelineTrackRow from "./TimelineTrackRow";
import TimelinePlayhead from "./TimelinePlayhead";
import FilterBar from "./FilterBar";
import { projectDurationUs } from "@/lib/editor/timeline/TimelineEngine";
import {
  GUTTER_WIDTH,
  GROUP_RANK,
  RULER_HEIGHT,
  TRACK_HEIGHTS,
  TRACK_THEME,
  groupOf,
} from "./trackTheme";
import { Button, IconButton, Kbd, Slider, Tooltip, cx } from "@/components/ui";
import { Button as CossButton } from "@/components/ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "@/components/ui/menu";
import { Popover, PopoverPopup, PopoverTitle, PopoverTrigger } from "@/components/ui/popover";
import {
  IconArrowDown,
  IconArrowUp,
  IconEye,
  IconEyeOff,
  IconFilm,
  IconKeyboard,
  IconCopy,
  IconLock,
  IconLockOpen,
  IconMagnet,
  IconMinus,
  IconMusic,
  IconPlus,
  IconScissors,
  IconTrash,
  IconVolume,
  IconVolumeMute,
} from "@/components/icons";

const MIN_VIEWPORT_SECONDS = 30;
const TOOLBAR_HEIGHT = 42;

/** Grouped the way the reference editors group them — a flat list of twenty
 *  rows is a wall; four short labelled runs are scannable.
 *
 *  Keys are an ARRAY per row: alternatives get one chip each, so "Space K"
 *  reads as two keys that both work rather than as one key called "Space K".
 *  Chords stay in a single chip, because that is what they are. */
const SHORTCUT_GROUPS: Array<{
  title: string;
  items: Array<[string[], string]>;
}> = [
  {
    title: "Playback",
    items: [
      [["Space", "K"], "Play / pause"],
      [["J", "L"], "Back / forward 1s"],
      [["\u2190", "\u2192"], "Step one frame"],
      [["\u21e7\u2190", "\u21e7\u2192"], "Step one second"],
      [["Home", "End"], "Jump to start / end"],
    ],
  },
  {
    title: "Editing",
    items: [
      [["S"], "Split at playhead"],
      [["Q"], "Trim to left of playhead"],
      [["W"], "Trim to right of playhead"],
      [["Del"], "Delete selection"],
      [["N"], "Toggle snapping"],
      [["\u2325 drag"], "Bypass snapping"],
    ],
  },
  {
    title: "Clipboard",
    items: [
      [["\u2318C"], "Copy selection"],
      [["\u2318X"], "Cut selection"],
      [["\u2318V"], "Paste at playhead"],
      [["\u2318D"], "Duplicate selection"],
    ],
  },
  {
    title: "Selection & view",
    items: [
      [["\u2318A"], "Select all clips"],
      [["Esc"], "Clear selection"],
      [["\u2212", "="], "Zoom out / in"],
      [["\u2318Z"], "Undo"],
      [["\u21e7\u2318Z"], "Redo"],
    ],
  },
];

export default function Timeline({ height }: { height: number }) {
  const project = useEditorStore((s) => s.project);
  const playheadUs = useEditorStore((s) => s.playheadUs);
  const zoom = useEditorStore((s) => s.zoom); // px per second
  const setZoom = useEditorStore((s) => s.setZoom);
  const selectedClipId = useEditorStore((s) => s.selectedClipId);
  const selectedClipIds = useEditorStore((s) => s.selectedClipIds);
  const setSelectedClip = useEditorStore((s) => s.setSelectedClip);
  const toggleClipSelection = useEditorStore((s) => s.toggleClipSelection);
  const deleteSelectedClips = useEditorStore((s) => s.deleteSelectedClips);
  const duplicateSelectedClips = useEditorStore((s) => s.duplicateSelectedClips);
  const snapEnabled = useEditorStore((s) => s.snapEnabled);
  const toggleSnapping = useEditorStore((s) => s.toggleSnapping);
  const activeSnapUs = useEditorStore((s) => s.activeSnapUs);
  const scrollRef = useRef<HTMLDivElement>(null);

  const durationUs = Math.max(projectDurationUs(project), 0);
  const viewDurationUs = Math.max(
    durationUs + 10_000_000,
    MIN_VIEWPORT_SECONDS * 1_000_000,
  );
  const pxPerUs = zoom / 1e6;
  const contentWidth = Math.max(1, viewDurationUs * pxPerUs);
  const selectionCount = selectedClipIds.length;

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
  //
  // The gutter now shares this scroll container and sits sticky over the first
  // GUTTER_WIDTH pixels of the viewport, so "visible" starts there — without
  // that offset the playhead parks itself underneath the track names.
  useEffect(() => {
    const scroller = scrollRef.current;
    if (!scroller) return;
    const x = GUTTER_WIDTH + playheadUs * pxPerUs;
    const viewLeft = scroller.scrollLeft + GUTTER_WIDTH;
    const viewRight = scroller.scrollLeft + scroller.clientWidth - 80;
    if (x < viewLeft || x > viewRight) {
      scroller.scrollLeft = Math.max(0, x - (GUTTER_WIDTH + scroller.clientWidth) / 2);
    }
  }, [playheadUs, pxPerUs]);

  return (
    <section
      aria-label="Timeline"
      className="z-10 flex shrink-0 flex-col border-t border-line-subtle bg-surface-1"
      style={{ height }}
    >
      {/* ------------------------------------------------------------ toolbar */}
      {/* `overflow-x-auto` is the safety net, not the plan: the controls below
          shed width in priority order first (the duplicated time readout goes,
          then the zoom slider narrows), so scrolling only ever kicks in on a
          genuinely tiny window instead of being the normal state. */}
      <div
        className="flex shrink-0 items-center gap-1.5 overflow-x-auto border-b border-line-subtle px-2.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        style={{ height: TOOLBAR_HEIGHT }}
      >
        {/* Clip operations act on the selection, so they lead and they gray
            out together when there is nothing selected. */}
        <Button
          size="sm"
          className="shrink-0"
          icon={<IconScissors size={13} />}
          disabled={!selectedClipId}
          onClick={() => useEditorStore.getState().splitSelectedAtPlayhead()}
        >
          Split
        </Button>
        <Button
          size="sm"
          className="shrink-0"
          variant={selectionCount > 0 ? "danger" : "secondary"}
          icon={<IconTrash size={13} />}
          disabled={selectionCount === 0}
          onClick={() => deleteSelectedClips()}
        >
          {selectionCount > 1 ? `Delete ${selectionCount}` : "Delete"}
        </Button>

        <IconButton
          label="Duplicate  ⌘D"
          icon={<IconCopy size={13} />}
          size="sm"
          tooltipSide="top"
          disabled={selectionCount === 0}
          onClick={() => duplicateSelectedClips()}
        />

        <span aria-hidden className="mx-1 h-5 w-px shrink-0 bg-line-subtle" />

        {/* Snapping is a MODE, so it has to be visible at rest rather than
            living only on a keystroke — you should be able to tell why a clip
            jumped without pressing anything. */}
        <IconButton
          label={snapEnabled ? "Snapping on  N" : "Snapping off  N"}
          icon={<IconMagnet size={14} />}
          size="sm"
          tooltipSide="top"
          active={snapEnabled}
          onClick={() => toggleSnapping()}
        />

        <span aria-hidden className="mx-1 h-5 w-px shrink-0 bg-line-subtle" />

        {/* Two near-identical "+ Layer" / "+ Audio" buttons competed for the
            same glance. One menu states the intent once and lists the kinds. */}
        <Menu>
          <MenuTrigger
            render={
              <Button size="sm" className="shrink-0" icon={<IconPlus size={12} />}>
                Add track
              </Button>
            }
          />
          <MenuPopup align="start" sideOffset={6} className="min-w-52">
            <MenuItem
              onClick={() => useEditorStore.getState().addTimelineTrack("video")}
            >
              <IconFilm size={14} />
              Video layer
              <span className="ml-auto text-2xs text-ink-faint">stacks for PiP</span>
            </MenuItem>
            <MenuItem
              onClick={() => useEditorStore.getState().addTimelineTrack("audio")}
            >
              <IconMusic size={14} />
              Audio lane
              <span className="ml-auto text-2xs text-ink-faint">music · VO</span>
            </MenuItem>
          </MenuPopup>
        </Menu>

        <div className="flex-1" />

        {/* Hidden on narrow windows: the transport above the timeline already
            shows this exact value, so it is pure duplication to spend width on
            here when the primary controls need it. */}
        <span className="hidden shrink-0 font-mono text-xs tabular-nums text-ink-muted lg:inline">
          {(playheadUs / 1e6).toFixed(2)}s
        </span>

        <span aria-hidden className="mx-1 hidden h-5 w-px shrink-0 bg-line-subtle lg:block" />

        {/* --------------------------------------------------------- zoom */}
        <div className="flex min-w-0 items-center gap-1">
          <IconButton
            label="Zoom out  −"
            icon={<IconMinus size={14} />}
            size="sm"
            tooltipSide="top"
            onClick={() => setZoom(zoom / 1.4)}
          />
          <Slider
            aria-label="Timeline zoom"
            min={12}
            max={300}
            value={zoom}
            onValueChange={(v) => setZoom(Array.isArray(v) ? v[0] : v)}
            // The −/+ buttons beside it still zoom, so on a narrow window the
            // slider is the affordance to drop rather than the capability.
            className="hidden w-24 min-w-12 shrink lg:block"
          />
          <IconButton
            label="Zoom in  ="
            icon={<IconPlus size={14} />}
            size="sm"
            tooltipSide="top"
            onClick={() => setZoom(zoom * 1.4)}
          />
        </div>

        <span aria-hidden className="mx-1 h-5 w-px shrink-0 bg-line-subtle" />

        {/* Was an unlabelled <span>: invisible to screen readers and
            unreachable by keyboard. A popover also beats a tooltip here —
            eleven rows is something you read, not something you glimpse. */}
        <Popover>
          <PopoverTrigger
            aria-label="Keyboard shortcuts"
            render={<CossButton variant="ghost" size="icon-sm" />}
          >
            <IconKeyboard size={15} />
          </PopoverTrigger>
          {/* Two columns rather than one scrolling column: a reference you
              have to scroll is a reference you stop opening. */}
          <PopoverPopup side="top" align="end" sideOffset={8} className="w-[27rem]">
            <PopoverTitle className="mb-2.5 text-2xs font-semibold uppercase tracking-[0.09em] text-ink-faint">
              Keyboard shortcuts
            </PopoverTitle>
            <div className="grid grid-cols-2 items-start gap-x-5 gap-y-3.5">
              {SHORTCUT_GROUPS.map((group) => (
                <section key={group.title}>
                  <h4 className="mb-1.5 text-2xs font-medium text-ink-faint">
                    {group.title}
                  </h4>
                  <dl className="grid grid-cols-[auto_1fr] items-center gap-x-2.5 gap-y-1">
                    {group.items.map(([keys, desc]) => (
                      <div key={desc} className="contents">
                        <dt className="flex justify-self-start gap-1">
                          {keys.map((k) => (
                            <Kbd key={k}>{k}</Kbd>
                          ))}
                        </dt>
                        <dd className="text-2xs leading-tight text-ink-muted">
                          {desc}
                        </dd>
                      </div>
                    ))}
                  </dl>
                </section>
              ))}
            </div>
          </PopoverPopup>
        </Popover>
      </div>

      {/* Filter presets for the selected media clip — camera-app style,
          resident in the timeline rather than a floating inspector. */}
      <FilterBar />

      {/* Gutter + lanes — ONE scroll container for both axes.
       *
       * They used to be two siblings in a flex row: the gutter with
       * `overflow: visible`, the lanes with `overflow-y: hidden` (forced,
       * because `overflow-x: auto` stops the other axis being visible). The
       * flex line took its cross size from the scroller's definite height, so
       * both columns were exactly as tall as the viewport — the gutter spilled
       * its extra rows out and stayed scrollable, while the lanes column
       * clipped everything past the fold permanently. Past a certain number of
       * layers you could scroll down to a track's name and controls and find
       * no lane next to them.
       *
       * Scrolling both axes in one box removes the failure mode rather than
       * patching it: a gutter cell and its lane are now siblings in the same
       * flex row, so they cannot disagree about height or position. Sticky
       * positioning keeps the gutter pinned while panning horizontally and the
       * ruler pinned while scrolling vertically. */}
      <div ref={scrollRef} className="relative min-h-0 flex-1 overflow-auto">
        <div style={{ width: GUTTER_WIDTH + contentWidth }} className="relative">
          {/* Ruler row — pinned to the top so time stays readable however far
              down the stack you scroll. */}
          <div className="sticky top-0 z-30 flex" style={{ height: RULER_HEIGHT }}>
            <div
              className="sticky left-0 z-10 shrink-0 border-r border-b border-line-subtle bg-surface-1"
              style={{ width: GUTTER_WIDTH }}
            />
            <TimelineRuler
              widthUs={viewDurationUs}
              pxPerUs={pxPerUs}
              durationUs={durationUs}
              onSeek={(us) => playbackController.seekTo(us)}
            />
          </div>

          {orderedTracks.map((track) => (
            <div key={track.id} className="flex">
              <TrackGutterRow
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
              <TimelineTrackRow
                track={track}
                pxPerUs={pxPerUs}
                widthUs={viewDurationUs}
                selectedClipIds={selectedClipIds}
                onSelectClip={setSelectedClip}
                onToggleSelectClip={toggleClipSelection}
              />
            </div>
          ))}

          {/* Snap indicator — the line that explains the jump. Drawn under the
              sticky gutter (z-10) so it never paints over the track names. */}
          {activeSnapUs !== null && (
            <div
              aria-hidden
              className="pointer-events-none absolute inset-y-0 z-10 w-px bg-warn"
              style={{
                left: GUTTER_WIDTH + activeSnapUs * pxPerUs,
                boxShadow: "0 0 5px var(--warn-line)",
              }}
            />
          )}

          <TimelinePlayhead
            pxPerUs={pxPerUs}
            heightRef={scrollRef}
            offsetPx={GUTTER_WIDTH}
          />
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

  // A track whose state differs from the default has to say so at rest — the
  // hover controls are not a place to store information.
  const flags = [
    track.muted && { icon: <IconVolumeMute size={11} />, label: "Muted" },
    track.hidden && { icon: <IconEyeOff size={11} />, label: "Hidden" },
    track.locked && { icon: <IconLock size={11} />, label: "Locked" },
  ].filter(Boolean) as Array<{ icon: React.ReactNode; label: string }>;

  return (
    <div
      className={cx(
        // `sticky left-0` keeps the cell parked against the left edge while the
        // lanes pan horizontally; `shrink-0` stops flex from squeezing it.
        "group/gutter sticky left-0 z-20 flex shrink-0 items-center gap-1.5",
        "border-r border-b border-line-subtle bg-surface-1 pl-2 pr-1.5",
        "transition-opacity duration-(--dur-1)",
        dimmed && "opacity-60",
      )}
      style={{ height: TRACK_HEIGHTS[track.type], width: GUTTER_WIDTH }}
      data-gutter-track-id={track.id}
    >
      <span style={{ color: theme.color }} className="shrink-0">
        {theme.icon}
      </span>
      <span
        className="min-w-0 flex-1 truncate text-[11px] font-medium text-ink-muted"
        title={track.name}
      >
        {track.name}
      </span>

      {/* At-rest status: clip count, plus any non-default track state. */}
      <span className="flex shrink-0 items-center gap-1 text-ink-faint transition-opacity duration-(--dur-1) group-hover/gutter:opacity-0 group-focus-within/gutter:opacity-0">
        {flags.map((f) => (
          <Tooltip key={f.label} label={f.label} side="top">
            <span>{f.icon}</span>
          </Tooltip>
        ))}
        {track.clips.length > 0 && (
          <span className="font-mono text-[10px] tabular-nums">
            {track.clips.length}
          </span>
        )}
      </span>

      {/* Per-layer controls. Absolutely positioned so they cost the track name
          no width at rest — as inline `opacity-0` siblings they still reserved
          ~108px of the gutter, which is what truncated "Captions" to "Capti…".
          Focus-within keeps them reachable by keyboard. */}
      <span
        className={cx(
          "absolute inset-y-0 right-0 flex items-center gap-px pl-6 pr-1.5",
          "bg-gradient-to-r from-transparent via-surface-1 to-surface-1",
          "pointer-events-none opacity-0 transition-opacity duration-(--dur-1)",
          "group-hover/gutter:pointer-events-auto group-hover/gutter:opacity-100",
          "group-focus-within/gutter:pointer-events-auto group-focus-within/gutter:opacity-100",
        )}
      >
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
      disabled={disabled}
      onClick={onClick}
      className={cx(
        "flex h-[19px] w-[19px] cursor-pointer items-center justify-center rounded-[5px]",
        "text-ink-faint transition-colors duration-(--dur-1) hover:bg-surface-3",
        danger ? "hover:text-danger" : "hover:text-ink",
        active && "text-primary",
        disabled && "pointer-events-none opacity-25",
      )}
    >
      {children}
    </button>
  );
}
