"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useEditorStore, playbackController } from "@/lib/stores/editorStore";
import type { TimelineClip as ClipModel } from "@/lib/editor/model/types";
import { projectDurationUs } from "@/lib/editor/timeline/TimelineEngine";
import { findClosestFreeStartUs } from "@/lib/editor/timeline/TimelineOperations";
import {
  collectSnapPoints,
  resolveClipSnap,
  snapThresholdUs,
} from "@/lib/editor/timeline/TimelineSnapping";
import {
  anchoredScrollLeft,
  timeAtViewportPx,
} from "@/lib/editor/timeline/TimelineViewport";
import { TRACK_THEME, groupOf } from "../timeline/trackTheme";
import { cx } from "@/components/ui";
import {
  IconFilm,
  IconLock,
  IconMagnet,
  IconPause,
  IconPlay,
  IconVolumeMute,
} from "@/components/icons";

/**
 * MobileScrubber — Pro mobile multi-track filmstrip timeline.
 *
 * Full touch interaction:
 * - Fluid horizontal scrolling across the entire project with native touch momentum
 * - Dedicated top ruler scrub bar with auto-edge scroll
 * - Playhead thumb dragging
 * - Tap-to-seek without blocking scroll gestures
 * - Video filmstrips & audio waveforms
 * - Touch trim handles on selected clips
 */

const MEDIA_H = 46;
const GRAPHIC_H = 28;
const AUDIO_H = 32;
const GAP = 4;
const TAIL_PAD = 100;

/**
 * Pinch-zoom bounds, in px per second.
 *
 * The floor used to be the ONLY scale available on a long project, and at
 * 48px/s one frame at 30fps is 1.6pt against a 16pt trim handle — a precise
 * cut was not merely awkward, it was unreachable. The ceiling puts a frame at
 * roughly 20pt, which is a comfortable touch target.
 */
const MIN_PX_PER_SEC = 24;
const MAX_PX_PER_SEC = 600;

/**
 * How long a finger must rest on a clip before it lifts.
 *
 * A press-and-hold is what lets one finger both scroll the timeline and move a
 * clip without the two gestures fighting — there is no hover state on touch to
 * separate intent with, which is why CapCut and Photos both use it. Below this
 * the gesture stays a scroll; above it the clip is in hand.
 */
const LIFT_DELAY_MS = 320;
/** Finger travel that cancels a pending lift — that much movement is a scroll. */
const LIFT_CANCEL_PX = 10;

interface MoveDragState {
  clipId: string;
  trackId: string;
  startX: number;
  origStartUs: number;
  durationUs: number;
  previewStartUs: number;
}

interface TrimDragState {
  clipId: string;
  side: "start" | "end";
  startX: number;
  origStartUs: number;
  origDurationUs: number;
}

