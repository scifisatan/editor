"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useEditorStore, playbackController } from "@/lib/stores/editorStore";
import { selectionWorkspace } from "@/lib/stores/workspace";
import TimelineRuler from "./TimelineRuler";
import TimelineTrackRow from "./TimelineTrackRow";
import TimelinePlayhead from "./TimelinePlayhead";
import { projectDurationUs, findClip, trackHasCaptionableAudio } from "@/lib/editor/timeline/TimelineEngine";
import { canMergeCaptions, canSplitAt } from "@/lib/editor/timeline/TimelineOperations";
import { ZOOM_MAX_PX_PER_SEC, ZOOM_MIN_PX_PER_SEC, anchoredScrollLeft, fitZoom, timeAtViewportPx } from "@/lib/editor/timeline/TimelineViewport";
import { formatTimecode } from "@/lib/editor/model/defaults";
import { TOOLBAR_ITEMS, resolveSelectionKind } from "./toolbarConfig";
import { GUTTER_WIDTH, GROUP_RANK, RULER_HEIGHT, TRACK_HEIGHTS, TRACK_THEME, groupOf, laneHeight } from "./trackTheme";
import {
  Button, ContextMenu, ContextMenuItem, ContextMenuPopup, ContextMenuShortcut, ContextMenuTrigger,
  IconButton, Kbd, Menu, MenuItem, MenuPopup, MenuTrigger, Popover, PopoverPopup, PopoverTitle, PopoverTrigger, Slider, Tooltip, cx,
} from "@/components/ui";
import {
  IconArrowDown, IconArrowUp, IconCaptions, IconCopy, IconEye, IconEyeOff, IconKeyboard, IconLock,
  IconLockOpen, IconMagnet, IconMinus, IconMore, IconPlus, IconScissors, IconSpinner, IconTrash, IconTrimLeft, IconTrimRight, IconType, IconVolume, IconVolumeMute,
} from "@/components/icons";

const SHORTCUTS: Array<{ title: string; items: Array<[string[], string]> }> = [
  { title: "Playback", items: [[["Space", "K"], "Play / pause"], [["J", "L"], "Back / forward 1s"], [["←", "→"], "Step one frame"], [["⇧←", "⇧→"], "Step one second"], [["Home", "End"], "Jump to start / end"]] },
  { title: "Editing", items: [[["S"], "Split at playhead"], [["Q"], "Trim to left of playhead"], [["W"], "Trim to right of playhead"], [["Del"], "Delete selection"], [["N"], "Toggle snapping"], [["⌥ drag"], "Bypass snapping"]] },
  { title: "Clipboard", items: [[["⌘C"], "Copy selection"], [["⌘X"], "Cut selection"], [["⌘V"], "Paste at playhead"], [["⌘D"], "Duplicate selection"]] },
  { title: "Selection & view", items: [[["⌘A"], "Select all clips"], [["Esc"], "Clear selection"], [["−", "="], "Zoom out / in"], [["⌘B"], "Toggle media panel"], [["⌘I"], "Toggle inspector"], [["⌘S"], "Save now"], [["⌘Z"], "Undo"], [["⇧⌘Z"], "Redo"]] },
];

