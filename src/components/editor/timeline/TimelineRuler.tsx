"use client";

import { useEffect, useRef } from "react";
import { playbackController } from "@/lib/stores/editorStore";
import { beginPerformanceInteraction } from "@/lib/performance/devTrace";
import { RULER_HEIGHT } from "./trackTheme";

const LABEL_FONT = '500 10px "Geist Mono", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
const STEPS = [100_000, 200_000, 500_000, 1_000_000, 2_000_000, 5_000_000, 10_000_000, 15_000_000, 30_000_000, 60_000_000];

export default function TimelineRuler({
  widthUs, pxPerUs, onSeek, durationUs = 0, height = RULER_HEIGHT,
}: { widthUs: number; pxPerUs: number; onSeek: (timeUs: number) => void; durationUs?: number; height?: number }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    const dpr = window.devicePixelRatio || 1;
    const cssWidth = Math.max(1, widthUs * pxPerUs);
    if (canvas.width !== Math.ceil(cssWidth * dpr)) {
      canvas.width = Math.ceil(cssWidth * dpr);
      canvas.height = height * dpr;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = "#101012";
    ctx.fillRect(0, 0, cssWidth, height);

    const endX = durationUs * pxPerUs;
    if (durationUs > 0 && endX < cssWidth) {
      ctx.fillStyle = "#0b0b0d";
      ctx.fillRect(endX, 0, cssWidth - endX, height);
    }

    const rawUs = 90 / pxPerUs;
    const intervalUs = STEPS.find((s) => rawUs <= s) ?? STEPS[STEPS.length - 1];
    const minorUs = intervalUs / (intervalUs >= 5_000_000 ? 5 : 4);

    ctx.font = LABEL_FONT;
    ctx.textBaseline = "top";
    ctx.lineWidth = 1;
    for (let t = 0; t <= widthUs; t += minorUs) {
      const x = Math.round(t * pxPerUs) + 0.5;
      const major = t % intervalUs < minorUs / 2;
      ctx.strokeStyle = major ? "rgba(255,255,255,0.32)" : "rgba(255,255,255,0.12)";
      ctx.beginPath();
      ctx.moveTo(x, major ? height - 9 : height - 5);
      ctx.lineTo(x, height);
      ctx.stroke();
      if (major) {
        ctx.fillStyle = "#a1a1aa";
        const sec = t / 1e6;
        const s = sec % 60;
        ctx.fillText(Number.isInteger(s) ? `${Math.floor(sec / 60)}:${String(Math.round(s)).padStart(2, "0")}` : `${sec.toFixed(1)}s`, x + 5, 6);
      }
    }
    ctx.strokeStyle = "rgba(255,255,255,0.055)";
    ctx.beginPath();
    ctx.moveTo(0, height - 0.5);
    ctx.lineTo(cssWidth, height - 0.5);
    ctx.stroke();
  }, [widthUs, pxPerUs, height, durationUs]);

  const seek = (clientX: number) => {
    const rect = canvasRef.current?.getBoundingClientRect();
    if (rect) onSeek(Math.max(0, (clientX - rect.left) / pxPerUs));
  };

  return (
    <canvas
      ref={canvasRef}
      style={{ width: Math.max(1, widthUs * pxPerUs), height }}
      className="block cursor-ew-resize touch-none"
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        playbackController.beginScrub();
        beginPerformanceInteraction("scrub-visual");
        seek(e.clientX);
        const move = (ev: PointerEvent) => { beginPerformanceInteraction("scrub-visual"); seek(ev.clientX); };
        const up = () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); playbackController.endScrub(); };
        window.addEventListener("pointermove", move);
        window.addEventListener("pointerup", up);
      }}
    />
  );
}
