/**
 * Compositor — deterministic frame renderer shared by preview and export.
 *
 * renderProject() draws the full composed project at a given timeline
 * timestamp. The same code path runs on the main thread (preview canvas) and
 * inside the export worker (OffscreenCanvas), guaranteeing WYSIWYG export.
 *
 * Render hierarchy:
 *   background → video tracks (in order) → captions → hooks → CTAs
 */
import type { EditorProject } from "../editor/model/types";
import { getActiveClips } from "../editor/timeline/TimelineEngine";
import { drawCaption, drawTextOverlay } from "./TextRenderer";
import type { AnyCanvasCtx } from "./TextRenderer";

export type FrameResolver = (
  assetId: string,
  sourceTimeUs: number,
) => Promise<ImageBitmap | null> | ImageBitmap | null;

export interface RenderOptions {
  /** Frame resolver for video content. */
  resolveFrame: FrameResolver;
  /** Optional selection highlight (preview only). */
  selectedClipId?: string;
}

export function drawImageCover(
  ctx: AnyCanvasCtx,
  bitmap: ImageBitmap,
  canvasW: number,
  canvasH: number,
): void {
  // Center the source on the canvas, then cover-fit around that center.
  ctx.translate(canvasW / 2, canvasH / 2);
  const scale = Math.max(canvasW / bitmap.width, canvasH / bitmap.height);
  ctx.scale(scale, scale);
  ctx.drawImage(bitmap as unknown as CanvasImageSource, -bitmap.width / 2, -bitmap.height / 2);
}

export function drawBackground(ctx: AnyCanvasCtx, w: number, h: number, color: string): void {
  ctx.fillStyle = color || "#000";
  ctx.fillRect(0, 0, w, h);
}

/** Renders one complete frame of the project at `timeUs` (microseconds). */
export async function renderProject(
  ctx: AnyCanvasCtx,
  project: EditorProject,
  timeUs: number,
  options: RenderOptions,
): Promise<void> {
  const { width, height } = project.canvas;

  const active = getActiveClips(project, timeUs);

  // --- Phase 1: resolve all video frames BEFORE painting anything. ---
  // This keeps every render atomic: the canvas transitions directly from
  // the previous composed frame to the next one, never through an
  // intermediate background-only state (which would cause flicker).
  const videoItems = active.filter((a) => a.track.type === "video" && a.clip.assetId);
  const bitmaps = await Promise.all(
    videoItems.map(async (item) => {
      try {
        return await options.resolveFrame(item.clip.assetId!, item.sourceTimeUs);
      } catch (err) {
        console.error("[compositor] resolveFrame failed", err);
        return null;
      }
    }),
  );

  // --- Phase 2: paint everything synchronously. ---
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  drawBackground(ctx, width, height, project.canvas.backgroundColor);

  videoItems.forEach((item, i) => {
    const bitmap = bitmaps[i];
    if (!bitmap) return;
    ctx.save();
    applyClipTransform(ctx, width, height, item.clip.transform);
    drawImageCover(ctx, bitmap, width, height);
    ctx.restore();
  });

  // --- Captions ---
  for (const item of active.filter((a) => a.track.type === "caption")) {
    if (!item.clip.caption) continue;
    const style =
      project.captionStyles.find((s) => s.id === project.captionStyleId) ??
      project.captionStyles[0];
    drawCaption(
      ctx,
      width,
      height,
      item.clip.caption.text,
      item.clip.caption.words,
      style,
      {
        localTimeUs: item.localTimeUs,
        absoluteTimeUs: timeUs,
        positionY: style?.positionY ?? 0.85,
      },
    );
  }

  // --- Hooks & CTAs (text overlays) ---
  for (const trackType of ["hook", "cta", "text"] as const) {
    for (const item of active.filter((a) => a.track.type === trackType)) {
      if (!item.clip.overlay) continue;
      drawTextOverlay(ctx, width, height, item.clip.overlay, item.localTimeUs);
    }
  }

  ctx.restore();
}

function applyClipTransform(
  ctx: AnyCanvasCtx,
  width: number,
  height: number,
  transform?: EditorProject["tracks"][number]["clips"][number]["transform"],
): void {
  if (!transform) return;
  ctx.translate(transform.x * width, transform.y * height);
  ctx.rotate((transform.rotation * Math.PI) / 180);
  ctx.scale(transform.scaleX, transform.scaleY);
  ctx.globalAlpha *= Math.min(1, Math.max(0, transform.opacity));
}

/**
 * Draws an audio waveform into a 2D context (timeline UI helper).
 */
export function drawWaveform(
  ctx: CanvasRenderingContext2D,
  peaks: Float32Array,
  x: number,
  y: number,
  w: number,
  h: number,
  color: string,
): void {
  ctx.save();
  ctx.fillStyle = color;
  const barWidth = 2;
  const gap = 1;
  const total = peaks.length;
  for (let px = 0; px < w; px += barWidth + gap) {
    const bin = Math.floor((px / w) * total);
    const v = peaks[bin] ?? 0;
    const bh = Math.max(2, v * h);
    ctx.fillRect(x + px, y + (h - bh) / 2, barWidth, bh);
  }
  ctx.restore();
}