export default function Timeline({ height, expanded = false, onToggleExpand }: { height: number; expanded?: boolean; onToggleExpand?: () => void }) {
  const project = useEditorStore((s) => s.project);
  const past = useEditorStore((s) => s.past);
  const future = useEditorStore((s) => s.future);
  const zoom = useEditorStore((s) => s.zoom);
  const selectedClipId = useEditorStore((s) => s.selectedClipId);
  const selectedClipIds = useEditorStore((s) => s.selectedClipIds);
  const snapEnabled = useEditorStore((s) => s.snapEnabled);
  const activeSnapUs = useEditorStore((s) => s.activeSnapUs);
  const canSplitSelection = useEditorStore((s) => !!s.selectedClipId && canSplitAt(s.project, s.selectedClipId, s.playheadUs));
  const { setZoom, setSelectedClip, toggleClipSelection, deleteSelectedClips, duplicateSelectedClips, toggleSnapping } = useEditorStore.getState();

  const scrollRef = useRef<HTMLDivElement>(null);
  const pendingAnchor = useRef<{ anchorUs: number; fromPxPerUs: number } | null>(null);
  const fittedFor = useRef<string | null>(null);
  const [ctxClipId, setCtxClipId] = useState<string | null>(null);

  const durationUs = Math.max(projectDurationUs(project), 0);
  const viewDurationUs = Math.max(durationUs + 10_000_000, 30_000_000);
  const pxPerUs = zoom / 1e6;
  const contentWidth = Math.max(1, viewDurationUs * pxPerUs);
  const hasContent = durationUs > 0;

  const orderedTracks = useMemo(() => [...project.tracks].sort((a, b) => GROUP_RANK[a.type] - GROUP_RANK[b.type]), [project.tracks]);
  const everUsed = useMemo(() => {
    const ids = new Set<string>();
    for (const snap of [...past, project, ...future]) for (const t of snap.tracks) if (t.clips.length) ids.add(t.id);
    return ids;
  }, [past, project, future]);
  const visibleTracks = useMemo(() => orderedTracks.filter((t) => t.clips.length > 0 || everUsed.has(t.id)), [orderedTracks, everUsed]);
  const mainTrackId = project.tracks.find((t) => t.type === "video")?.id;

  const selected = useMemo(() => (selectedClipId ? findClip(project, selectedClipId) : null), [project, selectedClipId]);
  const selectionKind = resolveSelectionKind(selected?.clip ?? null, selected?.track.type ?? null);
  const selectedAsset = selected?.clip.assetId ? project.mediaAssets.find((a) => a.id === selected.clip.assetId) : undefined;
  const canEditVolume = selectionKind === "audio" || (selectionKind === "video" && !!selectedAsset?.metadata.hasAudio);
  const canMerge = selectionKind === "caption" && selectedClipIds.length === 2 && canMergeCaptions(project, selectedClipIds[0], selectedClipIds[1]);
  const ctxFound = ctxClipId ? findClip(project, ctxClipId) : null;
  const ctxKind = resolveSelectionKind(ctxFound?.clip ?? null, ctxFound?.track.type ?? null);

  const zoomTo = useCallback((nextZoom: number, anchorViewportPx?: number) => {
    const el = scrollRef.current;
    if (el) {
      const phPx = GUTTER_WIDTH + useEditorStore.getState().playheadUs * pxPerUs - el.scrollLeft;
      const vpPx = anchorViewportPx ?? (phPx >= GUTTER_WIDTH && phPx <= el.clientWidth ? phPx : (GUTTER_WIDTH + el.clientWidth) / 2);
      pendingAnchor.current = { anchorUs: timeAtViewportPx(vpPx, { scrollLeft: el.scrollLeft, pxPerUs, gutterPx: GUTTER_WIDTH }), fromPxPerUs: pxPerUs };
    }
    setZoom(nextZoom);
  }, [pxPerUs, setZoom]);

  useLayoutEffect(() => {
    const el = scrollRef.current, p = pendingAnchor.current;
    pendingAnchor.current = null;
    if (el && p && p.fromPxPerUs !== pxPerUs) el.scrollLeft = anchoredScrollLeft(p.anchorUs, { scrollLeft: el.scrollLeft, fromPxPerUs: p.fromPxPerUs, toPxPerUs: pxPerUs });
  }, [pxPerUs]);

  const fitToProject = useCallback(() => {
    const el = scrollRef.current;
    const next = el ? fitZoom(projectDurationUs(useEditorStore.getState().project), el.clientWidth - GUTTER_WIDTH) : null;
    if (!el || next === null) return;
    pendingAnchor.current = null; setZoom(next); el.scrollLeft = 0;
  }, [setZoom]);

  useEffect(() => {
    if (!hasContent || fittedFor.current === project.id) return;
    fittedFor.current = project.id; fitToProject();
  }, [hasContent, project.id, fitToProject]);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        zoomTo(useEditorStore.getState().zoom * Math.exp(-e.deltaY / 220), e.clientX - el.getBoundingClientRect().left);
      } else if (e.shiftKey && e.deltaX === 0) {
        e.preventDefault(); el.scrollLeft += e.deltaY;
      }
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [zoomTo]);

  useEffect(() => useEditorStore.subscribe((s, p) => {
    if (s.playheadUs === p.playheadUs || !scrollRef.current) return;
    const el = scrollRef.current, x = GUTTER_WIDTH + s.playheadUs * pxPerUs;
    if (x < el.scrollLeft + GUTTER_WIDTH || x > el.scrollLeft + el.clientWidth - 80) el.scrollLeft = Math.max(0, x - (GUTTER_WIDTH + el.clientWidth) / 2);
  }), [pxPerUs]);

  return (
    <section aria-label="Timeline" className="z-10 flex shrink-0 select-none flex-col border-t border-line-subtle bg-surface-1" style={{ height }}>
      <div className="no-scrollbar flex h-[42px] shrink-0 items-center gap-1.5 overflow-x-auto border-b border-line-subtle px-2.5">
        <IconButton label={snapEnabled ? "Snapping on  N" : "Snapping off  N"} icon={<IconMagnet size={14} />} size="sm" tooltipSide="top" active={snapEnabled} onClick={toggleSnapping} />
        {selectionKind !== "none" && selected ? (
          <>
            <span aria-hidden className="mx-0.5 h-4 w-px shrink-0 bg-line-subtle" />
            <div className="flex shrink-0 items-center gap-1">
              {TOOLBAR_ITEMS[selectionKind].includes("split") && (
                <>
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
                  <IconButton label="Trim start to playhead  Q" icon={<IconTrimLeft size={14} />} size="sm" tooltipSide="top" disabled={!canSplitSelection} onClick={() => useEditorStore.getState().trimSelectionToSide("left")} />
                  <IconButton label="Trim end to playhead  W" icon={<IconTrimRight size={14} />} size="sm" tooltipSide="top" disabled={!canSplitSelection} onClick={() => useEditorStore.getState().trimSelectionToSide("right")} />
                </>
              )}
              {TOOLBAR_ITEMS[selectionKind].includes("merge-captions") && canMerge && (
                <button
                  type="button"
                  onClick={() => useEditorStore.getState().mergeSelectedCaptions(selectedClipIds[0], selectedClipIds[1])}
                  className="flex h-7 cursor-pointer items-center gap-1 rounded-md border border-line bg-surface-2 px-2 text-[11px] font-medium text-ink transition-colors hover:bg-surface-3"
                >
                  <IconCaptions size={13} />
                  <span>Merge</span>
                </button>
              )}
              <IconButton label="Duplicate  ⌘D" icon={<IconCopy size={14} />} size="sm" tooltipSide="top" onClick={duplicateSelectedClips} />
              <IconButton label={selectedClipIds.length > 1 ? `Delete ${selectedClipIds.length} clips  Del` : "Delete clip  Del"} icon={<IconTrash size={14} />} size="sm" tooltipSide="top" className="hover:text-danger" onClick={deleteSelectedClips} />
            </div>
            <span aria-hidden className="mx-0.5 hidden h-4 w-px shrink-0 bg-line-subtle md:block" />
            {selectedClipIds.length <= 1 ? (
              <span className="hidden min-w-0 truncate rounded-md bg-surface-2/80 px-2 py-0.5 font-mono text-[10.5px] tabular-nums text-ink-muted md:inline" aria-live="polite">
                <span className="text-ink">{formatTimecode(selected.clip.startUs)}</span>{" → "}<span className="text-ink">{formatTimecode(selected.clip.startUs + selected.clip.durationUs)}</span>
                <span className="text-ink-faint"> · {(selected.clip.durationUs / 1e6).toFixed(1)}s</span>
              </span>
            ) : (
              <span className="shrink-0 rounded-md bg-primary-soft px-2 py-0.5 text-[11px] font-medium text-primary" aria-live="polite">{selectedClipIds.length} selected</span>
            )}
          </>
        ) : hasContent ? (
          <span className="ml-1 hidden truncate text-[11px] text-ink-faint md:inline">Click a clip to split, trim, or inspect</span>
        ) : null}
        <div className="flex-1" />
        <div className="flex min-w-0 items-center gap-1">
          <IconButton label="Zoom out  −" icon={<IconMinus size={14} />} size="sm" tooltipSide="top" onClick={() => zoomTo(zoom / 1.4)} />
          <Slider aria-label="Timeline zoom" min={ZOOM_MIN_PX_PER_SEC} max={ZOOM_MAX_PX_PER_SEC} value={zoom} onValueChange={(v) => zoomTo(Array.isArray(v) ? v[0] : v)} className="hidden w-24 min-w-12 shrink lg:block" />
          <IconButton label="Zoom in  =" icon={<IconPlus size={14} />} size="sm" tooltipSide="top" onClick={() => zoomTo(zoom * 1.4)} />
        </div>
        <button type="button" onClick={fitToProject} disabled={!hasContent} title="Fit the whole edit in view" className="h-7 shrink-0 rounded-md border border-line px-2 text-[11px] font-medium text-ink-muted hover:bg-surface-2 hover:text-ink disabled:opacity-40">Fit</button>
        {onToggleExpand && (
          <button type="button" onClick={onToggleExpand} aria-pressed={expanded} className={cx("flex h-7 shrink-0 items-center gap-1 rounded-md border px-2 text-[11px] font-medium transition-colors", expanded ? "border-primary-line bg-primary-soft text-primary" : "border-line text-ink-muted hover:bg-surface-2 hover:text-ink")}>
            {expanded ? <IconArrowDown size={12} /> : <IconArrowUp size={12} />}{expanded ? "Collapse" : "Expand"}
          </button>
        )}
        <span aria-hidden className="mx-1 h-5 w-px shrink-0 bg-line-subtle" />
        <Popover>
          <PopoverTrigger aria-label="Keyboard shortcuts" render={<Button variant="ghost" size="icon-sm" />}><IconKeyboard size={15} /></PopoverTrigger>
          <PopoverPopup side="top" align="end" sideOffset={8} className="w-[27rem]">
            <PopoverTitle className="mb-2.5 text-2xs font-semibold uppercase tracking-[0.09em] text-ink-faint">Keyboard shortcuts</PopoverTitle>
            <div className="grid grid-cols-2 items-start gap-x-5 gap-y-3.5">
              {SHORTCUTS.map((g) => (
                <section key={g.title}>
                  <h4 className="mb-1.5 text-2xs font-medium text-ink-faint">{g.title}</h4>
                  <dl className="grid grid-cols-[auto_1fr] items-center gap-x-2.5 gap-y-1">
                    {g.items.map(([keys, desc]) => (
                      <div key={desc} className="contents">
                        <dt className="flex justify-self-start gap-1">{keys.map((k) => <Kbd key={k}>{k}</Kbd>)}</dt>
                        <dd className="text-2xs leading-tight text-ink-muted">{desc}</dd>
                      </div>
                    ))}
                  </dl>
                </section>
              ))}
            </div>
          </PopoverPopup>
        </Popover>
      </div>

      <ContextMenu>
        <ContextMenuTrigger
          ref={scrollRef} className="relative min-h-0 flex-1 overflow-auto"
          onContextMenu={(e) => {
            const clipId = (e.target as HTMLElement).closest("[data-clip-id]")?.getAttribute("data-clip-id") ?? null;
            if (clipId && !selectedClipIds.includes(clipId)) setSelectedClip(clipId);
            setCtxClipId(clipId);
          }}
        >
          <div style={{ width: GUTTER_WIDTH + contentWidth }} className="relative">
            <div className="sticky top-0 z-30 flex" style={{ height: RULER_HEIGHT }}>
              <div className="sticky left-0 z-10 shrink-0 border-r border-b border-line-subtle bg-surface-1" style={{ width: GUTTER_WIDTH }} />
              <TimelineRuler widthUs={viewDurationUs} pxPerUs={pxPerUs} durationUs={durationUs} onSeek={(us) => playbackController.seekTo(us)} />
            </div>

            {visibleTracks.map((track) => {
              const same = orderedTracks.filter((t) => t.type === track.type);
              const idx = same.findIndex((t) => t.id === track.id);
              return (
                <div key={track.id} className="flex">
                  <TrackGutterRow track={track} isMain={track.id === mainTrackId} totalTracks={orderedTracks.length} canRaise={idx > 0} canLower={idx >= 0 && idx < same.length - 1} />
                  <TimelineTrackRow track={track} pxPerUs={pxPerUs} widthUs={viewDurationUs} selectedClipIds={selectedClipIds} onSelectClip={setSelectedClip} onToggleSelectClip={toggleClipSelection} isMain={track.id === mainTrackId} />
                </div>
              );
            })}

            <PhantomLaneRow pxPerUs={pxPerUs} widthUs={viewDurationUs} />
            <NewLaneDropZone pxPerUs={pxPerUs} widthUs={viewDurationUs} empty={!visibleTracks.length} />

            {activeSnapUs !== null && (
              <div aria-hidden className="pointer-events-none absolute inset-y-0 z-10 w-px bg-warn" style={{ left: GUTTER_WIDTH + activeSnapUs * pxPerUs, boxShadow: "0 0 5px var(--warn-line)" }} />
            )}
            <TimelinePlayhead pxPerUs={pxPerUs} heightRef={scrollRef} offsetPx={GUTTER_WIDTH} />
          </div>
        </ContextMenuTrigger>

        <ContextMenuPopup className="min-w-56">
          {ctxKind !== "none" && selected ? TOOLBAR_ITEMS[ctxKind].map((action) => {
            const clip = selected.clip;
            if (action === "edit") return <ContextMenuItem key={action} onClick={() => { const st = useEditorStore.getState(); st.setActiveTool(selectionWorkspace(st.project, st.selectedClipId) ?? st.activeTool); }}>{ctxKind === "caption" ? <IconCaptions size={14} /> : <IconType size={14} />}Edit</ContextMenuItem>;
            if (action === "split") return <ContextMenuItem key={action} disabled={!canSplitSelection} onClick={() => useEditorStore.getState().splitSelectedAtPlayhead()}><IconScissors size={14} />Split at playhead<ContextMenuShortcut>S</ContextMenuShortcut></ContextMenuItem>;
            if (action === "volume") return canEditVolume ? (
              <div key={action} className="flex items-center gap-2 px-2 py-1.5">
                <IconVolume size={13} className="shrink-0 text-ink-faint" />
                <Slider aria-label="Clip volume" min={0} max={2} step={0.05} value={[clip.gain ?? 1]} onValueChange={(v) => useEditorStore.getState().setClipGain(clip.id, Array.isArray(v) ? v[0] : v)} className="flex-1" />
                <span className="w-9 shrink-0 text-right font-mono text-2xs tabular-nums text-ink-muted">{Math.round((clip.gain ?? 1) * 100)}%</span>
              </div>
            ) : null;
            if (action === "merge-captions") return <ContextMenuItem key={action} disabled={!canMerge} onClick={() => useEditorStore.getState().mergeSelectedCaptions(selectedClipIds[0], selectedClipIds[1])}><IconCaptions size={14} />Merge</ContextMenuItem>;
            if (action === "duplicate") return <ContextMenuItem key={action} onClick={duplicateSelectedClips}><IconCopy size={14} />Duplicate<ContextMenuShortcut>⌘D</ContextMenuShortcut></ContextMenuItem>;
            return <ContextMenuItem key={action} variant="destructive" onClick={deleteSelectedClips}><IconTrash size={14} />{selectedClipIds.length > 1 ? `Delete ${selectedClipIds.length}` : "Delete"}<ContextMenuShortcut>Del</ContextMenuShortcut></ContextMenuItem>;
          }) : (
            <ContextMenuItem onClick={() => useEditorStore.getState().pasteClips()}><IconCopy size={14} />Paste at playhead<ContextMenuShortcut>⌘V</ContextMenuShortcut></ContextMenuItem>
          )}
        </ContextMenuPopup>
      </ContextMenu>
    </section>
  );
}

