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
  MediaAsset,
  TimelineClip,
  TimelineTrack,
  TimelineTransition,
  TransitionType,
} from "../editor/model/types";
import { DEFAULT_TRANSFORM } from "../editor/model/types";
import { getActiveClips, type ActiveClip } from "../editor/timeline/TimelineEngine";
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
  /**
   * Backing-store scale factor relative to `project.canvas` (default 1).
   * Preview uses this to rasterize directly at stage resolution without
   * forking the render path (INV-RENDER-001). Export always runs at 1.
   */
  renderScale?: number;
  /**
   * Invoked synchronously after Phase 1 frame resolution finishes and
   * immediately before Phase 2 painting begins. Preview uses this to apply
   * pending canvas backing-store resizes without flashing black mid-decode.
   */
  onBeforePaint?: () => void;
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
  filterCanvasHeight = height,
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
  const filterStr = buildFilterString(filters, filterCanvasHeight);
  if (filterStr !== "none") {
    ctx.filter = filterStr;
  }
  ctx.drawImage(bitmap as unknown as CanvasImageSource, -bitmap.width / 2, -bitmap.height / 2);
  if (filterStr !== "none") {
    ctx.filter = "none";
  }
}

type JunctionMap = Map<
  string,
  { transition: TimelineTransition; outgoing: TimelineClip }
>;

const junctionMapCache = new WeakMap<TimelineTrack[], JunctionMap>();

/**
 * Junction map: follower clip id → the transition sitting between it and the
 * clip before it. A transition whose `afterClipId` no longer exists, or that
 * has no following clip, is silently dropped (render-time tolerance — the
 * timeline can always be edited underneath stored transitions).
 */
function buildJunctionMap(tracks: TimelineTrack[]): JunctionMap {
  const cached = junctionMapCache.get(tracks);
  if (cached) return cached;

  const map: JunctionMap = new Map();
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
  junctionMapCache.set(tracks, map);
  return map;
}

const assetIndexCache = new WeakMap<MediaAsset[], Map<string, MediaAsset>>();

function getAssetById(
  mediaAssets: MediaAsset[],
  assetId: string,
): MediaAsset | undefined {
  let map = assetIndexCache.get(mediaAssets);
  if (!map) {
    map = new Map();
    for (const a of mediaAssets) map.set(a.id, a);
    assetIndexCache.set(mediaAssets, map);
  }
  return map.get(assetId);
}

/**
 * True when `item` is guaranteed to paint opaque pixels over 100% of the
 * canvas, making every media layer strictly beneath it completely invisible.
 *
 * Conservative by design: only known-opaque video containers (not WebM or
 * still images, which may carry an alpha channel), with no active transition,
 * full opacity, zero rotation, full cover-fit coverage, and no edge-feathering
 * blur filter.
 */
