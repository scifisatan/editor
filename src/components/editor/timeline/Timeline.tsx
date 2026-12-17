"use client";

import { selectionWorkspace } from "@/lib/stores/workspace";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useEditorStore, playbackController } from "@/lib/stores/editorStore";
import TimelineRuler from "./TimelineRuler";
import TimelineTrackRow from "./TimelineTrackRow";
import TimelinePlayhead from "./TimelinePlayhead";
import { projectDurationUs, findClip } from "@/lib/editor/timeline/TimelineEngine";
import { canMergeCaptions, canSplitAt } from "@/lib/editor/timeline/TimelineOperations";
import {
  ZOOM_MAX_PX_PER_SEC,
  ZOOM_MIN_PX_PER_SEC,
  anchoredScrollLeft,
  fitZoom,
  timeAtViewportPx,
} from "@/lib/editor/timeline/TimelineViewport";
import { formatTimecode } from "@/lib/editor/model/defaults";
import { TOOLBAR_ITEMS, resolveSelectionKind } from "./toolbarConfig";
import {
  GUTTER_WIDTH,
  GROUP_RANK,
  RULER_HEIGHT,
  TRACK_HEIGHTS,
  TRACK_THEME,
  groupOf,
  laneHeight,
} from "./trackTheme";
import { IconButton, Kbd, Slider, Tooltip, cx } from "@/components/ui";
import { Button as CossButton } from "@/components/ui/button";
import { Popover, PopoverPopup, PopoverTitle, PopoverTrigger } from "@/components/ui/popover";
import {
  ContextMenu,
  ContextMenuItem,
  ContextMenuPopup,
  ContextMenuShortcut,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import {
  IconArrowDown,
  IconArrowUp,
  IconCaptions,
  IconEye,
  IconEyeOff,
  IconKeyboard,
  IconCopy,
  IconLock,
  IconLockOpen,
  IconMagnet,
  IconMinus,
  IconPlus,
  IconScissors,
  IconTrash,
  IconTrimLeft,
  IconTrimRight,
  IconType,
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
      [["\u2318B"], "Toggle tools panel"],
      [["\u2318I"], "Toggle inspector"],
      [["\u2318Z"], "Undo"],
      [["\u21e7\u2318Z"], "Redo"],
    ],
  },
];