function PhantomLaneRow({ pxPerUs, widthUs }: { pxPerUs: number; widthUs: number }) {
  const phantom = useEditorStore((s) => s.phantomLane);
  if (!phantom) return null;
  const theme = TRACK_THEME[phantom.trackType], height = TRACK_HEIGHTS[phantom.trackType];
  return (
    <div className="flex" aria-hidden>
      <div className="sticky left-0 z-20 flex shrink-0 items-center gap-1.5 border-r border-b border-dashed border-primary/50 bg-surface-1 pl-2 pr-1.5" style={{ height, width: GUTTER_WIDTH }}>
        <span style={{ color: theme.color }} className="shrink-0 opacity-70">{theme.icon}</span>
        <span className="truncate text-[11px] font-medium text-primary">New layer</span>
      </div>
      <div className="relative border-b border-dashed border-primary/50 bg-primary/5" style={{ height, width: widthUs * pxPerUs }}>
        <div className="absolute top-[3px] bottom-[3px] overflow-hidden rounded-[5px] border border-dashed opacity-60" style={{ left: phantom.startUs * pxPerUs, width: Math.max(6, phantom.durationUs * pxPerUs), background: theme.fill, borderColor: theme.color }}>
          <span className="absolute inset-x-0 top-0 h-[2px]" style={{ background: theme.color }} />
          <span className="absolute inset-x-1.5 bottom-[3px] truncate text-[10px] font-medium text-white/90">{phantom.label}</span>
        </div>
      </div>
    </div>
  );
}

