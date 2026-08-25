/**
 * Compositor — deterministic frame renderer shared by preview and export.
 *
 * renderProject() draws the full composed project at a given timeline
 * timestamp. The same code path runs on the main thread (preview canvas) and
 * inside the export worker (OffscreenCanvas), guaranteeing WYSIWYG export.
 *
 * Render hierarchy (bottom → top):
 *   background → media layers, in track order (video + image clips; every
 *   track past the first composites over the previous one — that's the
 *   picture-in-picture / overlay stack, positioned via clip.transform)
 *   → captions → text overlays (hook/cta/text), also stacked per track.
 */
import type { EditorProject } from "../editor/model/types";
import { DEFAULT_TRANSFORM } from "../editor/model/types";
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
  /**
   * Disposes a resolved bitmap after it has been painted. Hosts that cache
   * bitmaps (preview LRU) omit this; stateless hosts (export worker) close
   * the bitmap to release native memory. Without it, the export worker leaks
   * one full-resolution bitmap per composited frame.
   */
  releaseFrame?: (bitmap: ImageBitmap) => void;
  /** Optional selection highlight (preview only). */
  selectedClipId?: string;
}

export function drawBackground(ctx: AnyCanvasCtx, w: number, h: number, color: string): void {
  ctx.fillStyle = color || "#000";
  ctx.fillRect(0, 0, w, h);
}

/**
 * Paints one media layer (video frame or still image) with its spatial
 * transform, cover-fit to the canvas.
 *
 * ORDER IS LOAD-BEARING: position the layer's CENTER first (in unscaled
 * canvas space), then rotate, then scale around it. The shipped bug this
 * guards against: centering via translate(W/2, H/2) AFTER the clip scale was
 * already on the context stack multiplied the centering offset by the scale,
 * so scaled overlays (PiP) drifted toward the top-left — on canvas AND in
 * export, identically. The TransformGizmo's rect math assumes this order.
 */
export function drawMediaLayer(
  ctx: AnyCanvasCtx,
  width: number,
  height: number,
  bitmap: ImageBitmap,
  transform?: EditorProject["tracks"][number]["clips"][number]["transform"],
): void {
  const t = { ...DEFAULT_TRANSFORM, ...transform };
  const cover = Math.max(width / bitmap.width, height / bitmap.height);
  ctx.translate(width / 2 + t.x * width, height / 2 + t.y * height);
  ctx.rotate((t.rotation * Math.PI) / 180);
  ctx.scale(t.scaleX * cover, t.scaleY * cover);
  ctx.globalAlpha *= Math.min(1, Math.max(0, t.opacity));
  ctx.drawImage(bitmap as unknown as CanvasImageSource, -bitmap.width / 2, -bitmap.height / 2);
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

  // --- Phase 1: resolve all visual frames BEFORE painting anything. ---
  // This keeps every render atomic: the canvas transitions directly from
  // the previous composed frame to the next one, never through an
  // intermediate background-only state (which would cause flicker).
  // Covers BOTH video and image assets — images resolve synchronously-ish
  // from MediaEngine's static cache but share the same await path so the
  // paint phase stays uniform.
  const mediaItems = active.filter(
    (a) => a.track.type === "video" && a.clip.assetId,
  );
  const bitmaps = await Promise.all(
    mediaItems.map(async (item) => {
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

  mediaItems.forEach((item, i) => {
    const bitmap = bitmaps[i];
    if (!bitmap) return;
    ctx.save();
    drawMediaLayer(ctx, width, height, bitmap, item.clip.transform);
    ctx.restore();
    // Ownership boundary: hand the frame back to the host once painted.
    options.releaseFrame?.(bitmap);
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
        positionY: style?.positionY ?? 0.85,
      },
    );
  }

  // --- Text overlays (hook/cta/text) — stacked across all their tracks ---
  for (const trackType of ["hook", "cta", "text"] as const) {
    for (const item of active.filter((a) => a.track.type === trackType)) {
      if (!item.clip.overlay) continue;
      drawTextOverlay(ctx, width, height, item.clip.overlay, item.localTimeUs);
    }
  }

  ctx.restore();
}