export default function Timeline({
  height,
  expanded = false,
  onToggleExpand,
}: {
  height: number;
  /** Whether the shell is currently giving the timeline all spare height. */
  expanded?: boolean;
  onToggleExpand?: () => void;
}) {
  const project = useEditorStore((s) => s.project);
  // NOTE: no `playheadUs` subscription here, deliberately. Playback moves
  // the playhead every frame, and subscribing re-rendered this component and
  // EVERY track row and clip at 60fps — playback lag that grew with clip
  // count. Playhead-dependent bits read it through narrow selectors, a store
  // subscription, or getState() at event time instead.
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

  /**
   * Lane visibility. The rule that earns its keep is "never show a lane that
   * has NEVER held a clip" — that is what keeps a fresh project from opening
   * as a wall of empty rows. The rule this replaces was "hide a lane the
   * moment its last clip leaves", which is a different rule and cost more than
   * it saved: emptying a lane removed a row and shifted every lane below it up
   * by its height, mid-gesture, under the cursor. Which lane a clip lives on
   * is the primary spatial fact in a timeline; a lane list that reorders
   * itself as a side effect of editing undermines that continuously.
   */
  const past = useEditorStore((s) => s.past);
  const future = useEditorStore((s) => s.future);

  /**
   * "Has held a clip" is read off reachable history rather than tracked in
   * state — it is derivable, so deriving it avoids a setState-in-effect and,
   * more usefully, gives the rule an exact meaning: a lane stays visible for
   * as long as undo can still reach a state in which it held something. It
   * therefore self-cleans once that history falls off the 50-entry stack.
   */
  const everUsed = useMemo(() => {
    const ids = new Set<string>();
    for (const snapshot of [...past, project, ...future]) {
      for (const track of snapshot.tracks) {
        if (track.clips.length > 0) ids.add(track.id);
      }
    }
    return ids;
  }, [past, project, future]);

  const visibleTracks = useMemo(
    () => orderedTracks.filter((t) => t.clips.length > 0 || everUsed.has(t.id)),
    [orderedTracks, everUsed],
  );

  // The base visual lane — first video lane in project order, which is the
  // bottom of the composite (see GROUP_RANK). Same rule as selectionWorkspace.
  const mainTrackId = project.tracks.find((t) => t.type === "video")?.id;

  // Contextual toolbar (Phase 1.4): the leading action block derives from
  // WHAT is selected, not a static row. See toolbarConfig for the map.
  const selected = useMemo(
    () => (selectedClipId ? findClip(project, selectedClipId) : null),
    [project, selectedClipId],
  );
  const selectionKind = resolveSelectionKind(
    selected?.clip ?? null,
    selected?.track.type ?? null,
  );
  const selectedAsset = selected?.clip.assetId
    ? project.mediaAssets.find((a) => a.id === selected.clip.assetId)
    : undefined;
  // Volume needs an audio-bearing source: audio clips always, video clips
  // only when their asset actually carries audio.
  const canEditVolume =
    selectionKind === "audio" ||
    (selectionKind === "video" && !!selectedAsset?.metadata.hasAudio);
  const canMerge =
    selectionKind === "caption" &&
    selectedClipIds.length === 2 &&
    canMergeCaptions(project, selectedClipIds[0], selectedClipIds[1]);
  // A boolean selector: re-renders only when splittability flips.
  const canSplitSelection = useEditorStore(
    (s) => !!s.selectedClipId && canSplitAt(s.project, s.selectedClipId, s.playheadUs),
  );

  // Right-click menu: what was under the pointer decides the contents.
  // Right-clicking an unselected clip selects it first, matching every
  // native context menu.
  const [ctxClipId, setCtxClipId] = useState<string | null>(null);
  const handleTimelineContextMenu = (e: React.MouseEvent) => {
    const el = (e.target as HTMLElement).closest("[data-clip-id]");
    const clipId = el?.getAttribute("data-clip-id") ?? null;
    if (clipId && clipId !== selectedClipId && !selectedClipIds.includes(clipId)) {
      useEditorStore.getState().setSelectedClip(clipId);
    }
    setCtxClipId(clipId);
  };
  const ctxKind = (() => {
    if (!ctxClipId) return "none" as const;
    const found = findClip(project, ctxClipId);
    return resolveSelectionKind(found?.clip ?? null, found?.track.type ?? null);
  })();

  /* ------------------------------------------------------- anchored zoom */

  /**
   * Zoom holds a reference time still instead of pivoting on the origin.
   *
   * The anchor has to be sampled BEFORE the scale changes and applied AFTER
   * the new content width has been laid out, so it rides across the render in
   * a ref and lands in a layout effect — reading `pxPerUs` there rather than
   * the value we asked for, because the store clamps zoom to 12–300.
   */
  const pendingAnchor = useRef<{ anchorUs: number; fromPxPerUs: number } | null>(
    null,
  );

  const zoomTo = useCallback((nextZoom: number, anchorViewportPx?: number) => {
    const scroller = scrollRef.current;
    if (scroller) {
      // Default anchor is the playhead when it is on screen — that is what the
      // user is working on — and the viewport centre otherwise.
      const playheadUs = useEditorStore.getState().playheadUs;
      const playheadViewportPx =
        GUTTER_WIDTH + playheadUs * pxPerUs - scroller.scrollLeft;
      const playheadVisible =
        playheadViewportPx >= GUTTER_WIDTH &&
        playheadViewportPx <= scroller.clientWidth;
      const viewportPx =
        anchorViewportPx ??
        (playheadVisible
          ? playheadViewportPx
          : (GUTTER_WIDTH + scroller.clientWidth) / 2);
      pendingAnchor.current = {
        anchorUs: timeAtViewportPx(viewportPx, {
          scrollLeft: scroller.scrollLeft,
          pxPerUs,
          gutterPx: GUTTER_WIDTH,
        }),
        fromPxPerUs: pxPerUs,
      };
    }
    setZoom(nextZoom);
  }, [pxPerUs, setZoom]);

  useLayoutEffect(() => {
    const scroller = scrollRef.current;
    const pending = pendingAnchor.current;
    pendingAnchor.current = null;
    if (!scroller || !pending || pending.fromPxPerUs === pxPerUs) return;
    scroller.scrollLeft = anchoredScrollLeft(pending.anchorUs, {
      scrollLeft: scroller.scrollLeft,
      fromPxPerUs: pending.fromPxPerUs,
      toPxPerUs: pxPerUs,
    });
  }, [pxPerUs]);

  /** Show the whole edit. Scroll goes to 0 because the whole edit now fits. */
  const fitToProject = useCallback(() => {
    const scroller = scrollRef.current;
    if (!scroller) return;
    const next = fitZoom(projectDurationUs(useEditorStore.getState().project), scroller.clientWidth - GUTTER_WIDTH);
    if (next === null) return;
    pendingAnchor.current = null;
    setZoom(next);
    scroller.scrollLeft = 0;
  }, [setZoom]);

  /**
   * Fit once when an edit first has content — opening a project, or the
   * first footage landing in a new one — so it starts understandable instead
   * of as the first ten seconds of a long clip. Never again after that for
   * the same project: refitting on every edit would fight the user's zoom.
   */
  const hasContent = durationUs > 0;
  const fittedFor = useRef<string | null>(null);
  useEffect(() => {
    if (!hasContent || fittedFor.current === project.id) return;
    fittedFor.current = project.id;
    fitToProject();
  }, [hasContent, project.id, fitToProject]);

  /**
   * Wheel gestures, mapped the way every NLE maps them:
   *   ⌘/ctrl + wheel → zoom, anchored at the pointer (a trackpad pinch
   *                    arrives as exactly this event)
   *   shift + wheel  → pan horizontally
   *   plain wheel    → native vertical scroll through the lanes, untouched
   *
   * Non-passive, because zooming and panning both have to preventDefault:
   * ⌘+wheel is the browser's own page zoom, and React's synthetic onWheel is
   * registered passively, so it cannot.
   */
  useEffect(() => {
    const scroller = scrollRef.current;
    if (!scroller) return;
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        // Exponential in the delta so a trackpad pinch tracks the fingers
        // instead of accelerating away from them.
        const factor = Math.exp(-e.deltaY / 220);
        const rect = scroller.getBoundingClientRect();
        zoomTo(
          useEditorStore.getState().zoom * factor,
          e.clientX - rect.left,
        );
        return;
      }
      if (e.shiftKey && e.deltaX === 0) {
        e.preventDefault();
        scroller.scrollLeft += e.deltaY;
      }
    };
    scroller.addEventListener("wheel", onWheel, { passive: false });
    return () => scroller.removeEventListener("wheel", onWheel);
    // `zoomTo` is memoised on the scale it reads, so the listener is rebound
    // only when that changes — cheap, and it keeps the anchor honest.
  }, [zoomTo]);

  // Auto-scroll to keep the playhead visible as it moves.
  //
  // The gutter now shares this scroll container and sits sticky over the first
  // GUTTER_WIDTH pixels of the viewport, so "visible" starts there — without
  // that offset the playhead parks itself underneath the track names.
  //
  // Fires only when the playhead ACTUALLY moved — never on zoom alone, which
  // would yank the view back to the playhead and undo the anchoring above.
  //
  // A direct store subscription rather than a render dependency, so following
  // the playhead never re-renders the timeline (see the note at the top).
  useEffect(() => {
    return useEditorStore.subscribe((state, prev) => {
      const playheadUs = state.playheadUs;
      if (playheadUs === prev.playheadUs) return;
      const scroller = scrollRef.current;
      if (!scroller) return;
      const x = GUTTER_WIDTH + playheadUs * pxPerUs;
      const viewLeft = scroller.scrollLeft + GUTTER_WIDTH;
      const viewRight = scroller.scrollLeft + scroller.clientWidth - 80;
      if (x < viewLeft || x > viewRight) {
        scroller.scrollLeft = Math.max(0, x - (GUTTER_WIDTH + scroller.clientWidth) / 2);
      }
    });
  }, [pxPerUs]);

  return (
    <section
      aria-label="Timeline"
      className="z-10 flex shrink-0 select-none flex-col border-t border-line-subtle bg-surface-1"
      style={{ height }}
    >
      {/* ------------------------------------------------------------ toolbar */}
      {/* `overflow-x-auto` is the safety net, not the plan: the controls below
          shed width in priority order first (the duplicated time readout goes,
          then the zoom slider narrows), so scrolling only ever kicks in on a
          genuinely tiny window instead of being the normal state. */}
      <div
        className="flex shrink-0 items-center gap-1.5 overflow-x-auto border-b border-line-subtle bg-surface-1 px-2.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        style={{ height: TOOLBAR_HEIGHT }}
      >
        {/* Snapping mode */}
        <IconButton
          label={snapEnabled ? "Snapping on  N" : "Snapping off  N"}
          icon={<IconMagnet size={14} />}
          size="sm"
          tooltipSide="top"
          active={snapEnabled}
          onClick={() => toggleSnapping()}
        />

        {/* Contextual direct-action bar — exposes Split, Trim Left/Right,
            Duplicate and Delete directly in the toolbar (structural absence:
            only actions valid for the selected clip kind appear). */}
        {selectionKind !== "none" && selected ? (
          <>
            <span aria-hidden className="mx-0.5 h-4 w-px shrink-0 bg-line-subtle" />
            <div className="flex shrink-0 items-center gap-1">
              {TOOLBAR_ITEMS[selectionKind].includes("split") && (
                <Tooltip label="Split at playhead  S" side="top">
                  <button
                    type="button"
                    disabled={!canSplitSelection}
                    onClick={() => useEditorStore.getState().splitSelectedAtPlayhead()}
                    className="flex h-7 cursor-pointer items-center gap-1.5 rounded-md border border-line bg-surface-2 px-2 text-[11px] font-medium text-ink transition-colors hover:border-line-strong hover:bg-surface-3 disabled:pointer-events-none disabled:opacity-35"
                  >
                    <IconScissors size={13} />
                    <span>Split</span>
                  </button>
                </Tooltip>
              )}
              {TOOLBAR_ITEMS[selectionKind].includes("split") && (
                <>
                  <IconButton
                    label="Trim start to playhead  Q"
                    icon={<IconTrimLeft size={14} />}
                    size="sm"
                    tooltipSide="top"
                    disabled={!canSplitSelection}
                    onClick={() => useEditorStore.getState().trimSelectionToSide("left")}
                  />
                  <IconButton
                    label="Trim end to playhead  W"
                    icon={<IconTrimRight size={14} />}
                    size="sm"
                    tooltipSide="top"
                    disabled={!canSplitSelection}
                    onClick={() => useEditorStore.getState().trimSelectionToSide("right")}
                  />
                </>
              )}
              {TOOLBAR_ITEMS[selectionKind].includes("merge-captions") && canMerge && (
                <button
                  type="button"
                  onClick={() =>
                    useEditorStore
                      .getState()
                      .mergeSelectedCaptions(selectedClipIds[0], selectedClipIds[1])
                  }
                  className="flex h-7 cursor-pointer items-center gap-1 rounded-md border border-line bg-surface-2 px-2 text-[11px] font-medium text-ink transition-colors hover:bg-surface-3"
                >
                  <IconCaptions size={13} />
                  <span>Merge</span>
                </button>
              )}
              <IconButton
                label="Duplicate  ⌘D"
                icon={<IconCopy size={14} />}
                size="sm"
                tooltipSide="top"
                onClick={() => duplicateSelectedClips()}
              />
              <IconButton
                label={selectionCount > 1 ? `Delete ${selectionCount} clips  Del` : "Delete clip  Del"}
                icon={<IconTrash size={14} />}
                size="sm"
                tooltipSide="top"
                className="hover:text-danger"
                onClick={() => deleteSelectedClips()}
              />
            </div>

            <span aria-hidden className="mx-0.5 hidden h-4 w-px shrink-0 bg-line-subtle md:block" />

            {selectionCount <= 1 ? (
              <span
                className="hidden min-w-0 truncate rounded-md bg-surface-2/80 px-2 py-0.5 font-mono text-[10.5px] tabular-nums text-ink-muted md:inline"
                aria-live="polite"
              >
                <span className="text-ink">{formatTimecode(selected.clip.startUs)}</span>
                {" → "}
                <span className="text-ink">{formatTimecode(selected.clip.startUs + selected.clip.durationUs)}</span>
                <span className="text-ink-faint"> · {(selected.clip.durationUs / 1e6).toFixed(1)}s</span>
              </span>
            ) : (
              <span className="shrink-0 rounded-md bg-primary-soft px-2 py-0.5 text-[11px] font-medium text-primary" aria-live="polite">
                {selectionCount} selected
              </span>
            )}
          </>
        ) : hasContent ? (
          <span className="ml-1 hidden truncate text-[11px] text-ink-faint md:inline">
            Click a clip to split, trim, or inspect
          </span>
        ) : null}

        <div className="flex-1" />

        {/* --------------------------------------------------------- zoom */}
        <div className="flex min-w-0 items-center gap-1">
          <IconButton
            label="Zoom out  −"
            icon={<IconMinus size={14} />}
            size="sm"
            tooltipSide="top"
            onClick={() => zoomTo(zoom / 1.4)}
          />
          <Slider
            aria-label="Timeline zoom"
            min={ZOOM_MIN_PX_PER_SEC}
            max={ZOOM_MAX_PX_PER_SEC}
            value={zoom}
            onValueChange={(v) => zoomTo(Array.isArray(v) ? v[0] : v)}
            // The −/+ buttons beside it still zoom, so on a narrow window the
            // slider is the affordance to drop rather than the capability.
            className="hidden w-24 min-w-12 shrink lg:block"
          />
          <IconButton
            label="Zoom in  ="
            icon={<IconPlus size={14} />}
            size="sm"
            tooltipSide="top"
            onClick={() => zoomTo(zoom * 1.4)}
          />
        </div>

        {/* Visible words, not icons: "fit" and "expand" are the two ways out
            of a cramped timeline, and they should be findable without hover. */}
        <button
          type="button"
          onClick={fitToProject}
          disabled={!hasContent}
          title="Fit the whole edit in view"
          className="h-7 shrink-0 rounded-md border border-line px-2 text-[11px] font-medium text-ink-muted transition-colors hover:bg-surface-2 hover:text-ink disabled:opacity-40"
        >
          Fit
        </button>
        {onToggleExpand && (
          <button
            type="button"
            onClick={onToggleExpand}
            aria-pressed={expanded}
            title={expanded ? "Return the timeline to its saved height" : "Give the timeline all spare height"}
            className={cx(
              "flex h-7 shrink-0 items-center gap-1 rounded-md border px-2 text-[11px] font-medium transition-colors",
              expanded
                ? "border-primary-line bg-primary-soft text-primary"
                : "border-line text-ink-muted hover:bg-surface-2 hover:text-ink",
            )}
          >
            {expanded ? <IconArrowDown size={12} /> : <IconArrowUp size={12} />}
            {expanded ? "Collapse" : "Expand"}
          </button>
        )}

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
      <ContextMenu>
        <ContextMenuTrigger
          ref={scrollRef}
          className="relative min-h-0 flex-1 overflow-auto"
          onContextMenu={handleTimelineContextMenu}
        >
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

          {visibleTracks.map((track) => (
            <div key={track.id} className="flex">
              <TrackGutterRow
                track={track}
                isMain={track.id === mainTrackId}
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
                isMain={track.id === mainTrackId}
              />
            </div>
          ))}

          {/* The lane-to-be. Drawn like a real row so the drop's OUTCOME is
              visible before release — it is never in the project, and becomes
              real only if the drop is finalised. */}
          <PhantomLaneRow pxPerUs={pxPerUs} widthUs={viewDurationUs} />

          {/* Phase 0.1 — drop-zone detection. Empty canvas space below the
              content is a target in its own right: dropping here creates a
              new content-typed lane (B-roll / Overlay / Music…) instead of
              doing nothing. With no clips at all it becomes the empty state
              that starts the edit. */}
          <NewLaneDropZone
            pxPerUs={pxPerUs}
            widthUs={viewDurationUs}
            empty={visibleTracks.length === 0}
          />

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
        </ContextMenuTrigger>

        {/* Right-click menu — the home for everything that acts on a
            selection or a location. Contents follow the same config map as
            the old toolbar (toolbarConfig): a text element never offers
            Split or Volume, a video clip never offers text editing. On empty
            space it offers lane creation and paste instead. */}
        <ContextMenuPopup className="min-w-56">
          {ctxKind !== "none" && selected ? (
            TOOLBAR_ITEMS[ctxKind].map((action) => {
              const clip = selected.clip;
              switch (action) {
                case "edit":
                  return (
                    <ContextMenuItem
                      key={action}
                      onClick={() => {
                        const store = useEditorStore.getState();
                        store.setActiveTool(selectionWorkspace(store.project, store.selectedClipId) ?? store.activeTool);
                      }}
                    >
                      {ctxKind === "caption"
                        ? <IconCaptions size={14} />
                        : <IconType size={14} />}
                      Edit
                    </ContextMenuItem>
                  );
                case "split":
                  return (
                    <ContextMenuItem
                      key={action}
                      disabled={!canSplitSelection}
                      onClick={() => useEditorStore.getState().splitSelectedAtPlayhead()}
                    >
                      <IconScissors size={14} />
                      Split at playhead
                      <ContextMenuShortcut>S</ContextMenuShortcut>
                    </ContextMenuItem>
                  );
                case "volume": {
                  // Video clips whose asset carries no audio get no volume row.
                  if (!canEditVolume) return null;
                  return (
                    <div key={action} className="flex items-center gap-2 px-2 py-1.5">
                      <IconVolume size={13} className="shrink-0 text-ink-faint" />
                      <Slider
                        aria-label="Clip volume"
                        min={0}
                        max={2}
                        step={0.05}
                        value={[clip.gain ?? 1]}
                        onValueChange={(v) =>
                          useEditorStore
                            .getState()
                            .setClipGain(clip.id, Array.isArray(v) ? v[0] : v)
                        }
                        className="flex-1"
                      />
                      <span className="w-9 shrink-0 text-right font-mono text-2xs tabular-nums text-ink-muted">
                        {Math.round((clip.gain ?? 1) * 100)}%
                      </span>
                    </div>
                  );
                }
                case "merge-captions":
                  return (
                    <ContextMenuItem
                      key={action}
                      disabled={!canMerge}
                      onClick={() =>
                        useEditorStore
                          .getState()
                          .mergeSelectedCaptions(selectedClipIds[0], selectedClipIds[1])
                      }
                    >
                      <IconCaptions size={14} />
                      Merge
                    </ContextMenuItem>
                  );
                case "duplicate":
                  return (
                    <ContextMenuItem
                      key={action}
                      onClick={() => duplicateSelectedClips()}
                    >
                      <IconCopy size={14} />
                      Duplicate
                      <ContextMenuShortcut>⌘D</ContextMenuShortcut>
                    </ContextMenuItem>
                  );
                case "delete":
                  return (
                    <ContextMenuItem
                      key={action}
                      variant="destructive"
                      onClick={() => deleteSelectedClips()}
                    >
                      <IconTrash size={14} />
                      {selectionCount > 1 ? `Delete ${selectionCount}` : "Delete"}
                      <ContextMenuShortcut>Del</ContextMenuShortcut>
                    </ContextMenuItem>
                  );
              }
            })
          ) : (
            <>
              {/* No "Add layer" command any more: it created a track that
                  `visibleTracks` immediately hid, so the menu item produced no
                  perceptible change at all. Layers are made by dragging media
                  or a clip below the last lane, which creates the lane AND
                  fills it in one gesture — see the phantom lane. */}
              <ContextMenuItem onClick={() => useEditorStore.getState().pasteClips()}>
                <IconCopy size={14} />
                Paste at playhead
                <ContextMenuShortcut>⌘V</ContextMenuShortcut>
              </ContextMenuItem>
            </>
          )}
        </ContextMenuPopup>
      </ContextMenu>
    </section>
  );
}

