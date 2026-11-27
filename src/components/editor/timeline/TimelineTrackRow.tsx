"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useEditorStore, playbackController } from "@/lib/stores/editorStore";
import type {
  TimelineClip as ClipModel,
  TimelineTrack,
  TimelineTransition,
} from "@/lib/editor/model/types";
import {
  canPlaceClipOnTrack,
  findClosestFreeStartUs,
  findFreeStartUs,
  resolveGroupMoveUs,
} from "@/lib/editor/timeline/TimelineOperations";
import {
  collectSnapPoints,
  resolveClipSnap,
  resolveSnap,
  snapThresholdUs,
} from "@/lib/editor/timeline/TimelineSnapping";
import { TRACK_HEIGHTS, TRACK_THEME, laneHeight } from "./trackTheme";
import ClipTransitionControl from "./ClipTransitionControl";
import { dragEnded } from "@/lib/telemetry";
import { cx } from "@/components/ui";
import { IconVolumeMute, IconLock } from "@/components/icons";

export { TRACK_HEIGHTS };

/**
 * Travel required before a press on a clip becomes a drag.
 *
 * Without it, `select` and `move` are the same gesture: a click with a couple
 * of pixels of hand tremor committed a real move command, and because moves
 * are position-corrected against neighbours, a 2px twitch could relocate a
 * clip to a neighbour's edge. It landed in undo history indistinguishable from
 * a deliberate move, which is what made "something moved and I don't know what
 * I did" the most common complaint about the timeline.
 *
 * 4px matches the threshold the preview stage already uses to tell a stage
 * click from a gizmo drag; the mobile scrubber uses 6px for tap-vs-scroll.
 */
const DRAG_THRESHOLD_PX = 4;

/** Widest a trim grip gets. It shrinks to a third of narrow clips. */
const TRIM_HANDLE_WIDTH_PX = 12;
/** Below this a clip is move-only — two grips would leave no body to grab. */
const MIN_TRIMMABLE_WIDTH_PX = 26;
/** Stand-in length for a still, or an asset whose duration is not known yet. */
const DEFAULT_PREVIEW_DURATION_US = 3_000_000;

interface DragState {
  clipId: string;
  mode: "move" | "trim-start" | "trim-end";
  startX: number;
  origStartUs: number;
  origDurationUs: number;
  previewStartUs: number;
  previewDurationUs: number;
  /** Set while a cross-lane move hovers a compatible track row. */
  hoverTrackId: string | null;
}

/**
 * A single timeline track row with draggable / trimmable clips.
 */
