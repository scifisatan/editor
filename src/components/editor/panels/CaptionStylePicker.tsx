"use client";

import { useEffect, useRef } from "react";
import { useEditorStore } from "@/lib/stores/editorStore";
import type { CaptionStyle } from "@/lib/editor/model/types";

/**
 * Caption style presets with live canvas previews rendered through the real
 * caption renderer — what you see here is exactly what exports.
 */
export default function CaptionStylePicker() {
  const project = useEditorStore((s) => s.project);
  const setCaptionStyle = useEditorStore((s) => s.setCaptionStyle);
  const selectedClipId = useEditorStore((s) => s.selectedClipId);

  return (
    <div>
      <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-dim)] mb-2">
        Caption Style
      </h3>
      <div className="grid grid-cols-2 gap-2">
        {project.captionStyles.map((style) => (
          <StyleCard
            key={style.id}
            style={style}
            active={project.captionStyleId === style.id}
            onSelect={() => setCaptionStyle(style.id)}
            sampleText={
              selectedClipId ? undefined : "This is a caption"
            }
          />
        ))}
      </div>
    </div>
  );
}

function StyleCard({
  style,
  active,
  onSelect,
  sampleText,
}: {
  style: CaptionStyle;
  active: boolean;
  onSelect: () => void;
  sampleText?: string;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    let cancelled = false;
    const draw = async () => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      // Lazy-load the shared text renderer (same code path as export).
      const { drawCaption } = await import("@/lib/render/TextRenderer");
      if (cancelled) return;

      const W = 240;
      const H = 120;
      ctx.clearRect(0, 0, W, H);
      ctx.fillStyle = "#0a0a0c";
      ctx.fillRect(0, 0, W, H);
      drawCaption(ctx, W, H, sampleText ?? "THIS IS A CAPTION", undefined, style, {
        localTimeUs: 10_000_000,
        absoluteTimeUs: 10_000_000,
        positionY: 0.5,
      });
    };
    void draw();
    return () => {
      cancelled = true;
    };
  }, [style, sampleText]);

  return (
    <button
      onClick={onSelect}
      className={`relative rounded-xl overflow-hidden border transition-all ${
        active
          ? "border-[var(--accent)] ring-1 ring-[var(--accent)]"
          : "border-[var(--border)] hover:border-white/25"
      }`}
    >
      <canvas ref={canvasRef} width={240} height={120} className="w-full block" />
      <span className="absolute bottom-1 left-2 text-[10px] font-medium text-white/90 drop-shadow">
        {style.name}
      </span>
    </button>
  );
}
