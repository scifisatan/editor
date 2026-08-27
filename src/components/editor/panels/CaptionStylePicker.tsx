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
      <div
        role="radiogroup"
        aria-label="Caption style"
        className="grid grid-cols-2 gap-2"
      >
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

/* -------------------------------------------------------------- preview box */

/** CSS size of the preview band. */
const BOX_W = 168;
const BOX_H = 68;

/**
 * The renderer derives type size from the frame height it is handed
 * (`fontSize * canvasH`), so the old preview — a 240×120 canvas standing in
 * for a 1080×1920 frame — asked for 6px type and got the 8px floor, shrunk
 * again on the way to a 160px-wide box. Every preset came out as the same
 * illegible smudge.
 *
 * Painting a *crop* fixes it: the renderer is told the real frame height, and
 * the context is translated so only the caption band lands in the canvas. Type
 * is then sized as it will actually export, and the presets become
 * distinguishable at a glance.
 */
const FRAME_H = Math.round(BOX_W * (16 / 9));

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

      // Backing store follows the display density so the type stays crisp.
      const dpr = Math.min(3, window.devicePixelRatio || 1);
      canvas.width = Math.round(BOX_W * dpr);
      canvas.height = Math.round(BOX_H * dpr);

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.fillStyle = "#050609";
      ctx.fillRect(0, 0, BOX_W, BOX_H);

      // Slide the notional full frame up so its middle band is what shows.
      ctx.save();
      ctx.translate(0, -(FRAME_H / 2 - BOX_H / 2));
      drawCaption(ctx, BOX_W, FRAME_H, sampleText ?? "THIS IS A CAPTION", undefined, style, {
        localTimeUs: 10_000_000,
        positionY: 0.5,
      });
      ctx.restore();
    };
    void draw();
    return () => {
      cancelled = true;
    };
  }, [style, sampleText]);

  return (
    <button
      onClick={onSelect}
      role="radio"
      aria-checked={active}
      aria-label={style.name}
      className={cx(
        "group relative cursor-pointer overflow-hidden rounded-lg border",
        "transition-colors duration-(--dur-1)",
        active
          ? "border-primary shadow-glow"
          : "border-line hover:border-line-strong",
      )}
    >
      <canvas
        ref={canvasRef}
        className="block w-full"
        style={{ height: BOX_H }}
        aria-hidden
      />

      {/* Name sits on its own strip rather than over the type — a scrim across
          the bottom of the band was covering the very descenders that tell
          "Bold" and "Hormozi" apart. */}
      <span className="flex items-center justify-between gap-1 border-t border-line-subtle bg-surface-2 px-2 py-1 text-[10px] font-medium text-ink-muted group-hover:text-ink">
        {style.name}
        {active && (
          <span className="flex h-3.5 w-3.5 items-center justify-center rounded-full bg-primary text-primary-foreground">
            <IconCheck size={9} strokeWidth={3} />
          </span>
        )}
      </span>
    </button>
  );
}
