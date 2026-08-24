"use client";

import { useEffect, useRef } from "react";

/**
 * Adaptive time ruler. Clicking or dragging seeks the playhead.
 */
export default function TimelineRuler({
  widthUs,
  pxPerUs,
  onSeek,
  height = 28,
}: {
  widthUs: number;
  pxPerUs: number;
  onSeek: (timeUs: number) => void;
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

    ctx.fillStyle = "#141416";
    ctx.fillRect(0, 0, cssWidth, height);

    // Choose a "nice" tick interval.
    const targetTicksPx = 90;
    const intervalUs = niceInterval((targetTicksPx / pxPerUs) * 1e6);
    const minorIntervalUs = intervalUs / (intervalUs >= 5_000_000 ? 5 : 4);

    ctx.font = "10px ui-monospace, SFMono-Regular, Menlo, monospace";
    ctx.textBaseline = "top";

    for (let t = 0; t <= widthUs; t += minorIntervalUs) {
      const x = Math.round(t * pxPerUs) + 0.5;
      const major = t % intervalUs < minorIntervalUs / 2;
      ctx.strokeStyle = major ? "#3f3f46" : "#29292e";
      ctx.beginPath();
      ctx.moveTo(x, major ? height - 14 : height - 7);
      ctx.lineTo(x, height);
      ctx.stroke();
      if (major && x > 18) {
        ctx.fillStyle = "#9b9ba1";
        const sec = t / 1e6;
        const m = Math.floor(sec / 60);
        const s = sec % 60;
        const label =
          Number.isInteger(s)
            ? `${m}:${String(Math.round(s)).padStart(2, "0")}`
            : `${sec.toFixed(1)}s`;
        ctx.fillText(label, x + 4, 4);
      }
    }
  }, [widthUs, pxPerUs, height]);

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
        seekFromPointer(e.clientX);
        const onMove = (ev: PointerEvent) => seekFromPointer(ev.clientX);
        const onUp = () => {
          window.removeEventListener("pointermove", onMove);
          window.removeEventListener("pointerup", onUp);
        };
        window.addEventListener("pointermove", onMove);
        window.addEventListener("pointerup", onUp);
      }}
    />
  );
}

function niceInterval(rawUs: number): number {
  const steps = [
    100_000, 200_000, 500_000, 1_000_000, 2_000_000, 5_000_000, 10_000_000,
    15_000_000, 30_000_000, 60_000_000,
  ];
  for (const s of steps) {
    if (rawUs <= s) return s;
  }
  return steps[steps.length - 1];
}