/**
 * The lane that does not exist yet.
 *
 * Every route that would create a layer now previews it here first: dragging a
 * clip below the last lane, dragging an asset from the library onto empty
 * canvas, and dropping an asset ON TOP of an existing clip (which means
 * "overlay this" and has always silently produced a new lane — the decision
 * was correct, but it was invisible until after release).
 */
function PhantomLaneRow({
  pxPerUs,
  widthUs,
}: {
  pxPerUs: number;
  widthUs: number;
}) {
  const phantom = useEditorStore((s) => s.phantomLane);
  if (!phantom) return null;
  const theme = TRACK_THEME[phantom.trackType];
  const height = TRACK_HEIGHTS[phantom.trackType];

  return (
    <div className="flex" aria-hidden>
      <div
        className="sticky left-0 z-20 flex shrink-0 items-center gap-1.5 border-r border-b border-dashed border-primary/50 bg-surface-1 pl-2 pr-1.5"
        style={{ height, width: GUTTER_WIDTH }}
      >
        <span style={{ color: theme.color }} className="shrink-0 opacity-70">
          {theme.icon}
        </span>
        <span className="truncate text-[11px] font-medium text-primary">
          New layer
        </span>
      </div>
      <div
        className="relative border-b border-dashed border-primary/50 bg-primary/5"
        style={{ height, width: widthUs * pxPerUs }}
      >
        <div
          className="absolute top-[3px] bottom-[3px] overflow-hidden rounded-[5px] border border-dashed"
          style={{
            left: phantom.startUs * pxPerUs,
            width: Math.max(6, phantom.durationUs * pxPerUs),
            background: theme.fill,
            borderColor: theme.color,
            opacity: 0.6,
          }}
        >
          <span
            className="absolute inset-x-0 top-0 h-[2px]"
            style={{ background: theme.color }}
          />
          <span className="absolute inset-x-1.5 bottom-[3px] truncate text-[10px] font-medium leading-tight text-white/90 [text-shadow:0_1px_2px_rgba(0,0,0,0.9)]">
            {phantom.label}
          </span>
        </div>
      </div>
    </div>
  );
}

