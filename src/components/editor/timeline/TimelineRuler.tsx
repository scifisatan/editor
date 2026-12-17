"use client";

import { useEffect, useRef } from "react";
import { playbackController } from "@/lib/stores/editorStore";
import { beginPerformanceInteraction } from "@/lib/performance/devTrace";
import { RULER_HEIGHT } from "./trackTheme";

/**
 * Adaptive time ruler. Clicking or dragging seeks the playhead.
 *
 * Drawn on canvas rather than in DOM because at 300 px/s a thirty-second
 * project would otherwise mean thousands of tick elements.
 */

/* Canvas `ctx.font` is parsed by the CSS font shorthand grammar but resolved
   against no element, so `var(--font-geist-mono)` is not a valid family there:
   the whole assignment is rejected and the context silently keeps whatever it
   had — the default `10px sans-serif`. Literal families are the only ones that
   survive, so the stack is spelled out. */
const LABEL_FONT = '500 10px "Geist Mono", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';

const COLOR = {
  bg: "#101012",
  past: "#0b0b0d",
  minor: "rgba(255,255,255,0.12)",
  major: "rgba(255,255,255,0.32)",
  label: "#a1a1aa",
  base: "rgba(255,255,255,0.06)",
};

export default function TimelineRuler({
  widthUs,
  pxPerUs,
  onSeek,
  durationUs = 0,
  height = RULER_HEIGHT,
}: {
  widthUs: number;
  pxPerUs: number;
  onSeek: (timeUs: number) => void;
  /** End of the actual content, so the empty tail can be shaded. */
  durationUs?: number;
  height?: number;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = window.devicePixelRatio || 1;
    const cssWidth = Math.max(1, widthUs * pxPerUs);
    if (canvas.width !== Math.ceil(cssWidth * dpr)) {
      canvas.width = Math.ceil(cssWidth * dpr);
      canvas.height = height * dpr;
    }
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cssWidth, height);

    ctx.fillStyle = COLOR.bg;
    ctx.fillRect(0, 0, cssWidth, height);

    // Shade everything past the end of the content, so the ruler says where
    // the project actually stops rather than running on identically forever.
    const endX = durationUs * pxPerUs;
    if (durationUs > 0 && endX < cssWidth) {
      ctx.fillStyle = COLOR.past;
      ctx.fillRect(endX, 0, cssWidth - endX, height);
    }

    // Choose a "nice" tick interval.
    //
    // `pxPerUs` is px per *microsecond*, so `targetTicksPx / pxPerUs` is
    // already a duration in µs. The extra `* 1e6` this line used to carry
    // pushed every result past the end of the step table, so `niceInterval`
    // clamped to its 60s maximum at every zoom level — the ruler drew one
    // major tick per minute whatever the slider said, which is why it looked
    // blank on a 30-second project.
    const targetTicksPx = 90;
    const intervalUs = niceInterval(targetTicksPx / pxPerUs);
    const minorIntervalUs = intervalUs / (intervalUs >= 5_000_000 ? 5 : 4);

    ctx.font = LABEL_FONT;
    ctx.textBaseline = "top";

    for (let t = 0; t <= widthUs; t += minorIntervalUs) {
      const x = Math.round(t * pxPerUs) + 0.5;
      const major = t % intervalUs < minorIntervalUs / 2;
      ctx.strokeStyle = major ? COLOR.major : COLOR.minor;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x, major ? height - 9 : height - 5);
      ctx.lineTo(x, height);
      ctx.stroke();

      // The old guard was `x > 18`, which threw away the 0:00 label — the one
      // tick whose position everybody needs to find first.
      if (major) {
        ctx.fillStyle = COLOR.label;
        const sec = t / 1e6;
        const m = Math.floor(sec / 60);
        const s = sec % 60;
        const label = Number.isInteger(s)
          ? `${m}:${String(Math.round(s)).padStart(2, "0")}`
          : `${sec.toFixed(1)}s`;
        ctx.fillText(label, x + 5, 6);
      }
    }

    // Baseline hairline so the ruler reads as its own band.
    ctx.strokeStyle = COLOR.base;
    ctx.beginPath();
    ctx.moveTo(0, height - 0.5);
    ctx.lineTo(cssWidth, height - 0.5);
    ctx.stroke();
  }, [widthUs, pxPerUs, height, durationUs]);

  const seekFromPointer = (clientX: number): void => {
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect) return;
    const us = Math.max(0, (clientX - rect.left) / pxPerUs);
    onSeek(us);
  };

  return (
    <canvas
      ref={canvasRef}
      style={{ width: Math.max(1, widthUs * pxPerUs), height }}
      className="block cursor-ew-resize touch-none"
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        // Scrub semantics: pause an ongoing playback for the gesture and
        // resume on release, so the drag never fights the rAF loop.
        playbackController.beginScrub();
        beginPerformanceInteraction("scrub-visual");
        seekFromPointer(e.clientX);
        const onMove = (ev: PointerEvent) => {
          beginPerformanceInteraction("scrub-visual");
          seekFromPointer(ev.clientX);
        };
        const onUp = () => {
          window.removeEventListener("pointermove", onMove);
          window.removeEventListener("pointerup", onUp);
          playbackController.endScrub();
        };
        window.addEventListener("pointermove", onMove);
        window.addEventListener("pointerup", onUp);
      }}
    />
  );
}

function niceInterval(rawUs: number): number {
  const steps = [
    100_000, 200_000, 500_000, 1_000_000, 2_000_000, 5_000_000, 10_000_000, 15_000_000, 30_000_000,
    60_000_000,
  ];
  for (const s of steps) {
    if (rawUs <= s) return s;
  }
  return steps[steps.length - 1];
}
