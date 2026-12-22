"use client";

import { useMemo, useRef, useState } from "react";
import { useEditorStore, playbackController } from "@/lib/stores/editorStore";
import type { TimelineClip as ClipModel, TimelineTrack } from "@/lib/editor/model/types";
import { canPlaceClipOnTrack, findClosestFreeStartUs, findFreeStartUs, resolveGroupMoveUs, resolveTrim } from "@/lib/editor/timeline/TimelineOperations";
import { collectSnapPoints, resolveClipSnap, resolveSnap, snapThresholdUs } from "@/lib/editor/timeline/TimelineSnapping";
import { ClipFilmstrip, TRACK_HEIGHTS, TRACK_THEME, WaveformCanvas, laneHeight } from "./trackTheme";
import ClipTransitionControl from "./ClipTransitionControl";
import { dragEnded } from "@/lib/telemetry";
import { cx } from "@/components/ui";
import { IconVolumeMute, IconLock } from "@/components/icons";

export { TRACK_HEIGHTS };

const DRAG_THRESHOLD_PX = 4;
const MIN_TRIMMABLE_WIDTH_PX = 26;

interface DragState {
  clipId: string; mode: "move" | "trim-start" | "trim-end"; startX: number;
  origStartUs: number; origDurationUs: number; previewStartUs: number; previewDurationUs: number;
  hoverTrackId: string | null;
}