/** Phase 0.1 — the lane-creation drop target. Sits below the rendered rows;
 *  when no rows are visible at all it doubles as the empty-timeline state.
 *  Only asset drags from the Media panel are accepted (`text/x-asset-id`).
 */
function NewLaneDropZone({
  pxPerUs,
  widthUs,
  empty,
}: {
  pxPerUs: number;
  widthUs: number;
  empty: boolean;
}) {
  const [hover, setHover] = useState(false);

  return (
    <div className="flex">
      <div
        aria-hidden
        className="shrink-0 border-b border-line-subtle bg-surface-1"
        style={{ width: GUTTER_WIDTH, height: empty ? 112 : 48 }}
      />
      <div
        style={{ width: widthUs * pxPerUs, height: empty ? 112 : 48 }}
        className={cx(
          "relative flex items-center justify-center border-b border-line-subtle",
          "transition-colors duration-150",
          hover && "bg-primary/8 ring-1 ring-inset ring-primary",
        )}
        data-testid="new-lane-dropzone"
        // Marks the zone for `elementFromPoint` during a POINTER drag of an
        // existing clip, which cannot see HTML5 drag events at all.
        data-new-lane-zone=""
        onDragOver={(e) => {
          // "Files" is what a drag from the desktop carries. Rejecting it here
          // was the bug: the empty state says "Drag media here to start your
          // edit", and to a first-time user that means the file on their
          // desktop -- they have no library yet, because it is empty.
          const kind = e.dataTransfer.types;
          if (!kind.includes("text/x-asset-id") && !kind.includes("Files")) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = "copy";
          setHover(true);
          const store = useEditorStore.getState();
          const asset = store.draggingAssetId
            ? store.project.mediaAssets.find((a) => a.id === store.draggingAssetId)
            : undefined;
          store.setPhantomLane({
            trackType: asset?.type === "audio" ? "audio" : "video",
            startUs: Math.max(
              0,
              (e.clientX - e.currentTarget.getBoundingClientRect().left) / pxPerUs,
            ),
            durationUs: asset?.metadata.durationUs || 3_000_000,
            label: asset?.name ?? "New clip",
          });
        }}
        onDragLeave={() => {
          setHover(false);
          useEditorStore.getState().setPhantomLane(null);
        }}
        onDrop={(e) => {
          setHover(false);
          useEditorStore.getState().setPhantomLane(null);
          const rect = e.currentTarget.getBoundingClientRect();
          const us = Math.max(0, (e.clientX - rect.left) / pxPerUs);
          if (e.dataTransfer.files.length > 0) {
            e.preventDefault();
            void useEditorStore
              .getState()
              .importFilesToTimeline(e.dataTransfer.files, { startUs: us });
            return;
          }
          const assetId = e.dataTransfer.getData("text/x-asset-id");
          if (!assetId) return;
          e.preventDefault();
          useEditorStore.getState().dropAssetToNewTrack(assetId, us);
        }}
      >
        {empty ? (
          <span className="pointer-events-none sticky left-0 w-[calc(100vw-168px)] text-center text-xs text-ink-faint">
            Drag media here to start your edit
          </span>
        ) : hover ? (
          <span className="pointer-events-none sticky left-0 w-[calc(100vw-168px)] text-center text-xs font-medium text-primary">
            Release to add as a new layer
          </span>
        ) : null}
      </div>
    </div>
  );
}

