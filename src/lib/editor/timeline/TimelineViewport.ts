/**
 * Timeline viewport math — the scale/scroll relationship, as pure functions.
 *
 * Every zoom control in the app used to call `setZoom` and nothing else, so
 * every zoom pivoted on the timeline origin: zoom in on a cut at forty seconds
 * and it flew off the right edge, leaving the user to hunt for the thing they
 * were already looking at. Rotating a phone had the same shape — `pxPerSec` is
 * derived from the viewport width, so the scale changed while `scrollLeft`
 * stayed put and the view landed somewhere else entirely.
 *
 * Both are the same missing step: nothing preserved a reference time across a
 * scale change. These two functions are that step, and they are deliberately
 * free of DOM types so the 0.9s test rung can prove them — the components keep
 * the scroll container, this module keeps the arithmetic.
 */

export interface ViewportScale {
  /** Scroll offset of the timeline's scroll container, in CSS px. */
  scrollLeft: number;
  /** Current scale. Microseconds are the unit everywhere. → INV-TIME-001 */
  pxPerUs: number;
  /**
   * Width of a non-scaling gutter pinned to the left edge INSIDE the same
   * scroll container (the desktop track-name column). Content time 0 sits at
   * this offset. Mobile has no gutter and omits it.
   */
  gutterPx?: number;
}

/**
 * The timeline time currently under a position in the viewport, measured in px
 * from the viewport's left edge.
 *
 * Clamped at 0: the gutter and the pre-roll region both map to negative times,
 * and no caller wants to anchor to one.
 */
export function timeAtViewportPx(viewportPx: number, view: ViewportScale): number {
  const gutterPx = view.gutterPx ?? 0;
  if (view.pxPerUs <= 0) return 0;
  return Math.max(0, (view.scrollLeft + viewportPx - gutterPx) / view.pxPerUs);
}

/**
 * The scroll offset that keeps `anchorUs` at the same place in the viewport
 * after the scale changes from `fromPxPerUs` to `toPxPerUs`.
 *
 * The gutter cancels out of this one — it is pinned to the viewport, so it
 * shifts the content and the anchor by exactly the same amount — which is why
 * it takes no `gutterPx`. Callers pass the gutter to `timeAtViewportPx` when
 * they choose the anchor, and never here.
 */
export function anchoredScrollLeft(
  anchorUs: number,
  scale: { scrollLeft: number; fromPxPerUs: number; toPxPerUs: number },
): number {
  const shifted =
    scale.scrollLeft + anchorUs * (scale.toPxPerUs - scale.fromPxPerUs);
  // An anchor near the start can push this negative when zooming out. Clamping
  // moves the anchor rather than the alternative, which is a scroll position
  // the container will silently clamp anyway — and then disagree with us about
  // where the view is.
  return Math.max(0, shifted);
}

/**
 * Zoom bounds, in px per second. The floor used to be 12, which made "fit"
 * impossible for anything longer than ~75s on a laptop-width timeline: a
 * three-minute clip could never be seen whole, so every edit started with
 * horizontal hunting. 2px/s fits ten minutes into 1200px.
 */
export const ZOOM_MIN_PX_PER_SEC = 2;
export const ZOOM_MAX_PX_PER_SEC = 300;

export function clampZoom(pxPerSec: number): number {
  return Math.min(ZOOM_MAX_PX_PER_SEC, Math.max(ZOOM_MIN_PX_PER_SEC, pxPerSec));
}

/**
 * The scale that shows the whole project in `lanesWidthPx` (the timeline's
 * width minus its gutter), with `marginPx` of air after the last clip so the
 * end reads as an end rather than a crop. Null when there is nothing to fit.
 */
export function fitZoom(durationUs: number, lanesWidthPx: number, marginPx = 32): number | null {
  if (durationUs <= 0 || lanesWidthPx <= marginPx) return null;
  return clampZoom((lanesWidthPx - marginPx) / (durationUs / 1_000_000));
}