export default function TimelineTrackRow({
  track, pxPerUs, widthUs, selectedClipIds, onSelectClip, onToggleSelectClip, isMain = false,
}: {
  track: TimelineTrack; isMain?: boolean; pxPerUs: number; widthUs: number; selectedClipIds: string[];
  onSelectClip: (clipId: string | null) => void; onToggleSelectClip: (clipId: string) => void;
}) {
  const filmstrips = useEditorStore((s) => s.filmstrips);
  const waveforms = useEditorStore((s) => s.waveforms);
  const mediaAssets = useEditorStore((s) => s.project.mediaAssets);
  const collapsed = useEditorStore((s) => s.collapsedTrackIds.includes(track.id));
  const isDropTarget = useEditorStore((s) => s.dropTargetTrackId === track.id);
  const ghostPreview = useEditorStore((s) => (s.timelineDragPreview?.targetTrackId === track.id ? s.timelineDragPreview : null));
  const groupDragDeltaUs = useEditorStore((s) => s.groupDragDeltaUs);
  const [drag, setDrag] = useState<DragState | null>(null);
  const dragRef = useRef<DragState | null>(null);

  const height = laneHeight(track.type, { main: isMain, collapsed });
  const theme = TRACK_THEME[track.type];

  const junctions = useMemo(() => {
    if (track.type !== "video" || track.clips.length < 2) return [];
    const sorted = [...track.clips].sort((a, b) => a.startUs - b.startUs);
    return sorted.slice(0, -1).map((outgoing, i) => ({
      outgoing, incoming: sorted[i + 1],
      transition: track.transitions?.find((t) => t.afterClipId === outgoing.id),
    }));
  }, [track]);

  const beginDrag = (e: React.PointerEvent, clip: ClipModel, mode: DragState["mode"]) => {
    if (track.locked || e.button !== 0) return;
    e.stopPropagation(); e.preventDefault();
    const store = useEditorStore.getState();
    const groupIds = mode === "move" && selectedClipIds.length > 1 && selectedClipIds.includes(clip.id) ? [...selectedClipIds] : null;
    const points = collectSnapPoints(store.project, { playheadUs: store.playheadUs, excludeClipIds: groupIds ?? [clip.id] });
    const thresholdUs = snapThresholdUs(pxPerUs);
    const dragLabel = clip.caption?.text ?? clip.overlay?.text ?? (clip.assetId ? store.project.mediaAssets.find((a) => a.id === clip.assetId)?.name : undefined) ?? "Clip";
    const state: DragState = { clipId: clip.id, mode, startX: e.clientX, origStartUs: clip.startUs, origDurationUs: clip.durationUs, previewStartUs: clip.startUs, previewDurationUs: clip.durationUs, hoverTrackId: null };
    const startY = e.clientY;
    // oxlint-disable-next-line react/purity
    const startedMs = performance.now();
    let active = false, lastX = e.clientX, headingForNewLane = false;
    (e.target as HTMLElement).setPointerCapture?.(e.pointerId);

    const onMove = (ev: PointerEvent) => {
      if (!active) {
        if (Math.hypot(ev.clientX - state.startX, ev.clientY - startY) < DRAG_THRESHOLD_PX) return;
        active = true; dragRef.current = state; setDrag(state);
      }
      const cur = dragRef.current;
      if (!cur) return;
      lastX = ev.clientX;
      const st = useEditorStore.getState();
      const snap = st.snapEnabled && !ev.altKey;
      const deltaUs = Math.round((ev.clientX - cur.startX) / pxPerUs);
      let nextStart = cur.origStartUs, nextDur = cur.origDurationUs, snapAt: number | null = null;

      if (mode === "move" && groupIds) {
        let desired = Math.max(0, cur.origStartUs + deltaUs);
        if (snap) { const r = resolveClipSnap(desired, nextDur, points, thresholdUs); desired = r.us; snapAt = r.point?.us ?? null; }
        const resolved = resolveGroupMoveUs(st.project, groupIds, desired - cur.origStartUs);
        if (resolved !== desired - cur.origStartUs) snapAt = null;
        st.setGroupDragDelta(resolved);
        nextStart = cur.origStartUs + resolved;
      } else if (mode === "move") {
        nextStart = Math.max(0, cur.origStartUs + deltaUs);
        if (snap) { const r = resolveClipSnap(nextStart, nextDur, points, thresholdUs); nextStart = r.us; snapAt = r.point?.us ?? null; }
        const under = document.elementFromPoint(ev.clientX, ev.clientY);
        headingForNewLane = (track.type === "video" || track.type === "audio") && !!under?.closest("[data-new-lane-zone]");
        if (headingForNewLane) {
          st.setDropTargetTrack(null); st.setTimelineDragPreview(null);
          st.setPhantomLane({ trackType: track.type === "audio" ? "audio" : "video", startUs: nextStart, durationUs: nextDur, label: dragLabel });
          cur.hoverTrackId = null;
          st.setActiveSnap(snapAt);
          const u = { ...cur, previewStartUs: nextStart, previewDurationUs: nextDur };
          dragRef.current = u; setDrag(u);
          return;
        }
        st.setPhantomLane(null);
        const hoverId = (under?.closest("[data-track-id]") as HTMLElement | null)?.dataset.trackId ?? null;
        const hoverTrack = hoverId ? st.project.tracks.find((t) => t.id === hoverId) : undefined;
        const compat = hoverTrack && hoverTrack.id !== track.id && !hoverTrack.locked && canPlaceClipOnTrack(clip, track.type, hoverTrack.type);
        const nextHover = compat ? hoverTrack!.id : null;
        if (nextHover !== cur.hoverTrackId) { st.setDropTargetTrack(nextHover); cur.hoverTrackId = nextHover; }
        const dest = compat ? hoverTrack! : track;
        nextStart = findClosestFreeStartUs(dest.clips, nextStart, nextDur, dest.id === track.id ? clip.id : undefined);
        st.setTimelineDragPreview(nextHover ? { clipId: clip.id, sourceTrackId: track.id, targetTrackId: nextHover, startUs: nextStart, durationUs: nextDur, label: dragLabel } : null);
      } else if (mode === "trim-start") {
        let s = Math.max(0, Math.min(cur.origStartUs + cur.origDurationUs - 100_000, cur.origStartUs + deltaUs));
        if (snap) { const r = resolveSnap(s, points, thresholdUs); s = r.us; snapAt = r.point?.us ?? null; }
        const r = resolveTrim(track.clips, clip, { newStartUs: s });
        nextStart = r.startUs; nextDur = r.durationUs;
        if (nextStart !== Math.round(s)) snapAt = null;
      } else {
        let end = cur.origStartUs + cur.origDurationUs + deltaUs;
        if (snap) { const r = resolveSnap(end, points, thresholdUs); end = r.us; snapAt = r.point?.us ?? null; }
        nextDur = resolveTrim(track.clips, clip, { newDurationUs: end - cur.origStartUs }).durationUs;
        if (nextDur !== Math.round(end - cur.origStartUs)) snapAt = null;
      }
      st.setActiveSnap(snapAt);
      const updated = { ...cur, previewStartUs: nextStart, previewDurationUs: nextDur };
      dragRef.current = updated; setDrag(updated);
    };

    const onUp = (ev: PointerEvent) => {
      window.removeEventListener("pointermove", onMove); window.removeEventListener("pointerup", onUp); window.removeEventListener("pointercancel", onUp);
      // The browser took the gesture over (touch scroll, system swipe): the
      // user never let go, so nothing is committed.
      if (ev.type === "pointercancel") active = false;
      const cur = dragRef.current; dragRef.current = null; setDrag(null);
      const st = useEditorStore.getState();
      const groupDelta = st.groupDragDeltaUs ?? 0;
      st.setDropTargetTrack(null); st.setTimelineDragPreview(null); st.setActiveSnap(null); st.setGroupDragDelta(null); st.setPhantomLane(null);
      if (!active || !cur) return;
      dragEnded({ mode: cur.mode, duration_ms: Math.round(performance.now() - startedMs), distance_px: Math.round(lastX - cur.startX), cross_track: cur.hoverTrackId !== null, committed: cur.previewStartUs !== cur.origStartUs || cur.previewDurationUs !== cur.origDurationUs || cur.hoverTrackId !== null });
      if (cur.mode === "move" && groupIds) { if (groupDelta !== 0) st.moveClips(groupIds, groupDelta); }
      else if (cur.mode === "move" && headingForNewLane) st.moveClipToNewTrack(cur.clipId, cur.previewStartUs);
      else if (cur.mode === "move") {
        if (cur.hoverTrackId) st.moveClipToTrack(cur.clipId, cur.hoverTrackId, cur.previewStartUs !== cur.origStartUs ? cur.previewStartUs : undefined);
        else if (cur.previewStartUs !== cur.origStartUs) st.moveClip(cur.clipId, cur.previewStartUs);
      } else if (cur.mode === "trim-start" && (cur.previewStartUs !== cur.origStartUs || cur.previewDurationUs !== cur.origDurationUs)) {
        st.trimClip(cur.clipId, { newStartUs: cur.previewStartUs, newDurationUs: cur.previewDurationUs });
      } else if (cur.mode === "trim-end" && cur.previewDurationUs !== cur.origDurationUs) {
        st.trimClip(cur.clipId, { newDurationUs: cur.previewDurationUs });
      }
    };
    window.addEventListener("pointermove", onMove); window.addEventListener("pointerup", onUp); window.addEventListener("pointercancel", onUp);
  };

  return (
    <div
      className={cx("group/row relative border-b border-line-subtle transition-shadow duration-150", isDropTarget && "z-10 ring-1 ring-inset ring-primary", track.hidden && "opacity-40")}
      style={{ height, width: widthUs * pxPerUs, flexShrink: 0 }}
      data-track-type={track.type} data-track-id={track.id}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        const rect = e.currentTarget.getBoundingClientRect();
        const seek = (cx0: number) => playbackController.seekTo(Math.max(0, (cx0 - rect.left) / pxPerUs));
        const sx = e.clientX;
        playbackController.beginScrub(); seek(e.clientX);
        const move = (ev: PointerEvent) => seek(ev.clientX);
        const up = (ev: PointerEvent) => {
          window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); window.removeEventListener("pointercancel", up);
          playbackController.endScrub();
          if (Math.abs(ev.clientX - sx) < DRAG_THRESHOLD_PX) onSelectClip(null);
        };
        window.addEventListener("pointermove", move); window.addEventListener("pointerup", up); window.addEventListener("pointercancel", up);
      }}
      onDragOver={(e) => {
        if ((track.type !== "video" && track.type !== "audio") || track.locked || (!e.dataTransfer.types.includes("text/x-asset-id") && !e.dataTransfer.types.includes("Files"))) return;
        const st = useEditorStore.getState();
        const asset = st.draggingAssetId ? st.project.mediaAssets.find((a) => a.id === st.draggingAssetId) : undefined;
        const files = Array.from(e.dataTransfer.items).filter((i) => i.kind === "file");
        const isAudio = asset ? asset.type === "audio" : files.length > 0 && files.every((i) => i.type.startsWith("audio/"));
        if (isAudio !== (track.type === "audio")) return;
        e.preventDefault(); e.dataTransfer.dropEffect = "copy";
        const us = Math.max(0, (e.clientX - e.currentTarget.getBoundingClientRect().left) / pxPerUs);
        const dur = asset?.metadata.durationUs || 3_000_000, label = asset?.name ?? "New clip";
        if (track.clips.some((c) => us > c.startUs && us < c.startUs + c.durationUs)) {
          st.setTimelineDragPreview(null); st.setPhantomLane({ trackType: isAudio ? "audio" : "video", startUs: us, durationUs: dur, label });
        } else {
          st.setPhantomLane(null); st.setTimelineDragPreview({ clipId: "__incoming__", sourceTrackId: track.id, targetTrackId: track.id, startUs: findFreeStartUs(track.clips, us, dur), durationUs: dur, label });
        }
      }}
      onDragLeave={() => { const st = useEditorStore.getState(); st.setPhantomLane(null); st.setTimelineDragPreview(null); }}
      onDrop={(e) => {
        const st = useEditorStore.getState();
        st.setPhantomLane(null); st.setTimelineDragPreview(null); st.setDraggingAsset(null);
        if ((track.type !== "video" && track.type !== "audio") || track.locked) return;
        const us = Math.max(0, (e.clientX - e.currentTarget.getBoundingClientRect().left) / pxPerUs);
        if (e.dataTransfer.files.length) { e.preventDefault(); void st.importFilesToTimeline(e.dataTransfer.files, { trackId: track.id, startUs: us }); return; }
        const id = e.dataTransfer.getData("text/x-asset-id");
        if (id) { e.preventDefault(); st.dropAssetToTrack(id, track.id, us); }
      }}
    >
      <div aria-hidden className="pointer-events-none absolute inset-x-0 inset-y-[3px] rounded-[3px]" style={{ background: "rgba(255,255,255,0.014)" }} />
      {junctions.map((j) => <ClipTransitionControl key={`j-${j.outgoing.id}`} track={track} {...j} pxPerUs={pxPerUs} />)}

      {track.clips.map((clip) => {
        const isDrag = drag?.clipId === clip.id;
        const follows = groupDragDeltaUs !== null && !isDrag && selectedClipIds.includes(clip.id);
        const startUs = isDrag && !drag!.hoverTrackId ? drag!.previewStartUs : follows ? clip.startUs + groupDragDeltaUs : clip.startUs;
        const width = Math.max(6, (isDrag ? drag!.previewDurationUs : clip.durationUs) * pxPerUs);
        const selected = selectedClipIds.includes(clip.id);
        const thumbs = clip.assetId ? filmstrips[clip.assetId] : undefined;
        const label = clip.caption?.text ?? clip.overlay?.text ?? (clip.assetId ? mediaAssets.find((a) => a.id === clip.assetId)?.name : undefined) ?? "";
        const gain = clip.gain ?? 1;
        const handleW = Math.max(6, Math.min(12, Math.floor(width / 3)));

        return (
          <div
            key={clip.id} data-clip-id={clip.id}
            className={cx("group absolute top-[3px] bottom-[3px] overflow-hidden rounded-[5px] transition-shadow duration-150", selected && "z-5")}
            style={{
              left: startUs * pxPerUs, width, background: theme.fill, cursor: "grab", opacity: isDrag || follows ? 0.9 : 1,
              boxShadow: selected ? "inset 0 0 0 2px var(--cobalt), 0 0 0 1px var(--bg), 0 6px 18px -6px rgba(0,0,0,0.9)" : "inset 0 0 0 1px rgba(255,255,255,0.07)",
            }}
            onPointerDown={(e) => {
              e.stopPropagation();
              if (e.shiftKey || e.metaKey || e.ctrlKey) { onToggleSelectClip(clip.id); return; }
              if (!selectedClipIds.includes(clip.id)) onSelectClip(clip.id);
              if (track.type === "video") {
                const ph = useEditorStore.getState().playheadUs;
                if (ph < clip.startUs || ph >= clip.startUs + clip.durationUs) playbackController.seekTo(clip.startUs);
              }
              beginDrag(e, clip, "move");
            }}
          >
            <span aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-[2px]" style={{ background: theme.color, opacity: selected ? 1 : 0.75 }} />
            {track.locked && <span aria-hidden className="pointer-events-none absolute left-1 top-1 flex h-4 w-4 items-center justify-center rounded-full bg-black/70 text-ink-muted"><IconLock size={10} /></span>}
            {!collapsed && track.type === "video" && thumbs?.length ? <ClipFilmstrip thumbs={thumbs} width={width} /> : null}
            {!collapsed && track.type === "audio" && clip.assetId && waveforms[clip.assetId] ? (
              <WaveformCanvas peaks={waveforms[clip.assetId]} width={width} height={height - 6} color={`rgba(55, 211, 153, ${(0.22 + Math.min(gain, 2) * 0.29).toFixed(3)})`} />
            ) : null}
            {label && !collapsed && <div className="pointer-events-none absolute inset-x-1.5 bottom-[3px] truncate text-[10px] font-medium leading-tight text-white/95 [text-shadow:0_1px_2px_rgba(0,0,0,0.9)]">{label}</div>}
            {track.type === "audio" && gain === 0 && <span className="pointer-events-none absolute right-1 top-1 flex h-4 w-4 items-center justify-center rounded-full bg-black/70 text-danger" title="Muted"><IconVolumeMute size={10} /></span>}
            {!collapsed && width >= MIN_TRIMMABLE_WIDTH_PX && (["start", "end"] as const).map((side) => (
              <div
                key={side} onPointerDown={(e) => beginDrag(e, clip, side === "start" ? "trim-start" : "trim-end")}
                style={{ width: handleW }}
                className={cx("absolute inset-y-0 flex items-center justify-center bg-black/45 opacity-0 transition-opacity duration-100 group-hover:opacity-100", side === "start" ? "left-0 cursor-w-resize" : "right-0 cursor-e-resize")}
              >
                <span className="h-3.5 w-px rounded-full bg-white/70" />
              </div>
            ))}
          </div>
        );
      })}

      {ghostPreview && (
        <div
          aria-hidden className="pointer-events-none absolute top-[3px] bottom-[3px] z-20 overflow-hidden rounded-[5px] border border-dashed opacity-48 transition-[left,width] duration-75 ease-out"
          style={{ left: ghostPreview.startUs * pxPerUs, width: Math.max(6, ghostPreview.durationUs * pxPerUs), background: theme.fill, borderColor: theme.color }}
        >
          <span className="absolute inset-x-0 top-0 h-[2px]" style={{ background: theme.color }} />
          <span className="absolute inset-x-1.5 bottom-[3px] truncate text-[10px] font-medium leading-tight text-white/90 [text-shadow:0_1px_2px_rgba(0,0,0,0.9)]">{ghostPreview.label}</span>
        </div>
      )}
    </div>
  );
}
