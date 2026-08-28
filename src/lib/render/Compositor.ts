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
import type {
  ClipFilters,
  EditorProject,
  TimelineClip,
  TimelineTrack,
  TimelineTransition,
  TransitionType,
} from "../editor/model/types";
import { DEFAULT_TRANSFORM } from "../editor/model/types";
import { getActiveClips } from "../editor/timeline/TimelineEngine";
import { drawCaption, drawTextOverlay } from "./TextRenderer";
import type { AnyCanvasCtx } from "./TextRenderer";
import { buildFilterString } from "./filters";
import { resolveClipFilters } from "./filterPresets";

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
  filters?: ClipFilters,
): void {
  const t = { ...DEFAULT_TRANSFORM, ...transform };
  const cover = Math.max(width / bitmap.width, height / bitmap.height);
  ctx.translate(width / 2 + t.x * width, height / 2 + t.y * height);
  ctx.rotate((t.rotation * Math.PI) / 180);
  ctx.scale(t.scaleX * cover, t.scaleY * cover);
  ctx.globalAlpha *= Math.min(1, Math.max(0, t.opacity));
  // Per-clip color/blur adjustments. "none" is the cheap no-op; the filter
  // applies to the drawImage below and MUST be reset so it never leaks into
  // captions/overlays painted later on the same context.
  const filterStr = buildFilterString(filters, height);
  if (filterStr !== "none") {
    ctx.filter = filterStr;
  }
  ctx.drawImage(bitmap as unknown as CanvasImageSource, -bitmap.width / 2, -bitmap.height / 2);
  if (filterStr !== "none") {
    ctx.filter = "none";
  }
}

/**
 * Junction map: follower clip id → the transition sitting between it and the
 * clip before it. A transition whose `afterClipId` no longer exists, or that
 * has no following clip, is silently dropped (render-time tolerance — the
 * timeline can always be edited underneath stored transitions).
 */
function buildJunctionMap(
  tracks: TimelineTrack[],
): Map<string, { transition: TimelineTransition; outgoing: TimelineClip }> {
  const map = new Map<
    string,
    { transition: TimelineTransition; outgoing: TimelineClip }
  >();
  for (const track of tracks) {
    if (!track.transitions?.length) continue;
    const sorted = [...track.clips].sort((a, b) => a.startUs - b.startUs);
    for (const transition of track.transitions) {
      const idx = sorted.findIndex((c) => c.id === transition.afterClipId);
      const follower = idx >= 0 ? sorted[idx + 1] : undefined;
      if (!follower) continue;
      map.set(follower.id, { transition, outgoing: sorted[idx] });
    }
  }
  return map;
}

interface TransitionState {
  type: TransitionType;
  /** 0 = fully outgoing content, 1 = fully this clip. */
  progress: number;
  outgoing: { clip: TimelineClip; sourceTimeUs: number } | null;
}

/**
 * Transition state for a media item, or null when the clip is past its
 * transition window / has no junction transition. The outgoing clip keeps
 * PLAYING through the window (its source time extends past its timeline
 * out-point — that is how the transition "affects the end of the last
 * clip"); if its media has run out the frame resolver returns null and the
 * transition gracefully degrades to fading from the background.
 */
function getTransitionState(
  item: { clip: TimelineClip; localTimeUs: number },
  timeUs: number,
  junctions: Map<
    string,
    { transition: TimelineTransition; outgoing: TimelineClip }
  >,
): TransitionState | null {
  const junction = junctions.get(item.clip.id);
  if (!junction || junction.transition.durationUs <= 0) return null;
  if (item.localTimeUs >= junction.transition.durationUs) return null;
  const progress = Math.min(
    1,
    Math.max(0, item.localTimeUs / junction.transition.durationUs),
  );
  const outgoingClip = junction.outgoing;
  const outgoing = {
    clip: outgoingClip,
    // The outgoing clip keeps playing through the transition window.
    sourceTimeUs:
      outgoingClip.sourceStartUs !== undefined
        ? outgoingClip.sourceStartUs + (timeUs - outgoingClip.startUs)
        : timeUs,
  };
  return { type: junction.transition.type, progress, outgoing };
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

  // Transition state per media item (index-aligned), resolved up front so
  // outgoing frames join the same atomic Phase-1 resolve.
  const junctions = buildJunctionMap(project.tracks);
  const transitions = mediaItems.map((item) =>
    getTransitionState(item, timeUs, junctions),
  );

  const resolveSafe = async (assetId: string, sourceTimeUs: number) => {
    try {
      return await options.resolveFrame(assetId, sourceTimeUs);
    } catch (err) {
      console.error("[compositor] resolveFrame failed", err);
      return null;
    }
  };

  const bitmaps = await Promise.all(
    mediaItems.map((item) => resolveSafe(item.clip.assetId!, item.sourceTimeUs)),
  );
  const outgoingBitmaps = await Promise.all(
    transitions.map((tr) =>
      tr?.outgoing
        ? resolveSafe(tr.outgoing.clip.assetId!, tr.outgoing.sourceTimeUs)
        : Promise.resolve(null),
    ),
  );

  // --- Phase 2: paint everything synchronously. ---
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  drawBackground(ctx, width, height, project.canvas.backgroundColor);

  mediaItems.forEach((item, i) => {
    const bitmap = bitmaps[i];
    const tr = transitions[i];

    // Outgoing layer paints first (beneath the incoming clip) so
    // crossfade/slide/wipe blend against the content this clip replaces.
    const outBitmap = tr?.outgoing ? outgoingBitmaps[i] : null;
    if (outBitmap) {
      ctx.save();
      drawMediaLayer(
        ctx,
        width,
        height,
        outBitmap,
        tr!.outgoing!.clip.transform,
        resolveClipFilters(tr!.outgoing!.clip),
      );
      ctx.restore();
      options.releaseFrame?.(outBitmap);
    }

    if (!bitmap) return;
    ctx.save();
    if (tr) {
      switch (tr.type) {
        case "crossfade":
          ctx.globalAlpha *= tr.progress;
          drawMediaLayer(ctx, width, height, bitmap, item.clip.transform, resolveClipFilters(item.clip));
          break;
        case "fade-black":
          // Background is already painted — an alpha ramp over it IS a
          // fade from the project background color.
          ctx.globalAlpha *= tr.progress;
          drawMediaLayer(ctx, width, height, bitmap, item.clip.transform, resolveClipFilters(item.clip));
          break;
        case "slide-left":
          // Incoming slides in from the right edge toward rest position.
          ctx.translate((1 - tr.progress) * width, 0);
          drawMediaLayer(ctx, width, height, bitmap, item.clip.transform, resolveClipFilters(item.clip));
          break;
        case "wipe":
          ctx.beginPath();
          ctx.rect(0, 0, width * tr.progress, height);
          ctx.clip();
          drawMediaLayer(ctx, width, height, bitmap, item.clip.transform, resolveClipFilters(item.clip));
          break;
        default:
          drawMediaLayer(ctx, width, height, bitmap, item.clip.transform, resolveClipFilters(item.clip));
      }
    } else {
      drawMediaLayer(ctx, width, height, bitmap, item.clip.transform, resolveClipFilters(item.clip));
    }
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