function isOpaqueFullFrameLayer(
  item: ActiveClip,
  tr: TransitionState | null,
  project: EditorProject,
): boolean {
  if (tr) return false;
  const assetId = item.clip.assetId;
  if (!assetId) return false;
  const asset = getAssetById(project.mediaAssets, assetId);
  if (!asset || asset.type !== "video") return false;
  if (asset.mimeType?.toLowerCase().includes("webm")) return false;

  const t = item.clip.transform;
  const opacity = t?.opacity ?? DEFAULT_TRANSFORM.opacity;
  if (opacity < 1) return false;
  const rotation = t?.rotation ?? DEFAULT_TRANSFORM.rotation;
  if (rotation !== 0) return false;
  const scaleX = t?.scaleX ?? DEFAULT_TRANSFORM.scaleX;
  const scaleY = t?.scaleY ?? DEFAULT_TRANSFORM.scaleY;
  if (scaleX < 1 || scaleY < 1) return false;
  const x = t?.x ?? DEFAULT_TRANSFORM.x;
  const y = t?.y ?? DEFAULT_TRANSFORM.y;
  // Cover-fit guarantees drawn width >= canvasW * scaleX and height >= canvasH * scaleY.
  if (Math.abs(x) > (scaleX - 1) / 2 + 1e-6) return false;
  if (Math.abs(y) > (scaleY - 1) / 2 + 1e-6) return false;

  const filters = resolveClipFilters(item.clip);
  if (filters?.blurPx && filters.blurPx > 0) return false;
  return true;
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
  junctions: JunctionMap,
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
  const renderScale = options.renderScale ?? 1;
  const filterCanvasHeight = height * renderScale;

  const active = getActiveClips(project, timeUs);

  // Partition active clips in one pass instead of five filter scans.
  const mediaItems: ActiveClip[] = [];
  const captionItems: ActiveClip[] = [];
  const hookItems: ActiveClip[] = [];
  const ctaItems: ActiveClip[] = [];
  const textItems: ActiveClip[] = [];
  for (const item of active) {
    switch (item.track.type) {
      case "video":
        if (item.clip.assetId) mediaItems.push(item);
        break;
      case "caption":
        if (item.clip.caption) captionItems.push(item);
        break;
      case "hook":
        if (item.clip.overlay) hookItems.push(item);
        break;
      case "cta":
        if (item.clip.overlay) ctaItems.push(item);
        break;
      case "text":
        if (item.clip.overlay) textItems.push(item);
        break;
    }
  }

  // --- Phase 1: resolve all visual frames BEFORE painting anything. ---
  // This keeps every render atomic: the canvas transitions directly from
  // the previous composed frame to the next one, never through an
  // intermediate background-only state (which would cause flicker).
  const junctions = buildJunctionMap(project.tracks);
  const transitions = mediaItems.map((item) =>
    getTransitionState(item, timeUs, junctions),
  );

  // Occlusion culling: if an upper layer covers 100% of the canvas opaquely,
  // layers beneath it cannot affect a single output pixel. Skip both decoding
  // and painting them — with a safety fallback if the occluding frame resolves
  // null (e.g. decode miss / end of stream).
  let startIdx = 0;
  for (let i = mediaItems.length - 1; i > 0; i--) {
    if (isOpaqueFullFrameLayer(mediaItems[i], transitions[i], project)) {
      startIdx = i;
      break;
    }
  }

  const resolveSafe = async (assetId: string, sourceTimeUs: number) => {
    try {
      return await options.resolveFrame(assetId, sourceTimeUs);
    } catch (err) {
      console.error("[compositor] resolveFrame failed", err);
      return null;
    }
  };

  const resolveRange = async (from: number, to: number) => {
    const incomingPromises: Array<Promise<ImageBitmap | null>> = [];
    const outgoingPromises: Array<Promise<ImageBitmap | null>> = [];
    for (let i = from; i < to; i++) {
      incomingPromises.push(
        resolveSafe(mediaItems[i].clip.assetId!, mediaItems[i].sourceTimeUs),
      );
      const tr = transitions[i];
      outgoingPromises.push(
        tr?.outgoing?.clip.assetId
          ? resolveSafe(tr.outgoing.clip.assetId, tr.outgoing.sourceTimeUs)
          : Promise.resolve(null),
      );
    }
    // Resolve incoming and outgoing transition frames concurrently (no waterfall).
    const [inRes, outRes] = await Promise.all([
      Promise.all(incomingPromises),
      Promise.all(outgoingPromises),
    ]);
    return { inRes, outRes };
  };

  const bitmaps: Array<ImageBitmap | null> = new Array(mediaItems.length).fill(null);
  const outgoingBitmaps: Array<ImageBitmap | null> = new Array(mediaItems.length).fill(null);

  if (mediaItems.length > 0) {
    const top = await resolveRange(startIdx, mediaItems.length);
    for (let i = 0; i < top.inRes.length; i++) {
      bitmaps[startIdx + i] = top.inRes[i];
      outgoingBitmaps[startIdx + i] = top.outRes[i];
    }
    // Safety fallback: if the supposedly opaque layer failed to resolve a
    // frame, resolve the layers beneath it before painting so nothing goes black.
    if (startIdx > 0 && !bitmaps[startIdx]) {
      const under = await resolveRange(0, startIdx);
      for (let i = 0; i < under.inRes.length; i++) {
        bitmaps[i] = under.inRes[i];
        outgoingBitmaps[i] = under.outRes[i];
      }
      startIdx = 0;
    }
  }

  // --- Phase 2: paint everything synchronously. ---
  options.onBeforePaint?.();
  ctx.save();
  ctx.setTransform(renderScale, 0, 0, renderScale, 0, 0);
  drawBackground(ctx, width, height, project.canvas.backgroundColor);

  for (let i = startIdx; i < mediaItems.length; i++) {
    const item = mediaItems[i];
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
        filterCanvasHeight,
      );
      ctx.restore();
      options.releaseFrame?.(outBitmap);
    }

    if (!bitmap) continue;
    const itemFilters = resolveClipFilters(item.clip);
    ctx.save();
    if (tr) {
      switch (tr.type) {
        case "crossfade":
          ctx.globalAlpha *= tr.progress;
          drawMediaLayer(ctx, width, height, bitmap, item.clip.transform, itemFilters, filterCanvasHeight);
          break;
        case "fade-black":
          // Background is already painted — an alpha ramp over it IS a
          // fade from the project background color.
          ctx.globalAlpha *= tr.progress;
          drawMediaLayer(ctx, width, height, bitmap, item.clip.transform, itemFilters, filterCanvasHeight);
          break;
        case "slide-left":
          // Incoming slides in from the right edge toward rest position.
          ctx.translate((1 - tr.progress) * width, 0);
          drawMediaLayer(ctx, width, height, bitmap, item.clip.transform, itemFilters, filterCanvasHeight);
          break;
        case "wipe":
          ctx.beginPath();
          ctx.rect(0, 0, width * tr.progress, height);
          ctx.clip();
          drawMediaLayer(ctx, width, height, bitmap, item.clip.transform, itemFilters, filterCanvasHeight);
          break;
        default:
          drawMediaLayer(ctx, width, height, bitmap, item.clip.transform, itemFilters, filterCanvasHeight);
      }
    } else {
      drawMediaLayer(ctx, width, height, bitmap, item.clip.transform, itemFilters, filterCanvasHeight);
    }
    ctx.restore();
    // Ownership boundary: hand the frame back to the host once painted.
    options.releaseFrame?.(bitmap);
  }

  // --- Captions ---
  if (captionItems.length > 0) {
    const style =
      project.captionStyles.find((s) => s.id === project.captionStyleId) ??
      project.captionStyles[0];
    for (const item of captionItems) {
      drawCaption(
        ctx,
        width,
        height,
        item.clip.caption!.text,
        item.clip.caption!.words,
        style,
        {
          localTimeUs: item.localTimeUs,
          positionY: style?.positionY ?? 0.85,
        },
      );
    }
  }

  // --- Text overlays (hook/cta/text) — stacked across all their tracks ---
  for (const group of [hookItems, ctaItems, textItems]) {
    for (const item of group) {
      drawTextOverlay(ctx, width, height, item.clip.overlay!, item.localTimeUs);
    }
  }

  ctx.restore();
}