/** Gutter cell: identity + mute/visibility/lock + z-order + remove. */
function TrackGutterRow({
  track,
  isMain,
  allTracks,
  canRaise,
  canLower,
}: {
  track: ReturnType<typeof useEditorStore.getState>["project"]["tracks"][number];
  isMain: boolean;
  allTracks: { id: string }[];
  canRaise: boolean;
  canLower: boolean;
}) {
  const theme = TRACK_THEME[track.type];
  const store = useEditorStore;
  const group = groupOf(track.type);
  const isVisual = group !== "audio";
  const collapsed = useEditorStore((s) => s.collapsedTrackIds.includes(track.id));
  const height = laneHeight(track.type, { main: isMain, collapsed });
  // A lane kept on screen because undo can still refill it (see `everUsed`).
  // It stays put so nothing shifts mid-gesture, but says it is empty and
  // steps back visually, so it reads as spare rather than as content.
  const empty = track.clips.length === 0;

  // Phase 0.3 — lane labels are editable in place: double-click the name.
  const [renaming, setRenaming] = useState(false);
  const commitRename = (value: string) => {
    setRenaming(false);
    store.getState().renameTrack(track.id, value);
  };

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
        (dimmed || empty) && "opacity-60",
      )}
      style={{ height, width: GUTTER_WIDTH }}
      data-gutter-track-id={track.id}
      // Double-clicking the lane name renames; double-clicking the rest of the
      // cell collapses. A collapsed lane keeps its clips visible as a strip,
      // so it still reads as occupied rather than disappearing.
      onDoubleClick={(e) => {
        if ((e.target as HTMLElement).closest("[data-lane-name]")) return;
        store.getState().toggleTrackCollapsed(track.id);
      }}
      title={collapsed ? "Double-click to expand this lane" : undefined}
    >
      <span style={{ color: theme.color }} className="shrink-0">
        {theme.icon}
      </span>
      {renaming ? (
        <input
          autoFocus
          defaultValue={track.name}
          aria-label="Track name"
          onBlur={(e) => commitRename(e.currentTarget.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") e.currentTarget.blur();
            if (e.key === "Escape") setRenaming(false);
          }}
          className="min-w-0 flex-1 rounded-[4px] bg-surface-3 px-1 py-0.5 text-[11px] text-ink outline-none ring-1 ring-primary"
        />
      ) : (
        <span
          data-lane-name
          className={cx(
            "min-w-0 flex-1 cursor-text truncate text-[11px]",
            isMain ? "font-semibold text-ink" : "font-medium text-ink-muted",
          )}
          title={`${isMain ? "Main video · " : ""}${track.name} — double-click to rename`}
          onDoubleClick={(e) => {
            e.stopPropagation();
            setRenaming(true);
          }}
        >
          {track.name}
        </span>
      )}

      {/* At-rest status: clip count, plus any non-default track state. */}
      <span className={cx(
        "flex shrink-0 items-center gap-1 text-ink-faint transition-opacity duration-(--dur-1)",
        "group-hover/gutter:opacity-0 group-focus-within/gutter:opacity-0",
        collapsed && "hidden",
      )}>
        {flags.map((f) => (
          <Tooltip key={f.label} label={f.label} side="top">
            <span>{f.icon}</span>
          </Tooltip>
        ))}
        {empty ? (
          <span className="text-[10px] italic">empty</span>
        ) : (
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
          collapsed && "hidden",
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