function NewLaneDropZone({ pxPerUs, widthUs, empty }: { pxPerUs: number; widthUs: number; empty: boolean }) {
  const [hover, setHover] = useState(false);
  const h = empty ? 112 : 48;
  return (
    <div className="flex">
      <div aria-hidden className="shrink-0 border-b border-line-subtle bg-surface-1" style={{ width: GUTTER_WIDTH, height: h }} />
      <div
        style={{ width: widthUs * pxPerUs, height: h }} data-testid="new-lane-dropzone" data-new-lane-zone=""
        className={cx("relative flex items-center justify-center border-b border-line-subtle transition-colors", hover && "bg-primary/8 ring-1 ring-inset ring-primary")}
        onDragOver={(e) => {
          if (!e.dataTransfer.types.includes("text/x-asset-id") && !e.dataTransfer.types.includes("Files")) return;
          e.preventDefault(); e.dataTransfer.dropEffect = "copy"; setHover(true);
          const st = useEditorStore.getState();
          const a = st.draggingAssetId ? st.project.mediaAssets.find((x) => x.id === st.draggingAssetId) : undefined;
          st.setPhantomLane({ trackType: a?.type === "audio" ? "audio" : "video", startUs: Math.max(0, (e.clientX - e.currentTarget.getBoundingClientRect().left) / pxPerUs), durationUs: a?.metadata.durationUs || 3_000_000, label: a?.name ?? "New clip" });
        }}
        onDragLeave={() => { setHover(false); useEditorStore.getState().setPhantomLane(null); }}
        onDrop={(e) => {
          setHover(false); const st = useEditorStore.getState(); st.setPhantomLane(null);
          const us = Math.max(0, (e.clientX - e.currentTarget.getBoundingClientRect().left) / pxPerUs);
          if (e.dataTransfer.files.length) { e.preventDefault(); void st.importFilesToTimeline(e.dataTransfer.files, { startUs: us }); return; }
          const id = e.dataTransfer.getData("text/x-asset-id");
          if (id) { e.preventDefault(); st.dropAssetToNewTrack(id, us); }
        }}
      >
        {empty ? <span className="pointer-events-none sticky left-0 w-[calc(100vw-168px)] text-center text-xs text-ink-faint">Drag media here to start your edit</span>
          : hover ? <span className="pointer-events-none sticky left-0 w-[calc(100vw-168px)] text-center text-xs font-medium text-primary">Release to add as a new layer</span> : null}
      </div>
    </div>
  );
}