export default function TimelineTrackRow({
  track,
  pxPerUs,
  widthUs,
  selectedClipIds,
  onSelectClip,
  onToggleSelectClip,
  isMain = false,
}: {
  track: TimelineTrack;
  /** The base visual lane — drawn taller. See MAIN_VIDEO_TRACK_HEIGHT. */
  isMain?: boolean;
  pxPerUs: number;
  widthUs: number;
  selectedClipIds: string[];
  onSelectClip: (clipId: string | null) => void;
  onToggleSelectClip: (clipId: string) => void;
}) {
  const moveClip = useEditorStore((s) => s.moveClip);
  const trimClip = useEditorStore((s) => s.trimClip);
  const filmstrips = useEditorStore((s) => s.filmstrips);
  const waveforms = useEditorStore((s) => s.waveforms);
  const mediaAssets = useEditorStore((s) => s.project.mediaAssets);
  const [drag, setDrag] = useState<DragState | null>(null);
  const dragRef = useRef<DragState | null>(null);

  const collapsed = useEditorStore((s) => s.collapsedTrackIds.includes(track.id));
  const height = laneHeight(track.type, { main: isMain, collapsed });
  const theme = TRACK_THEME[track.type];
  const dropTargetTrackId = useEditorStore((s) => s.dropTargetTrackId);
  const timelineDragPreview = useEditorStore((s) => s.timelineDragPreview);
  // Every row reads the same live offset, which is how a multi-clip drag moves
  // clips on lanes the pointer never touches.
  const groupDragDeltaUs = useEditorStore((s) => s.groupDragDeltaUs);
  const isDropTarget = dropTargetTrackId === track.id;
  const ghostPreview =
    timelineDragPreview?.targetTrackId === track.id
      ? timelineDragPreview
      : null;

  // Junctions between adjacent clips on video lanes host transition objects.
  // Sorted by start; each neighbouring pair (a → b) may carry a transition.
  const junctions = useMemo(() => {
    if (track.type !== "video") return [];
    const sorted = [...track.clips].sort((a, b) => a.startUs - b.startUs);
    const out: Array<{
      outgoing: ClipModel;
      incoming: ClipModel;
      transition: TimelineTransition | undefined;
    }> = [];
    for (let i = 0; i < sorted.length - 1; i++) {
      out.push({
        outgoing: sorted[i],
        incoming: sorted[i + 1],
        transition: track.transitions?.find(
          (t) => t.afterClipId === sorted[i].id,
        ),
      });
    }
    return out;
  }, [track]);

  const beginDrag = (
    e: React.PointerEvent,
    clip: ClipModel,
    mode: DragState["mode"],
  ): void => {
    if (track.locked) return; // locked lanes reject move AND trim
    if (e.button !== 0) return; // right-click opens the context menu, not a drag
    e.stopPropagation();
    e.preventDefault();

    // Snap candidates are frozen for the duration of the drag: recomputing
    // them per pointermove would let a clip snap to the edge it is itself
    // creating as it moves.
    const store = useEditorStore.getState();
    /**
     * A drag that starts on a member of a multi-selection moves the WHOLE
     * selection — anything else makes "selected" mean one thing for Delete and
     * Duplicate and another for Drag. Frozen at drag start so a stray
     * selection change mid-gesture cannot retarget it.
     *
     * Cross-lane moves stay single-clip: dropping a selection that spans three
     * lanes onto one lane has no obvious meaning, and guessing at one is worse
     * than declining.
     */
    const groupIds =
      mode === "move" &&
      selectedClipIds.length > 1 &&
      selectedClipIds.includes(clip.id)
        ? [...selectedClipIds]
        : null;
    const points = collectSnapPoints(store.project, {
      playheadUs: store.playheadUs,
      // Every clip that is moving has to be excluded, or the group snaps to
      // an edge it is carrying along with it.
      excludeClipIds: groupIds ?? [clip.id],
    });
    const thresholdUs = snapThresholdUs(pxPerUs);
    const dragLabel =
      clip.caption?.text ??
      clip.overlay?.text ??
      (clip.assetId
        ? store.project.mediaAssets.find((asset) => asset.id === clip.assetId)?.name
        : undefined) ??
      "Clip";
    /** Alt is the standard momentary snap bypass — held, the drag is free. */
    let bypass = e.altKey;
    const snappingOn = () => useEditorStore.getState().snapEnabled && !bypass;
    const state: DragState = {
      clipId: clip.id,
      mode,
      startX: e.clientX,
      origStartUs: clip.startUs,
      origDurationUs: clip.durationUs,
      previewStartUs: clip.startUs,
      previewDurationUs: clip.durationUs,
      hoverTrackId: null,
    };
    // The gesture is ARMED, not active: `dragRef`/`setDrag` stay empty until
    // the pointer has travelled DRAG_THRESHOLD_PX, so a press that never
    // really moves stays a pure selection and commits nothing.
    const startY = e.clientY;
    let active = false;
    // Gesture-level telemetry: ONE drag_ended event per gesture with
    // duration/distance — never per-pointermove noise.
    // `beginDrag` is a pointerdown handler, not render-phase code — the purity
    // rule cannot see that a function declared in the component body is only
    // ever invoked from an event. The directive must stay a single line.
    // oxlint-disable-next-line react/purity
    const dragStartedMs = performance.now();
    let lastClientX = e.clientX;
    (e.target as HTMLElement).setPointerCapture?.(e.pointerId);

    /** Resolves the lane under the pointer during a move drag. */
    const trackAtPoint = (ev: PointerEvent): string | null => {
      const el = document.elementFromPoint(ev.clientX, ev.clientY);
      const row = el?.closest("[data-track-id]");
      return row ? (row as HTMLElement).dataset.trackId! : null;
    };

    /**
     * True while the pointer is over the new-lane zone below the last row.
     * Dragging a clip there used to do nothing at all: `trackAtPoint` only
     * finds real `[data-track-id]` rows, and the zone is not one, so the only
     * way to get a clip onto a new layer was to delete it and re-drag the
     * asset from the library.
     */
    const overNewLaneZone = (ev: PointerEvent): boolean =>
      !!document
        .elementFromPoint(ev.clientX, ev.clientY)
        ?.closest("[data-new-lane-zone]");

    /** Media lanes stack; a caption or CTA lane means one specific thing. */
    const canMakeNewLane = track.type === "video" || track.type === "audio";
    let headingForNewLane = false;

    const onMove = (ev: PointerEvent) => {
      if (!active) {
        // Both axes count: a cross-lane move is mostly vertical travel, and
        // it has to be able to arm the drag too.
        const travel = Math.hypot(ev.clientX - state.startX, ev.clientY - startY);
        if (travel < DRAG_THRESHOLD_PX) return;
        active = true;
        dragRef.current = state;
        setDrag(state);
      }
      const cur = dragRef.current;
      if (!cur) return;
      lastClientX = ev.clientX;
      bypass = ev.altKey;
      const deltaUs = Math.round((ev.clientX - cur.startX) / pxPerUs);
      let nextStart = cur.origStartUs;
      let nextDur = cur.origDurationUs;
      let snappedAtUs: number | null = null;

      if (mode === "move" && groupIds) {
        // The dragged clip leads: it snaps, and the offset it ends up with is
        // applied rigidly to the rest.
        let desiredStart = Math.max(0, cur.origStartUs + deltaUs);
        if (snappingOn()) {
          const result = resolveClipSnap(desiredStart, nextDur, points, thresholdUs);
          desiredStart = result.us;
          snappedAtUs = result.point?.us ?? null;
        }
        const resolved = resolveGroupMoveUs(
          useEditorStore.getState().project,
          groupIds,
          desiredStart - cur.origStartUs,
        );
        // The clamp can refuse the snap, so the indicator must not claim one.
        if (resolved !== desiredStart - cur.origStartUs) snappedAtUs = null;
        useEditorStore.getState().setGroupDragDelta(resolved);
        nextStart = cur.origStartUs + resolved;
      } else if (mode === "move") {
        nextStart = Math.max(0, cur.origStartUs + deltaUs);
        if (snappingOn()) {
          // Both edges compete; the closer one wins.
          const result = resolveClipSnap(nextStart, nextDur, points, thresholdUs);
          nextStart = result.us;
          snappedAtUs = result.point?.us ?? null;
        }
        // The new-lane zone wins over lane hover: it sits below every row, so
        // a pointer inside it is unambiguous.
        headingForNewLane = canMakeNewLane && !groupIds && overNewLaneZone(ev);
        if (headingForNewLane) {
          const st = useEditorStore.getState();
          if (st.dropTargetTrackId !== null) st.setDropTargetTrack(null);
          st.setTimelineDragPreview(null);
          st.setPhantomLane({
            trackType: track.type === "audio" ? "audio" : "video",
            startUs: nextStart,
            durationUs: nextDur,
            label: dragLabel,
          });
          cur.hoverTrackId = null;
          const updated: DragState = {
            ...cur,
            previewStartUs: nextStart,
            previewDurationUs: nextDur,
          };
          dragRef.current = updated;
          setDrag(updated);
          useEditorStore.getState().setActiveSnap(snappedAtUs);
          return;
        }
        useEditorStore.getState().setPhantomLane(null);

        // Cross-lane: highlight compatible rows while hovering them.
        const hoverId = trackAtPoint(ev);
        const hoverTrack = hoverId
          ? useEditorStore.getState().project.tracks.find((t) => t.id === hoverId)
          : undefined;
        const compatible =
          hoverTrack && hoverTrack.id !== track.id && !hoverTrack.locked
            ? canPlaceClipOnTrack(clip, track.type, hoverTrack.type)
            : false;
        const nextHover = compatible ? hoverTrack!.id : null;
        if (nextHover !== cur.hoverTrackId) {
          useEditorStore.getState().setDropTargetTrack(nextHover);
          cur.hoverTrackId = nextHover;
        }
        // Keep the drag preview truthful: clips stop at a neighbour's edge
        // instead of appearing to stack and then jumping only on drop.
        const destinationTrack = compatible ? hoverTrack! : track;
        nextStart = findClosestFreeStartUs(
          destinationTrack.clips,
          nextStart,
          nextDur,
          destinationTrack.id === track.id ? clip.id : undefined,
        );
        useEditorStore.getState().setTimelineDragPreview(
          nextHover
            ? {
                clipId: clip.id,
                sourceTrackId: track.id,
                targetTrackId: nextHover,
                startUs: nextStart,
                durationUs: nextDur,
                label: dragLabel,
              }
            : null,
        );
      } else if (mode === "trim-start") {
        const minDur = Math.min(cur.origDurationUs - 100_000, cur.origStartUs + cur.origDurationUs);
        let newStart = Math.max(0, Math.min(minDur, cur.origStartUs + deltaUs));
        if (snappingOn()) {
          const result = resolveSnap(newStart, points, thresholdUs);
          newStart = result.us;
          snappedAtUs = result.point?.us ?? null;
        }
        newStart = Math.max(0, Math.min(newStart, cur.origStartUs + cur.origDurationUs - 100_000));
        nextDur = cur.origStartUs + cur.origDurationUs - newStart;
        nextStart = newStart;
      } else if (mode === "trim-end") {
        let newEnd = cur.origStartUs + cur.origDurationUs + deltaUs;
        if (snappingOn()) {
          const result = resolveSnap(newEnd, points, thresholdUs);
          newEnd = result.us;
          snappedAtUs = result.point?.us ?? null;
        }
        nextDur = Math.max(100_000, newEnd - cur.origStartUs);
      }

      // The indicator marks the point that captured the drag, so it explains
      // the jump rather than just accompanying it.
      useEditorStore.getState().setActiveSnap(snappedAtUs);

      const updated: DragState = { ...cur, previewStartUs: nextStart, previewDurationUs: nextDur };
      dragRef.current = updated;
      setDrag(updated);
    };

    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      const cur = dragRef.current;
      dragRef.current = null;
      setDrag(null);
      const store = useEditorStore.getState();
      const groupDelta = store.groupDragDeltaUs ?? 0;
      store.setDropTargetTrack(null);
      store.setTimelineDragPreview(null);
      store.setActiveSnap(null);
      store.setGroupDragDelta(null);
      store.setPhantomLane(null);
      // Never armed: this was a click, not an aborted drag. It commits
      // nothing and is deliberately NOT reported as a drag gesture — every
      // selection would otherwise show up in the drag telemetry.
      if (!active || !cur) return;
      // Gesture summary — fired whether or not the drag changed anything so
      // failure analytics can see aborted gestures (attempted but uncommitted).
      dragEnded({
        mode: cur.mode,
        duration_ms: Math.round(performance.now() - dragStartedMs),
        distance_px: Math.round(lastClientX - cur.startX),
        cross_track: cur.hoverTrackId !== null,
        committed:
          cur.previewStartUs !== cur.origStartUs ||
          cur.previewDurationUs !== cur.origDurationUs ||
          cur.hoverTrackId !== null,
      });
      if (cur.mode === "move" && groupIds) {
        if (groupDelta !== 0) store.moveClips(groupIds, groupDelta);
      } else if (cur.mode === "move" && headingForNewLane) {
        // The lane is created HERE, on release -- never during the drag.
        store.moveClipToNewTrack(cur.clipId, cur.previewStartUs);
      } else if (cur.mode === "move") {
        if (cur.hoverTrackId) {
          // Cross-lane drop — retiming rides along in the same command.
          store.moveClipToTrack(
            cur.clipId,
            cur.hoverTrackId,
            cur.previewStartUs !== cur.origStartUs ? cur.previewStartUs : undefined,
          );
        } else if (cur.previewStartUs !== cur.origStartUs) {
          moveClip(cur.clipId, cur.previewStartUs);
        }
      } else if (cur.mode === "trim-start") {
        // Same guard the move branch above applies: a trim that ends where it
        // started must not reach execute(). It would push a no-op onto a
        // 50-entry stack, and the next ⌘Z would appear to do nothing.
        if (
          cur.previewStartUs !== cur.origStartUs ||
          cur.previewDurationUs !== cur.origDurationUs
        ) {
          trimClip(cur.clipId, {
            newStartUs: cur.previewStartUs,
            newDurationUs: cur.previewDurationUs,
          });
        }
      } else if (cur.mode === "trim-end") {
        if (cur.previewDurationUs !== cur.origDurationUs) {
          trimClip(cur.clipId, { newDurationUs: cur.previewDurationUs });
        }
      }
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  return (
    <div
      className={cx(
        "group/row relative border-b border-line-subtle transition-shadow duration-150",
        isDropTarget && "z-10 ring-1 ring-inset ring-primary",
        track.hidden && "opacity-40",
      )}
      // Clips are absolutely positioned, so they do not give this flex item
      // any intrinsic width. Without an explicit lane width the clips remain
      // visible outside a zero-width row, but empty timeline space belongs to
      // the wrapper instead of this row. That made it impossible to detect a
      // cross-layer hover or drop a library asset beside another clip.
      style={{ height, width: widthUs * pxPerUs, flexShrink: 0 }}
      data-track-type={track.type}
      data-track-id={track.id}
      onPointerDown={(e) => {
        // Empty lane space is the standard NLE seek gesture — and it DRAGS,
        // like the ruler does. It used to seek once and then go dead, which
        // made the largest region of the timeline the only surface where
        // click-and-drag did nothing.
        if (e.button !== 0) return;
        const rect = e.currentTarget.getBoundingClientRect();
        const seekTo = (clientX: number) =>
          playbackController.seekTo(Math.max(0, (clientX - rect.left) / pxPerUs));
        const startX = e.clientX;
        // Scrub semantics: pause for the drag, resume on release. Without
        // this a press during playback fought the rAF loop for the playhead.
        playbackController.beginScrub();
        seekTo(e.clientX);
        const onMove = (ev: PointerEvent) => seekTo(ev.clientX);
        const onUp = (ev: PointerEvent) => {
          window.removeEventListener("pointermove", onMove);
          window.removeEventListener("pointerup", onUp);
          playbackController.endScrub();
          // Deselect only on a click, not at the end of a scrub — losing the
          // selection because you dragged the playhead is its own surprise.
          if (Math.abs(ev.clientX - startX) < DRAG_THRESHOLD_PX) onSelectClip(null);
        };
        window.addEventListener("pointermove", onMove);
        window.addEventListener("pointerup", onUp);
      }}
      onDragOver={(e) => {
        // Accept asset drags from the Media panel (video/image lanes only —
        // audio assets are rejected in the store action with a toast).
        const kind = e.dataTransfer.types;
        const carriesMedia =
          kind.includes("text/x-asset-id") || kind.includes("Files");

        if (track.type === "video" && !track.locked && carriesMedia) {
          e.preventDefault();
          e.dataTransfer.dropEffect = "copy";
          // Landing ON a clip means "overlay this", and the store has always
          // rerouted it to a new lane. That decision is right and used to be
          // invisible until after release: the phantom lane says so first.
          const rect = e.currentTarget.getBoundingClientRect();
          const us = Math.max(0, (e.clientX - rect.left) / pxPerUs);
          const landsOnClip = track.clips.some(
            (c) => us > c.startUs && us < c.startUs + c.durationUs,
          );
          const store = useEditorStore.getState();
          // The asset was parked on dragstart, so the preview can be truthful
          // about length and name instead of guessing at both.
          const asset = store.draggingAssetId
            ? store.project.mediaAssets.find((a) => a.id === store.draggingAssetId)
            : undefined;
          const durationUs =
            asset?.metadata.durationUs || DEFAULT_PREVIEW_DURATION_US;
          const label = asset?.name ?? "New clip";

          if (landsOnClip) {
            store.setTimelineDragPreview(null);
            store.setPhantomLane({
              trackType: "video",
              startUs: us,
              durationUs,
              label,
            });
            return;
          }
          store.setPhantomLane(null);
          // The landing position, corrected the same way the drop will
          // correct it. This is the first drag any new user performs, and
          // until now it was the one with no landing preview at all.
          store.setTimelineDragPreview({
            clipId: "__incoming__",
            sourceTrackId: track.id,
            targetTrackId: track.id,
            startUs: findFreeStartUs(track.clips, us, durationUs),
            durationUs,
            label,
          });
        }
      }}
      onDragLeave={() => {
        const store = useEditorStore.getState();
        store.setPhantomLane(null);
        store.setTimelineDragPreview(null);
      }}
      onDrop={(e) => {
        const store = useEditorStore.getState();
        store.setPhantomLane(null);
        store.setTimelineDragPreview(null);
        store.setDraggingAsset(null);
        if (track.type !== "video" || track.locked) return;
        const rect = e.currentTarget.getBoundingClientRect();
        const us = Math.max(0, (e.clientX - rect.left) / pxPerUs);
        if (e.dataTransfer.files.length > 0) {
          e.preventDefault();
          void useEditorStore
            .getState()
            .importFilesToTimeline(e.dataTransfer.files, {
              trackId: track.id,
              startUs: us,
            });
          return;
        }
        const assetId = e.dataTransfer.getData("text/x-asset-id");
        if (!assetId) return;
        e.preventDefault();
        useEditorStore.getState().dropAssetToTrack(assetId, track.id, us);
      }}
    >
      {/* Lane bed — a faint stripe so empty tracks still read as targets. */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-x-0 inset-y-[3px] rounded-[3px]"
        style={{ background: "rgba(255,255,255,0.014)" }}
      />

      {/* Transitions — objects sitting BETWEEN adjacent clips. */}
      {junctions.map(({ outgoing, incoming, transition }) => (
        <ClipTransitionControl
          key={`junction-${outgoing.id}`}
          track={track}
          outgoing={outgoing}
          incoming={incoming}
          transition={transition}
          pxPerUs={pxPerUs}
        />
      ))}

      {/* Clips */}
      {track.clips.map((clip) => {
        const isDraggingThis =
          drag !== null && drag.clipId === clip.id;
        // Selected clips other than the one under the pointer follow the
        // group offset. Without this the drag looked like it moved one clip
        // and abandoned the rest — which is exactly what it used to do.
        const followsGroup =
          groupDragDeltaUs !== null &&
          !isDraggingThis &&
          selectedClipIds.includes(clip.id);
        // During a cross-track drag, leave the source clip where it is and
        // render its translucent stand-in in the destination row instead.
        const startUs = isDraggingThis && !drag!.hoverTrackId
          ? drag!.previewStartUs
          : followsGroup
            ? clip.startUs + groupDragDeltaUs
            : clip.startUs;
        const durUs = isDraggingThis ? drag!.previewDurationUs : clip.durationUs;

        const left = startUs * pxPerUs;
        const width = Math.max(6, durUs * pxPerUs);
        const selected = selectedClipIds.includes(clip.id);
        const thumbs = clip.assetId ? filmstrips[clip.assetId] : undefined;
        const assetName = clip.assetId
          ? mediaAssets.find((a) => a.id === clip.assetId)?.name
          : undefined;
        const label =
          clip.caption?.text ??
          clip.overlay?.text ??
          assetName ??
          "";

        // Gain is only meaningful on audio; show it rather than hide it.
        const gain = clip.gain ?? 1;
        const muted = track.type === "audio" && gain === 0;

        // Never let the two grips eat the whole clip: at the old fixed 10px a
        // short clip was two handles and no middle, so aiming for one selected
        // the clip instead.
        const handleWidth = Math.max(
          6,
          Math.min(TRIM_HANDLE_WIDTH_PX, Math.floor(width / 3)),
        );

        return (
          <div
            key={clip.id}
            data-clip-id={clip.id}
            className={cx(
              "group absolute top-[3px] bottom-[3px] overflow-hidden rounded-[5px]",
              "transition-shadow duration-150",
              selected ? "z-5" : "",
            )}
            style={{
              left,
              width,
              background: theme.fill,
              // Selection is drawn in the PRIMARY colour, not the track's own
              // hue. At 1.5px of track colour against track-coloured chrome
              // and a filmstrip, "selected" was competing with the one channel
              // already spent on saying what kind of lane this is.
              boxShadow: selected
                ? `inset 0 0 0 2px var(--cobalt), 0 0 0 1px var(--bg), 0 6px 18px -6px rgba(0,0,0,0.9)`
                : `inset 0 0 0 1px rgba(255,255,255,0.07)`,
              opacity: isDraggingThis || followsGroup ? 0.9 : 1,
              cursor: "grab",
            }}
            onPointerDown={(e) => {
              e.stopPropagation();
              if (e.shiftKey || e.metaKey || e.ctrlKey) {
                onToggleSelectClip(clip.id);
                return;
              }
              if (!selectedClipIds.includes(clip.id)) {
                onSelectClip(clip.id);
              }
              // Selecting a visual overlay seeks into the clip so the
              // on-canvas transform gizmo has something to grab.
              if (track.type === "video") {
                const ph = useEditorStore.getState().playheadUs;
                if (ph < clip.startUs || ph >= clip.startUs + clip.durationUs) {
                  playbackController.seekTo(clip.startUs);
                }
              }
              beginDrag(e, clip, "move");
            }}
          >
            {/* Track-colour cap along the top edge */}
            <span
              aria-hidden
              className="pointer-events-none absolute inset-x-0 top-0 h-[2px]"
              style={{ background: theme.color, opacity: selected ? 1 : 0.75 }}
            />

            {track.locked && (
              <span
                aria-hidden
                className="pointer-events-none absolute left-1 top-1 flex h-4 w-4 items-center justify-center rounded-full bg-black/70 text-ink-muted"
              >
                <IconLock size={10} />
              </span>
            )}

            {/* Video filmstrip */}
            {!collapsed && track.type === "video" && thumbs && thumbs.length > 0 ? (
              <div className="pointer-events-none absolute inset-0 top-[2px] flex opacity-85">
                {Array.from({ length: Math.ceil(width / 64) }).map((_, i) => (
                  <img
                    key={i}
                    src={thumbs[i % thumbs.length]}
                    alt=""
                    className="h-full shrink-0 object-cover"
                    style={{ width: 64 }}
                    draggable={false}
                  />
                ))}
              </div>
            ) : null}

            {/* Audio waveform */}
            {!collapsed && track.type === "audio" && clip.assetId && waveforms[clip.assetId] ? (
              <WaveformBlock
                peaks={waveforms[clip.assetId]}
                width={width}
                height={height - 6}
                color={`rgba(55, 211, 153, ${(0.22 + Math.min(gain, 2) * 0.29).toFixed(3)})`}
              />
            ) : null}

            {/* Label */}
            {label && !collapsed && (
              <div className="pointer-events-none absolute inset-x-1.5 bottom-[3px] truncate text-[10px] font-medium leading-tight text-white/95 [text-shadow:0_1px_2px_rgba(0,0,0,0.9)]">
                {label}
              </div>
            )}

            {muted && (
              <span
                className="pointer-events-none absolute right-1 top-1 flex h-4 w-4 items-center justify-center rounded-full bg-black/70 text-danger"
                title="Muted"
              >
                <IconVolumeMute size={10} />
              </span>
            )}

            {/* Trim handles. Below ~26px a clip has no room to host two grips
                AND a body to grab, so it becomes move-only — trimming
                something that small is a zoom operation, and ⌘-wheel now
                makes zooming cheap. */}
            {!collapsed && width >= MIN_TRIMMABLE_WIDTH_PX && (
              <>
                <TrimHandle
                  side="start"
                  widthPx={handleWidth}
                  onPointerDown={(e) => beginDrag(e, clip, "trim-start")}
                />
                <TrimHandle
                  side="end"
                  widthPx={handleWidth}
                  onPointerDown={(e) => beginDrag(e, clip, "trim-end")}
                />
              </>
            )}
          </div>
        );
      })}

      {ghostPreview && (
        <div
          aria-hidden
          className="pointer-events-none absolute top-[3px] bottom-[3px] z-20 overflow-hidden rounded-[5px] border border-dashed transition-[left,width] duration-75 ease-out"
          style={{
            left: ghostPreview.startUs * pxPerUs,
            width: Math.max(6, ghostPreview.durationUs * pxPerUs),
            background: theme.fill,
            borderColor: theme.color,
            boxShadow: `inset 0 0 0 1px color-mix(in srgb, ${theme.color} 38%, transparent), 0 4px 12px -6px ${theme.color}`,
            opacity: 0.48,
          }}
        >
          <span
            className="absolute inset-x-0 top-0 h-[2px]"
            style={{ background: theme.color }}
          />
          <span className="absolute inset-x-1.5 bottom-[3px] truncate text-[10px] font-medium leading-tight text-white/90 [text-shadow:0_1px_2px_rgba(0,0,0,0.9)]">
            {ghostPreview.label}
          </span>
        </div>
      )}
    </div>
  );
}

/** Edge grip revealed on hover — the bar is the affordance, not the cursor. */
function TrimHandle({
  side,
  widthPx,
  onPointerDown,
}: {
  side: "start" | "end";
  widthPx: number;
  onPointerDown: (e: React.PointerEvent) => void;
}) {
  return (
    <div
      onPointerDown={onPointerDown}
      style={{ width: widthPx }}
      className={cx(
        "absolute inset-y-0 flex items-center justify-center opacity-0",
        // 100ms rather than instant: passing the pointer across a dense
        // timeline used to strobe every clip it crossed.
        "transition-opacity duration-100",
        "bg-black/45 group-hover:opacity-100",
        side === "start" ? "left-0 cursor-w-resize" : "right-0 cursor-e-resize",
      )}
    >
      <span className="h-3.5 w-px rounded-full bg-white/70" />
    </div>
  );
}

function WaveformBlock({
  peaks,
  width,
  height,
  color,
}: {
  peaks: Float32Array;
  width: number;
  height: number;
  color: string;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.width = Math.max(1, Math.ceil(width));
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, canvas.width, height);
    ctx.fillStyle = color;
    const barW = 2;
    const gap = 1;
    for (let x = 0; x < width; x += barW + gap) {
      const bin = Math.min(peaks.length - 1, Math.floor((x / width) * peaks.length));
      const v = peaks[bin] || 0;
      const bh = Math.max(2, v * (height - 8));
      // Rounded caps keep the waveform from looking like a barcode; older
      // engines without roundRect fall back to plain bars.
      const y = (height - bh) / 2;
      if (typeof ctx.roundRect === "function") {
        ctx.beginPath();
        ctx.roundRect(x, y, barW, bh, 1);
        ctx.fill();
      } else {
        ctx.fillRect(x, y, barW, bh);
      }
    }
  }, [peaks, width, height, color]);

  return <canvas ref={canvasRef} className="pointer-events-none absolute inset-y-0 left-0" />;
}