export default function MobileScrubber() {
  const project = useEditorStore((s) => s.project);
  // No `playheadUs` subscription: it changes every playback frame and would
  // re-render every clip in the strip at 60fps. The needle and readout below
  // subscribe on their own; auto-follow uses a direct store subscription.
  const isPlaying = useEditorStore((s) => s.isPlaying);
  const selectedClipId = useEditorStore((s) => s.selectedClipId);
  const setSelectedClip = useEditorStore((s) => s.setSelectedClip);
  const trimClip = useEditorStore((s) => s.trimClip);
  const filmstrips = useEditorStore((s) => s.filmstrips);
  const waveforms = useEditorStore((s) => s.waveforms);
  const snapEnabled = useEditorStore((s) => s.snapEnabled);
  const toggleSnapping = useEditorStore((s) => s.toggleSnapping);
  const openMobileSheet = useEditorStore((s) => s.openMobileSheet);

  const scrollRef = useRef<HTMLDivElement>(null);
  const laneRef = useRef<HTMLDivElement>(null);
  const isScrubbingRuler = useRef(false);
  const pointerStartPos = useRef<{ x: number; y: number } | null>(null);
  const trimDragRef = useRef<TrimDragState | null>(null);
  /**
   * Trim preview: local geometry shown while a trim handle is dragged.
   * Mirrors the desktop TimelineTrackRow pattern — the drag updates only this
   * preview and ONE `trimClip` command is committed on pointer-up. Committing
   * per pointermove would flood the undo history (~60 commands/sec).
   */
  interface TrimPreview {
    clipId: string;
    startUs: number;
    durationUs: number;
  }
  const trimPreviewRef = useRef<TrimPreview | null>(null);
  const [trimPreview, setTrimPreviewState] = useState<TrimPreview | null>(null);
  const setTrimPreview = (p: TrimPreview | null) => {
    trimPreviewRef.current = p;
    setTrimPreviewState(p);
  };
  const [viewportW, setViewportW] = useState(0);

  const durationUs = projectDurationUs(project);
  const durationSec = durationUs / 1e6;

  // Viewport measurement
  useEffect(() => {
    const measure = () => setViewportW(window.innerWidth);
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, []);

  /**
   * Scale is STATE once the user has pinched, not a derived value.
   *
   * Deriving it from viewport width and project duration meant the timeline
   * silently rescaled as a side effect of editing (duration is in the
   * denominator) and again on every rotation, so clips the user had a spatial
   * memory of moved and resized without being touched. Fit-to-project is now
   * only the starting point.
   */
  const [pinchPxPerSec, setPinchPxPerSec] = useState<number | null>(null);

  const fitPxPerSec = useMemo(() => {
    if (!viewportW || durationSec <= 0) return 60;
    return Math.max(48, Math.min(140, (viewportW - 32) / Math.max(durationSec, 0.5)));
  }, [viewportW, durationSec]);

  const pxPerSec = pinchPxPerSec ?? fitPxPerSec;

  /**
   * Lane stacking: media lanes first (46px), graphics lanes (28px), audio lanes (32px).
   * Strict group sorting ensures no lane index collisions.
   */
  const { rowOfTrack, yOf, totalH } = useMemo(() => {
    const activeTracks = project.tracks.filter((t) => t.clips.length > 0);
    const tracksToRender =
      activeTracks.length > 0 ? activeTracks : project.tracks.slice(0, 1);

    const mediaTracks = tracksToRender.filter((t) => groupOf(t.type) === "media");
    const graphicTracks = tracksToRender.filter((t) => groupOf(t.type) === "graphics");
    const audioTracks = tracksToRender.filter((t) => groupOf(t.type) === "audio");
    const sorted = [...mediaTracks, ...graphicTracks, ...audioTracks];

    const rowOfTrack = new Map<string, { row: number; h: number }>();
    const yOf: number[] = [];
    let currentY = 18; // space for time ruler tick labels at the top

    sorted.forEach((track, index) => {
      const g = groupOf(track.type);
      const h = g === "media" ? MEDIA_H : g === "audio" ? AUDIO_H : GRAPHIC_H;
      rowOfTrack.set(track.id, { row: index, h });
      yOf[index] = currentY;
      currentY += h + GAP;
    });

    const totalH = Math.max(currentY + 6, MEDIA_H + 24);
    return { rowOfTrack, yOf, totalH };
  }, [project.tracks]);

  // Auto-follow playhead during playback
  useEffect(() => {
    return useEditorStore.subscribe((state, prev) => {
      if (!state.isPlaying) return;
      if (state.playheadUs === prev.playheadUs && state.isPlaying === prev.isPlaying) return;
      const el = scrollRef.current;
      if (!el || isScrubbingRuler.current || trimDragRef.current) return;
      const x = (state.playheadUs / 1e6) * pxPerSec;
      if (x < el.scrollLeft + 24 || x > el.scrollLeft + el.clientWidth * 0.62) {
        el.scrollLeft = Math.max(0, x - el.clientWidth * 0.45);
      }
    });
  }, [pxPerSec]);

  /* ------------------------------------------------- pinch zoom + anchor */

  /** Time held still across a scale change. Set for the duration of a pinch
   *  (the midpoint between the fingers), null everywhere else. */
  const pinchAnchorRef = useRef<number | null>(null);
  const prevPxPerSecRef = useRef(pxPerSec);

  /**
   * Any change of scale — a pinch, or a rotation that moves `fitPxPerSec` —
   * keeps a reference time where it was. Without this, turning the phone
   * landscape for more room rescaled the timeline and left `scrollLeft`
   * pointing at a different moment entirely.
   */
  useLayoutEffect(() => {
    const el = scrollRef.current;
    const fromPxPerSec = prevPxPerSecRef.current;
    prevPxPerSecRef.current = pxPerSec;
    if (!el || fromPxPerSec === pxPerSec) return;
    const fromPxPerUs = fromPxPerSec / 1e6;
    const anchorUs =
      pinchAnchorRef.current ??
      timeAtViewportPx(el.clientWidth / 2, {
        scrollLeft: el.scrollLeft,
        pxPerUs: fromPxPerUs,
      });
    el.scrollLeft = anchoredScrollLeft(anchorUs, {
      scrollLeft: el.scrollLeft,
      fromPxPerUs,
      toPxPerUs: pxPerSec / 1e6,
    });
  }, [pxPerSec]);

  /**
   * Two-finger pinch scales the lanes. Registered natively and non-passively:
   * the browser's own page zoom has to be preventDefault-ed, and React's
   * synthetic touch handlers are passive so they cannot.
   *
   * One finger is left entirely alone, so native momentum scrolling through
   * the project is untouched.
   */
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const spread = (t: TouchList) =>
      Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
    let startSpread = 0;
    let startPxPerSec = 0;

    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length !== 2) return;
      startSpread = spread(e.touches);
      startPxPerSec = pxPerSec;
      const rect = el.getBoundingClientRect();
      const midX =
        (e.touches[0].clientX + e.touches[1].clientX) / 2 - rect.left;
      pinchAnchorRef.current = timeAtViewportPx(midX, {
        scrollLeft: el.scrollLeft,
        pxPerUs: pxPerSec / 1e6,
      });
    };

    const onTouchMove = (e: TouchEvent) => {
      if (e.touches.length !== 2 || startSpread <= 0) return;
      e.preventDefault();
      const next = (startPxPerSec * spread(e.touches)) / startSpread;
      setPinchPxPerSec(
        Math.min(MAX_PX_PER_SEC, Math.max(MIN_PX_PER_SEC, next)),
      );
    };

    const onTouchEnd = (e: TouchEvent) => {
      if (e.touches.length >= 2) return;
      startSpread = 0;
      pinchAnchorRef.current = null;
    };

    el.addEventListener("touchstart", onTouchStart, { passive: true });
    el.addEventListener("touchmove", onTouchMove, { passive: false });
    el.addEventListener("touchend", onTouchEnd);
    el.addEventListener("touchcancel", onTouchEnd);
    return () => {
      el.removeEventListener("touchstart", onTouchStart);
      el.removeEventListener("touchmove", onTouchMove);
      el.removeEventListener("touchend", onTouchEnd);
      el.removeEventListener("touchcancel", onTouchEnd);
    };
  }, [pxPerSec]);

  // Ruler Scrubbing & Auto-pan
  const scrubToClientX = (clientX: number) => {
    const lane = laneRef.current;
    const scroll = scrollRef.current;
    if (!lane || !scroll || durationUs <= 0) return;
    const rect = lane.getBoundingClientRect();
    const us = ((clientX - rect.left) / pxPerSec) * 1e6;
    playbackController.seekTo(Math.max(0, Math.min(durationUs, us)));

    // Auto-scroll when scrubbing near edges
    const scrollRect = scroll.getBoundingClientRect();
    const edgeDist = 40;
    if (clientX > scrollRect.right - edgeDist) {
      scroll.scrollLeft += 10;
    } else if (clientX < scrollRect.left + edgeDist) {
      scroll.scrollLeft = Math.max(0, scroll.scrollLeft - 10);
    }
  };

  const onRulerPointerDown = (e: React.PointerEvent) => {
    if (durationUs <= 0) return;
    e.stopPropagation();
    (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
    isScrubbingRuler.current = true;
    scrubToClientX(e.clientX);
  };

  const onRulerPointerMove = (e: React.PointerEvent) => {
    if (isScrubbingRuler.current) {
      scrubToClientX(e.clientX);
    }
  };

  const onRulerPointerUp = () => {
    isScrubbingRuler.current = false;
  };

  const clipPointerStart = useRef<{ id: string; x: number; y: number } | null>(null);

  /* ------------------------------------------------- long-press to move */

  const moveDragRef = useRef<MoveDragState | null>(null);
  const [moveDrag, setMoveDragState] = useState<MoveDragState | null>(null);
  const setMoveDrag = (v: MoveDragState | null) => {
    moveDragRef.current = v;
    setMoveDragState(v);
  };
  const liftTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancelLift = () => {
    if (liftTimerRef.current) clearTimeout(liftTimerRef.current);
    liftTimerRef.current = null;
  };

  /**
   * Arms the lift. Mobile could select, trim, split and delete a clip but not
   * REPOSITION one — the most basic edit there is — so putting shot B before
   * shot A meant deleting and re-adding it, losing every trim.
   */
  const armLift = (e: React.PointerEvent, clip: ClipModel, trackId: string) => {
    cancelLift();
    const startX = e.clientX;
    liftTimerRef.current = setTimeout(() => {
      liftTimerRef.current = null;
      // A haptic tick is the only unambiguous "it is in your hand now" signal
      // available on touch; the visual lift alone is under the finger.
      navigator.vibrate?.(12);
      setSelectedClip(clip.id);
      setMoveDrag({
        clipId: clip.id,
        trackId,
        startX,
        origStartUs: clip.startUs,
        durationUs: clip.durationUs,
        previewStartUs: clip.startUs,
      });
    }, LIFT_DELAY_MS);
  };

  useEffect(() => {
    if (!moveDrag) return;
    const onMove = (ev: PointerEvent) => {
      const cur = moveDragRef.current;
      if (!cur) return;
      const deltaUs = ((ev.clientX - cur.startX) / pxPerSec) * 1e6;
      const store = useEditorStore.getState();
      const track = store.project.tracks.find((t) => t.id === cur.trackId);
      if (!track) return;
      let next = Math.max(0, cur.origStartUs + deltaUs);
      if (store.snapEnabled) {
        const points = collectSnapPoints(store.project, {
          playheadUs: store.playheadUs,
          excludeClipIds: [cur.clipId],
        });
        next = resolveClipSnap(next, cur.durationUs, points, snapThresholdUs(pxPerSec / 1e6)).us;
      }
      // Same truthful preview the desktop row uses: the clip stops at a
      // neighbour's edge instead of appearing to stack and jumping on release.
      next = findClosestFreeStartUs(track.clips, next, cur.durationUs, cur.clipId);
      setMoveDrag({ ...cur, previewStartUs: next });
    };
    const onUp = () => {
      const cur = moveDragRef.current;
      setMoveDrag(null);
      if (!cur) return;
      // ONE command per gesture, like every other drag in the app.
      if (cur.previewStartUs !== cur.origStartUs) {
        useEditorStore.getState().moveClip(cur.clipId, cur.previewStartUs);
      }
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
    };
  }, [moveDrag, pxPerSec]);

  // Lane Tap vs Scroll detection
  const handleLanePointerDown = (e: React.PointerEvent) => {
    pointerStartPos.current = { x: e.clientX, y: e.clientY };
  };

  const handleLanePointerUp = (e: React.PointerEvent) => {
    const start = pointerStartPos.current;
    pointerStartPos.current = null;
    if (!start) return;

    // Movement < 6px is a tap (seek), >= 6px is a scroll gesture
    const dist = Math.hypot(e.clientX - start.x, e.clientY - start.y);
    if (dist < 6) {
      if (durationUs <= 0) {
        // Tapping empty timeline opens the media sheet!
        openMobileSheet("media");
        return;
      }
      if (laneRef.current) {
        const rect = laneRef.current.getBoundingClientRect();
        const us = ((e.clientX - rect.left) / pxPerSec) * 1e6;
        playbackController.seekTo(Math.max(0, Math.min(durationUs, us)));

        // If user tapped empty timeline space (NOT on a clip), deselect
        const targetEl = e.target as HTMLElement | null;
        const isClip = targetEl?.closest("[data-clip-id]");
        if (!isClip) {
          setSelectedClip(null);
        }
      }
    }
  };

  const handleClipPointerDown = (
    e: React.PointerEvent,
    clip: ClipModel,
    trackId: string,
    locked: boolean,
  ) => {
    clipPointerStart.current = { id: clip.id, x: e.clientX, y: e.clientY };
    if (!locked) armLift(e, clip, trackId);
  };

  const handleClipPointerMove = (e: React.PointerEvent) => {
    const start = clipPointerStart.current;
    if (!start || moveDragRef.current) return;
    // Enough travel before the delay elapses means the finger is scrolling,
    // not settling — let the scroll have it.
    if (Math.hypot(e.clientX - start.x, e.clientY - start.y) > LIFT_CANCEL_PX) {
      cancelLift();
    }
  };

  const handleClipPointerUp = (e: React.PointerEvent, clipId: string) => {
    cancelLift();
    const start = clipPointerStart.current;
    clipPointerStart.current = null;
    if (!start || start.id !== clipId) return;
    // A lift already handled this gesture; releasing must not re-fire as a tap.
    if (moveDragRef.current) return;

    const dist = Math.hypot(e.clientX - start.x, e.clientY - start.y);
    if (dist < 6) {
      e.stopPropagation();
      setSelectedClip(clipId);
    }
  };

  // Touch Trimming Handlers
  const beginTrim = (
    e: React.PointerEvent,
    clipId: string,
    side: "start" | "end",
    clipStartUs: number,
    clipDurationUs: number,
  ) => {
    e.stopPropagation();
    e.preventDefault();
    (e.target as HTMLElement).setPointerCapture(e.pointerId);

    const drag: TrimDragState = {
      clipId,
      side,
      startX: e.clientX,
      origStartUs: clipStartUs,
      origDurationUs: clipDurationUs,
    };
    trimDragRef.current = drag;
    setTrimPreview(null);

    const onMove = (ev: PointerEvent) => {
      const cur = trimDragRef.current;
      if (!cur) return;
      const deltaUs = ((ev.clientX - cur.startX) / pxPerSec) * 1e6;

      if (cur.side === "start") {
        const minDurUs = 100_000;
        const maxStartUs = cur.origStartUs + cur.origDurationUs - minDurUs;
        const newStartUs = Math.max(0, Math.min(maxStartUs, cur.origStartUs + deltaUs));
        const newDurUs = cur.origStartUs + cur.origDurationUs - newStartUs;
        setTrimPreview({ clipId: cur.clipId, startUs: newStartUs, durationUs: newDurUs });
        playbackController.seekTo(newStartUs);
      } else {
        const minDurUs = 100_000;
        const newDurUs = Math.max(minDurUs, cur.origDurationUs + deltaUs);
        setTrimPreview({ clipId: cur.clipId, startUs: cur.origStartUs, durationUs: newDurUs });
        playbackController.seekTo(cur.origStartUs + newDurUs);
      }
    };

    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      const cur = trimDragRef.current;
      const preview = trimPreviewRef.current;
      trimDragRef.current = null;
      setTrimPreview(null);
      // Commit the whole drag as ONE undoable command (preview-then-commit,
      // same as the desktop timeline's row drag). A no-op drag (never moved)
      // commits nothing, so it can't pollute history either.
      if (!cur || !preview || preview.clipId !== cur.clipId) return;
      if (cur.side === "start") {
        trimClip(cur.clipId, {
          newStartUs: preview.startUs,
          newDurationUs: preview.durationUs,
        });
      } else {
        trimClip(cur.clipId, { newDurationUs: preview.durationUs });
      }
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  const contentWidth = Math.max(durationSec * pxPerSec + TAIL_PAD, (viewportW || 320) + 60);
  const seconds = Math.floor(durationSec);
  const showLabels = pxPerSec >= 36;
  const scrubberHeight = Math.min(185, Math.max(80, totalH));

  return (
    // `isolate`: the playhead and handles use z-40 to sit above clips. Without
    // a stacking context of its own that z-40 competed with the mobile sheet's
    // z-40 at the root, and won by DOM order — the playhead drew over sheets.
    <div className="relative isolate flex select-none flex-col">
      {/* Top Scrubber Toolbar: Snapping toggle · Play · Timecode.
          Play lives here, not in a dock: this row is always present on
          mobile, with or without a selection, so playback is never lost.
          The preview's transport pill is hidden below `sm`. */}
      <div className="relative flex h-11 shrink-0 items-center justify-between px-1 pb-1 text-2xs">
        <button
          type="button"
          onClick={() => playbackController.toggle()}
          disabled={durationUs <= 0}
          aria-label={isPlaying ? "Pause" : "Play"}
          className={cx(
            "absolute left-1/2 top-0 flex h-10 w-10 -translate-x-1/2 cursor-pointer items-center justify-center rounded-xl",
            "bg-primary text-primary-foreground shadow-e1 transition-colors duration-(--dur-1)",
            "hover:bg-primary-hover active:bg-primary-press",
            "disabled:pointer-events-none disabled:opacity-40",
            !isPlaying && "pl-0.5",
          )}
        >
          {isPlaying ? <IconPause size={18} /> : <IconPlay size={18} />}
        </button>
        <div className="flex items-center gap-1.5">
          <button
            onClick={toggleSnapping}
            className={cx(
              "flex h-5 items-center gap-1 rounded px-1.5 text-[10px] font-medium transition-colors",
              snapEnabled
                ? "bg-primary/20 text-primary border border-primary/40"
                : "bg-surface-2 text-ink-faint hover:text-ink-muted border border-line-subtle",
            )}
            aria-label="Toggle timeline snapping"
          >
            <IconMagnet size={11} />
            <span>Snap {snapEnabled ? "On" : "Off"}</span>
          </button>

          {/* Only exists once a pinch has left fit-to-project. Getting back to
              an overview of the whole edit is otherwise a long pinch out. */}
          {pinchPxPerSec !== null && (
            <button
              onClick={() => setPinchPxPerSec(null)}
              className="flex h-5 items-center rounded border border-line-subtle bg-surface-2 px-1.5 text-[10px] font-medium text-ink-faint transition-colors hover:text-ink-muted"
              aria-label="Fit timeline to project"
            >
              Fit
            </button>
          )}
        </div>

        <div className="flex items-center gap-2">
          <span className="font-mono text-[10px] tabular-nums text-ink-muted">
            <PlayheadReadout />
            <span className="text-ink-faint"> / {(durationUs / 1e6).toFixed(1)}s</span>
          </span>
        </div>
      </div>

      {/* Main Track Filmstrip — Natural touch scrolling container */}
      <div
        ref={scrollRef}
        className="no-scrollbar overflow-x-auto overflow-y-auto rounded-lg bg-surface-2/60 border border-line-subtle p-0.5"
        style={{
          height: scrubberHeight,
          maxHeight: 185,
          WebkitOverflowScrolling: "touch",
          overscrollBehaviorX: "contain",
        }}
      >
        <div
          ref={laneRef}
          style={{ width: contentWidth, height: totalH }}
          className="relative select-none"
          onPointerDown={handleLanePointerDown}
          onPointerUp={handleLanePointerUp}
        >
          {/* Top Ruler / Scrub Surface (Tap or drag here to scrub directly) */}
          <div
            className="absolute inset-x-0 top-0 h-4 z-20 cursor-ew-resize select-none"
            style={{ touchAction: "none" }}
            onPointerDown={onRulerPointerDown}
            onPointerMove={onRulerPointerMove}
            onPointerUp={onRulerPointerUp}
            onPointerCancel={onRulerPointerUp}
          >
            {Array.from({ length: seconds + 1 }, (_, i) => (
              <span key={i} aria-hidden className="absolute top-0 bottom-0 pointer-events-none">
                <span
                  className="absolute top-0 w-px bg-line-subtle/80"
                  style={{ left: i * pxPerSec, height: totalH }}
                />
                {showLabels && (i % 2 === 0 || pxPerSec > 60) && (
                  <span
                    className="absolute top-0 -translate-x-1/2 font-mono text-[8px] tabular-nums text-ink-faint"
                    style={{ left: i * pxPerSec + 1 }}
                  >
                    {i}s
                  </span>
                )}
              </span>
            ))}
          </div>

          {/* Clips */}
          {project.tracks.flatMap((t) =>
            t.clips.map((c) => {
              const info = rowOfTrack.get(t.id);
              if (!info) return null;
              const theme = TRACK_THEME[t.type];
              const selected = c.id === selectedClipId;
              const thumbs = c.assetId ? filmstrips[c.assetId] : undefined;
              const asset = project.mediaAssets.find((a) => a.id === c.assetId);
              const label =
                c.caption?.text ?? c.overlay?.text ?? asset?.name ?? theme.label;
              // While a trim handle is dragged, show the preview geometry —
              // the store still holds the pre-drag values until pointer-up.
              const preview = c.id === trimPreview?.clipId ? trimPreview : null;
              const lifted = moveDrag?.clipId === c.id ? moveDrag : null;
              const shownStartUs = lifted?.previewStartUs ?? preview?.startUs ?? c.startUs;
              const shownDurationUs = preview?.durationUs ?? c.durationUs;
              const clipLeft = (shownStartUs / 1e6) * pxPerSec;
              const clipWidth = Math.max(12, (shownDurationUs / 1e6) * pxPerSec - 2);
              const topY = yOf[info.row] ?? 18;

              return (
                <div
                  key={c.id}
                  data-clip-id={c.id}
                  role="button"
                  tabIndex={0}
                  onPointerDown={(e) => handleClipPointerDown(e, c, t.id, !!t.locked)}
                  onPointerMove={handleClipPointerMove}
                  onPointerUp={(e) => handleClipPointerUp(e, c.id)}
                  onPointerCancel={cancelLift}
                  onClick={(e) => {
                    e.stopPropagation();
                    setSelectedClip(c.id);
                  }}
                  className={cx(
                    "absolute cursor-pointer overflow-hidden rounded-[5px] text-left",
                    "transition-shadow duration-(--dur-1)",
                    selected
                      ? "z-30 ring-2 ring-primary shadow-lg"
                      : "ring-1 ring-white/10 active:ring-white/25",
                    // In hand: raised and translucent, so the lane beneath
                    // stays readable while you place it.
                    lifted && "z-40 scale-[1.03] opacity-80 shadow-2xl",
                  )}
                  style={{
                    left: clipLeft,
                    width: clipWidth,
                    top: topY,
                    height: info.h,
                    background: theme.fill,
                    touchAction: lifted ? "none" : undefined,
                  }}
                >
                  {/* Top accent border */}
                  <span
                    aria-hidden
                    className="pointer-events-none absolute inset-x-0 top-0 h-[2px]"
                    style={{ background: theme.color }}
                  />

                  {/* Video Thumbnails Strip */}
                  {t.type === "video" && thumbs && thumbs.length > 0 && (
                    <div className="pointer-events-none absolute inset-0 top-[2px] flex opacity-75">
                      {Array.from({ length: Math.ceil(clipWidth / 48) }).map((_, i) => (
                        <img
                          key={i}
                          src={thumbs[i % thumbs.length]}
                          alt=""
                          className="h-full shrink-0 object-cover"
                          style={{ width: 48 }}
                          draggable={false}
                        />
                      ))}
                    </div>
                  )}

                  {/* Audio Waveform */}
                  {t.type === "audio" && c.assetId && waveforms[c.assetId] && (
                    <MiniWaveform
                      peaks={waveforms[c.assetId]}
                      width={clipWidth}
                      height={info.h - 4}
                      color="rgba(55, 211, 153, 0.45)"
                    />
                  )}

                  {/* Clip Label */}
                  <span className="pointer-events-none absolute inset-x-1.5 bottom-1 truncate font-mono text-[9px] font-medium text-white [text-shadow:0_1px_3px_rgba(0,0,0,0.9)]">
                    {label}
                  </span>

                  {/* Lock Indicator */}
                  {t.locked && (
                    <span className="pointer-events-none absolute left-1 top-1 flex h-3.5 w-3.5 items-center justify-center rounded-full bg-black/60 text-ink-muted">
                      <IconLock size={9} />
                    </span>
                  )}

                  {/* Audio Muted Indicator */}
                  {t.type === "audio" && c.gain === 0 && (
                    <span className="pointer-events-none absolute right-1 top-1 flex h-3.5 w-3.5 items-center justify-center rounded-full bg-black/60 text-danger">
                      <IconVolumeMute size={9} />
                    </span>
                  )}

                  {/* CapCut-style Touch Trim Handles (when clip is selected) */}
                  {selected && !t.locked && (
                    <>
                      {/* Left Trim Handle */}
                      <div
                        onPointerDown={(e) =>
                          beginTrim(e, c.id, "start", c.startUs, c.durationUs)
                        }
                        className="absolute inset-y-0 left-0 z-40 flex w-4 cursor-ew-resize items-center justify-center bg-primary rounded-l-[4px] shadow-sm"
                        style={{ touchAction: "none" }}
                      >
                        <span className="h-3 w-0.5 rounded-full bg-white" />
                      </div>

                      {/* Right Trim Handle */}
                      <div
                        onPointerDown={(e) =>
                          beginTrim(e, c.id, "end", c.startUs, c.durationUs)
                        }
                        className="absolute inset-y-0 right-0 z-40 flex w-4 cursor-ew-resize items-center justify-center bg-primary rounded-r-[4px] shadow-sm"
                        style={{ touchAction: "none" }}
                      >
                        <span className="h-3 w-0.5 rounded-full bg-white" />
                      </div>
                    </>
                  )}
                </div>
              );
            }),
          )}

          {/* Empty hint — tapping opens media library sheet */}
          {durationUs <= 0 && (
            <div
              onClick={() => openMobileSheet("media")}
              className="absolute inset-0 flex cursor-pointer items-center justify-center p-2"
            >
              <div className="flex items-center gap-2 rounded-lg border border-dashed border-line-strong/60 bg-surface-2/90 px-3.5 py-2 text-2xs font-medium text-ink-muted shadow-xs transition-colors hover:bg-surface-3 active:bg-surface-4">
                <IconFilm size={15} className="text-primary" />
                <span>Tap to add media</span>
              </div>
            </div>
          )}

          {/* Playhead */}
          <PlayheadNeedle pxPerSec={pxPerSec}>
            {/* Center needle line (transparent to pointer events) */}
            <span
              aria-hidden
              className="pointer-events-none absolute top-0 bottom-0 w-0.5 rounded-full bg-primary shadow-[0_0_8px_var(--cobalt)]"
            />
            {/* Top grab thumb knob (interactive) */}
            <span
              aria-hidden
              className="pointer-events-auto absolute -top-1 h-4 w-4 cursor-ew-resize rounded-full bg-primary border-2 border-white shadow-md"
              style={{ touchAction: "none" }}
              onPointerDown={onRulerPointerDown}
              onPointerMove={onRulerPointerMove}
              onPointerUp={onRulerPointerUp}
              onPointerCancel={onRulerPointerUp}
            />
          </PlayheadNeedle>
        </div>
      </div>
    </div>
  );
}

/**
 * The parts of the scrubber that move every playback frame.
 * Driven imperatively via a direct store subscription + GPU translate3d so
 * playback triggers zero React re-renders or layout reflows on mobile.
 */
function PlayheadNeedle({ pxPerSec, children }: { pxPerSec: number; children: React.ReactNode }) {
  const needleRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const sync = (playheadUs: number) => {
      if (!needleRef.current) return;
      const x = (playheadUs / 1e6) * pxPerSec;
      needleRef.current.style.transform = `translate3d(${x}px, 0, 0) translateX(-50%)`;
    };
    sync(useEditorStore.getState().playheadUs);
    return useEditorStore.subscribe((state, prev) => {
      if (state.playheadUs === prev.playheadUs) return;
      sync(state.playheadUs);
    });
  }, [pxPerSec]);

  const initialX = (useEditorStore.getState().playheadUs / 1e6) * pxPerSec;
  return (
    <div
      ref={needleRef}
      className="pointer-events-none absolute top-0 bottom-0 left-0 z-40 w-5 flex justify-center will-change-transform"
      style={{ transform: `translate3d(${initialX}px, 0, 0) translateX(-50%)` }}
    >
      {children}
    </div>
  );
}

function PlayheadReadout() {
  const seconds = useEditorStore((s) => (s.playheadUs / 1e6).toFixed(2));
  return <span className="text-ink font-semibold">{seconds}s</span>;
}

/** Mini canvas waveform for mobile audio clips */
function MiniWaveform({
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
      const bh = Math.max(2, v * (height - 4));
      const y = (height - bh) / 2;
      ctx.fillRect(x, y, barW, bh);
    }
  }, [peaks, width, height, color]);

  return <canvas ref={canvasRef} className="pointer-events-none absolute inset-y-0 left-0" />;
}