function TrackGutterRow({
  track, isMain, totalTracks, canRaise, canLower,
}: { track: ReturnType<typeof useEditorStore.getState>["project"]["tracks"][number]; isMain: boolean; totalTracks: number; canRaise: boolean; canLower: boolean }) {
  const theme = TRACK_THEME[track.type];
  const group = groupOf(track.type);
  const collapsed = useEditorStore((s) => s.collapsedTrackIds.includes(track.id));
  const generatingCaptions = useEditorStore((s) => s.generatingCaptions);
  const isGeneratingThis = useEditorStore((s) => s.generatingCaptionTrackId === track.id);
  const canCaption = useEditorStore((s) => trackHasCaptionableAudio(track, s.project.mediaAssets));
  const isCaptionSource = useEditorStore(
    (s) => s.project.captionSourceTrackId === track.id && s.project.tracks.some((t) => t.type === "caption" && t.clips.length > 0),
  );
  const [renaming, setRenaming] = useState(false);
  const empty = !track.clips.length;
  const st = useEditorStore.getState;

  const controls: Array<{ label: string; icon: React.ReactNode; active?: boolean; disabled?: boolean; onClick: () => void }> = [
    ...(canCaption ? [{
      label: isGeneratingThis
        ? "Stop generating captions"
        : track.muted
        ? `Unmute ${track.name} to add captions`
        : isCaptionSource
          ? `Replace captions using ${track.name}`
          : `Generate captions from ${track.name}`,
      active: isCaptionSource,
      disabled: !isGeneratingThis && (generatingCaptions || !!track.muted),
      icon: isGeneratingThis ? <IconSpinner size={11} /> : <IconCaptions size={11} />,
      onClick: () => { if (isGeneratingThis) st().cancelCaptions(); else void st().generateCaptions({ trackId: track.id }); },
    }] : []),
    ...(group !== "graphics" ? [{ label: track.muted ? "Unmute track" : "Mute track", active: !!track.muted, icon: track.muted ? <IconVolumeMute size={11} /> : <IconVolume size={11} />, onClick: () => st().toggleTrackMuted(track.id) }] : []),
    ...(group !== "audio" ? [{ label: track.hidden ? "Show track" : "Hide track", active: !!track.hidden, icon: track.hidden ? <IconEyeOff size={11} /> : <IconEye size={11} />, onClick: () => st().toggleTrackHidden(track.id) }] : []),
    { label: track.locked ? "Unlock track" : "Lock track", active: !!track.locked, icon: track.locked ? <IconLock size={11} /> : <IconLockOpen size={11} />, onClick: () => st().toggleTrackLocked(track.id) },
  ];
  // The buttons and the name share the row, so on hover the name gives up exactly
  // the width they take. Laid over it, they were drawn on top of the letters.
  const nameRoomPx = GUTTER_WIDTH - (controls.length + 1) * 20 - 34;

  return (
    <div
      className={cx("group/gutter sticky left-0 z-20 flex shrink-0 items-center gap-1.5 border-r border-b border-line-subtle bg-surface-1 pl-2 pr-1.5 transition-opacity", (track.hidden || empty) && "opacity-60")}
      style={{ height: laneHeight(track.type, { main: isMain, collapsed }), width: GUTTER_WIDTH, "--name-room": `${nameRoomPx}px` } as React.CSSProperties}
      data-gutter-track-id={track.id}
      // Quick clicks on a button, or in the menu (a portal), are not a double-click on the lane.
      onDoubleClick={(e) => { const el = e.target as HTMLElement; if (e.currentTarget.contains(el) && !el.closest("[data-lane-name], button")) st().toggleTrackCollapsed(track.id); }}
      title={collapsed ? "Double-click to expand this lane" : undefined}
    >
      <span style={{ color: theme.color }} className="shrink-0">{theme.icon}</span>
      {renaming ? (
        <input
          autoFocus defaultValue={track.name} aria-label="Track name"
          onBlur={(e) => { setRenaming(false); st().renameTrack(track.id, e.currentTarget.value); }}
          onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); if (e.key === "Escape") setRenaming(false); }}
          className="min-w-0 flex-1 rounded-[4px] bg-surface-3 px-1 py-0.5 text-[11px] text-ink outline-none ring-1 ring-primary"
        />
      ) : (
        <span data-lane-name className={cx("min-w-0 flex-1 cursor-text truncate text-[11px]", isMain ? "font-semibold text-ink" : "font-medium text-ink-muted", !collapsed && "group-hover/gutter:max-w-(--name-room) group-focus-within/gutter:max-w-(--name-room) group-has-data-popup-open/gutter:max-w-(--name-room)")} title={`${isMain ? "Main video · " : ""}${track.name} — double-click to rename`} onDoubleClick={(e) => { e.stopPropagation(); setRenaming(true); }}>
          {track.name}
        </span>
      )}
      <span className={cx("ml-auto flex shrink-0 items-center gap-1 text-ink-faint transition-opacity group-hover/gutter:opacity-0 group-focus-within/gutter:opacity-0 group-has-data-popup-open/gutter:opacity-0", collapsed && "hidden")}>
        {isGeneratingThis ? (
          <IconSpinner size={11} className="text-track-caption" />
        ) : isCaptionSource ? (
          <Tooltip label={`Caption source (${track.name})`} side="top">
            <span className="text-track-caption"><IconCaptions size={11} /></span>
          </Tooltip>
        ) : null}
        {track.muted && <Tooltip label="Muted" side="top"><span><IconVolumeMute size={11} /></span></Tooltip>}
        {track.hidden && <Tooltip label="Hidden" side="top"><span><IconEyeOff size={11} /></span></Tooltip>}
        {track.locked && <Tooltip label="Locked" side="top"><span><IconLock size={11} /></span></Tooltip>}
        {empty ? <span className="text-[10px] italic">empty</span> : <span className="font-mono text-[10px] tabular-nums">{track.clips.length}</span>}
      </span>
      <span className={cx("pointer-events-none absolute inset-y-0 right-0 flex items-center gap-px pr-1.5 opacity-0 transition-opacity group-hover/gutter:pointer-events-auto group-hover/gutter:opacity-100 group-focus-within/gutter:pointer-events-auto group-focus-within/gutter:opacity-100 group-has-data-popup-open/gutter:pointer-events-auto group-has-data-popup-open/gutter:opacity-100", collapsed && "hidden")}>
        {controls.map((c) => (
          <button key={c.label} type="button" title={c.label} aria-label={c.label} aria-pressed={c.active} disabled={c.disabled} onClick={c.onClick}
            className={cx("flex h-[19px] w-[19px] cursor-pointer items-center justify-center rounded-[5px] text-ink-faint transition-colors hover:bg-surface-3 hover:text-ink disabled:pointer-events-none disabled:opacity-30", c.active && "text-primary")}>
            {c.icon}
          </button>
        ))}
        <Menu>
          <MenuTrigger
            aria-label={`More actions for ${track.name}`} title="More"
            className="flex h-[19px] w-[19px] cursor-pointer items-center justify-center rounded-[5px] text-ink-faint transition-colors hover:bg-surface-3 hover:text-ink data-popup-open:bg-surface-3 data-popup-open:text-ink"
          >
            <IconMore size={13} />
          </MenuTrigger>
          <MenuPopup align="start">
            <MenuItem disabled={!canRaise} onClick={() => st().moveTrackLayer(track.id, -1)}><IconArrowUp size={14} />Raise layer</MenuItem>
            <MenuItem disabled={!canLower} onClick={() => st().moveTrackLayer(track.id, 1)}><IconArrowDown size={14} />Lower layer</MenuItem>
            <MenuItem variant="destructive" disabled={totalTracks <= 1} onClick={() => st().removeTimelineTrack(track.id)}><IconTrash size={14} />Remove track</MenuItem>
          </MenuPopup>
        </Menu>
      </span>
    </div>
  );
}
