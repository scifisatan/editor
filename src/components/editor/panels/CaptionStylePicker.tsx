"use client";

import { useEffect, useRef } from "react";
import { useEditorStore } from "@/lib/stores/editorStore";
import type { CaptionStyle } from "@/lib/editor/model/types";
import { SectionLabel, cx } from "@/components/ui";
import { IconCheck } from "@/components/icons";

/**
 * Caption style presets with live canvas previews rendered through the real
 * caption renderer — what you see here is exactly what exports.
 */
export default function CaptionStylePicker() {
  const project = useEditorStore((s) => s.project);
  const setCaptionStyle = useEditorStore((s) => s.setCaptionStyle);
  const selectedClipId = useEditorStore((s) => s.selectedClipId);

  return (
    <section>
      <SectionLabel>Caption style</SectionLabel>
      <div className="grid grid-cols-2 gap-2">
        {project.captionStyles.map((style) => (
          <StyleCard
            key={style.id}
            style={style}
            active={project.captionStyleId === style.id}
            onSelect={() => setCaptionStyle(style.id)}
            sampleText={selectedClipId ? undefined : "This is a caption"}
          />
        ))}
      </div>
    </section>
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
      ctx.fillStyle = "#050609";
      ctx.fillRect(0, 0, W, H);
      drawCaption(ctx, W, H, sampleText ?? "THIS IS A CAPTION", undefined, style, {
        localTimeUs: 10_000_000,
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
      aria-pressed={active}
      className={cx(
        "group relative overflow-hidden rounded-md border transition-all duration-200 ease-out",
        active
          ? "border-accent shadow-glow"
          : "border-line hover:border-line-strong",
      )}
    >
      <canvas ref={canvasRef} width={240} height={120} className="block w-full" />

      {/* Legibility scrim so the name never fights the preview. */}
      <span
        aria-hidden
        className="pointer-events-none absolute inset-x-0 bottom-0 h-9 bg-gradient-to-t from-black/80 to-transparent"
      />
      <span className="absolute bottom-1.5 left-2 text-[10px] font-medium text-white">
        {style.name}
      </span>

      {active && (
        <span className="absolute right-1.5 top-1.5 flex h-4 w-4 items-center justify-center rounded-full bg-accent text-accent-fg">
          <IconCheck size={10} strokeWidth={3} />
        </span>
      )}
    </button>
  );
}
