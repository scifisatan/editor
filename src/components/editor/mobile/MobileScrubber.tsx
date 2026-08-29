"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useEditorStore, playbackController } from "@/lib/stores/editorStore";
import { projectDurationUs } from "@/lib/editor/timeline/TimelineEngine";
import { TRACK_THEME, groupOf } from "../timeline/trackTheme";
import { cx } from "@/components/ui";
import { IconFilm } from "@/components/icons";

/**
 * Pocket scrub strip — the mobile replacement for the full timeline.
 *
 * A single horizontal filmstrip of every clip in the project, coloured by
 * track identity and stacked in the same media → graphics → audio order the
 * desktop timeline uses. Dragging anywhere scrubs the playhead; tapping a
 * block selects the clip; during playback the strip follows the playhead.
 *
 * Deliberately NOT the desktop timeline: no lane management, no drag-to-move,
 * no zoom. On a phone the strip's job is navigation and selection — structural
 * edits happen through the clip sheet and the dock.
 */

/** Lane heights per display group, stacked top → bottom. */
const MEDIA_H = 26;
const GRAPHIC_H = 16;
const AUDIO_H = 16;
const GAP = 3;
/** Trailing space so the final clip can be centred under the playhead. */
const TAIL_PAD = 24;

export default function MobileScrubber() {
  const project = useEditorStore((s) => s.project);
  const playheadUs = useEditorStore((s) => s.playheadUs);
  const isPlaying = useEditorStore((s) => s.isPlaying);
  const selectedClipId = useEditorStore((s) => s.selectedClipId);
  const setSelectedClip = useEditorStore((s) => s.setSelectedClip);

  const scrollRef   = useRef<HTMLDivElement>(null);
  const laneRef = useRef<HTMLDivElement>(null);
  const scrubbing = useRef(false);
  const [viewportW, setViewportW] = useState(0);

  const durationUs = projectDurationUs(project);
  const durationSec = durationUs / 1e6;

  // Adaptive density: short projects fill the viewport width; long ones keep
  // scrolling at a legible floor. (Component only mounts on mobile, post-
  // hydration, so measuring the window here is safe.)
  useEffect(() => {
    const measure = () => setViewportW(window.innerWidth);
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, []);

  const pxPerSec = useMemo(() => {
    if (!viewportW || durationSec <= 0) return 56;
    return Math.max(44, Math.min(150, (viewportW - 24) / Math.max(durationSec, 0.5)));
  }, [viewportW, durationSec]);

  /**
   * Lane stacking: row slots are assigned per display group (media lanes
   * first, then graphics, then audio), preserving project.tracks order within
   * a group — the same z-order the compositor uses.
   */
  const { rowOfTrack, yOf, totalH } = useMemo(() => {
    const rowOfTrack = new Map<string, { row: number; h: number }>();
    let media = 0;
    let graphics = 0;
    let audio = 0;
    for (const t of project.tracks) {
      const g = groupOf(t.type);
      if (g === "media") rowOfTrack.set(t.id, { row: media++, h: MEDIA_H });
      else if (g === "graphics") rowOfTrack.set(t.id, { row: media + graphics++, h: GRAPHIC_H });
      else rowOfTrack.set(t.id, { row: media + graphics + audio++, h: AUDIO_H });
    }

    // y offset per row slot, walked in group order.
    const ordered = [...rowOfTrack.values()].sort((a, b) => a.row - b.row);
    const yOf: number[] = [];
    let y = 4;
    for (const info of ordered) {
      yOf[info.row] = y;
      y += info.h + GAP;
    }
    const totalH = Math.max(y - GAP + 4, MEDIA_H + 8);
    return { rowOfTrack, yOf, totalH };
  }, [project.tracks]);

  /* ---- follow + scrub (continued below) ---- */
  useEffect(() => {
    const el = scrollRef.current;
    if (!el || scrubbing.current) return;
    const x = (playheadUs / 1e6) * pxPerSec;
    if (isPlaying) {
      if (x < el.scrollLeft + 24 || x > el.scrollLeft + el.clientWidth * 0.62) {
        el.scrollLeft = Math.max(0, x - el.clientWidth * 0.45);
      }
    } else if (x < el.scrollLeft + 8) {
      el.scrollLeft = Math.max(0, x - 32);
    } else if (x > el.scrollLeft + el.clientWidth - 8) {
      el.scrollLeft = x - el.clientWidth + 32;
    }
  }, [playheadUs, isPlaying, pxPerSec]);

  const scrubTo = (clientX: number) => {
    const el = laneRef.current;
    if (!el || durationUs <= 0) return;
    const rect = el.getBoundingClientRect();
    const us = ((clientX - rect.left) / pxPerSec) * 1e6;
    playbackController.seekTo(Math.max(0, Math.min(durationUs, us)));
  };

  const contentWidth = Math.max(durationSec * pxPerSec + TAIL_PAD, 120);
  const playheadX = (playheadUs / 1e6) * pxPerSec;

  // One tick per second; labels every 5s — below ~40px/s they crowd out.
  const seconds = Math.floor(durationSec);
  const showLabels = pxPerSec >= 40;

  return (
    <div className="relative">
      <div
        ref={scrollRef}
        className="no-scrollbar overflow-x-auto overflow-y-hidden"
        style={{ height: totalH }}
      >
        <div
          ref={laneRef}
          // Horizontal gestures scrub (handled here); vertical gestures stay
          // native so the page can still scroll if the strip is near an edge.
          style={{ width: contentWidth, touchAction: "pan-y" }}
          className="relative h-full"
          onPointerDown={(e) => {
            if (durationUs <= 0) return;
            e.currentTarget.setPointerCapture(e.pointerId);
            scrubbing.current = true;
            scrubTo(e.clientX);
          }}
          onPointerMove={(e) => {
            if (scrubbing.current) scrubTo(e.clientX);
          }}
          onPointerUp={() => (scrubbing.current = false)}
          onPointerCancel={() => (scrubbing.current = false)}
        >
          {/* Second ticks + labels */}
          {Array.from({ length: seconds + 1 }, (_, i) => (
            <span key={i} aria-hidden className="absolute top-0 bottom-0">
              <span
                className="absolute top-0 w-px bg-line-subtle"
                style={{ left: i * pxPerSec, height: "100%" }}
              />
              {showLabels && i % 5 === 0 && (
                <span
                  className="absolute top-0.5 -translate-x-1/2 font-mono text-[8px] tabular-nums text-ink-faint"
                  style={{ left: i * pxPerSec + 1 }}
                >
                  {i}s
                </span>
              )}
            </span>
          ))}

          {/* Clip blocks, colored by track identity */}
          {project.tracks.flatMap((t) =>
            t.clips.map((c) => {
              const info = rowOfTrack.get(t.id);
              if (!info) return null;
              const theme = TRACK_THEME[t.type];
              const selected = c.id === selectedClipId;
              return (
                <button
                  key={c.id}
                  aria-label={`Select ${theme.label} clip`}
                  aria-pressed={selected}
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    setSelectedClip(c.id);
                  }}
                  className={cx(
                    "absolute cursor-pointer overflow-hidden rounded-[4px] text-left",
                    "ring-1 ring-inset transition-shadow duration-(--dur-1)",
                    selected
                      ? "z-10 ring-2 ring-primary"
                      : "ring-white/10 active:ring-white/25",
                  )}
                  style={{
                    left: (c.startUs / 1e6) * pxPerSec,
                    width: Math.max(6, (c.durationUs / 1e6) * pxPerSec - 2),
                    top: yOf[info.row] ?? 4,
                    height: info.h,
                    background: theme.fill,
                    borderLeft: `2px solid ${theme.color}`,
                  }}
                />
              );
            }),
          )}

          {/* Empty hint */}
          {durationUs <= 0 && (
            <span className="absolute inset-0 flex items-center gap-2 pl-1 text-2xs text-ink-faint">
              <IconFilm size={13} />
              Add media to start cutting
            </span>
          )}

          {/* Playhead */}
          <span
            aria-hidden
            className="pointer-events-none absolute top-0 bottom-0 z-20 w-0.5 -translate-x-1/2 rounded-full bg-primary shadow-[0_0_6px_var(--cobalt-glow)]"
            style={{ left: playheadX }}
          >
            {/* Thumb — widens the grab target visually without eating taps. */}
            <span className="absolute -top-0.5 left-1/2 h-2 w-2 -translate-x-1/2 rounded-full bg-primary" />
          </span>
        </div>
      </div>
    </div>
  );
}
