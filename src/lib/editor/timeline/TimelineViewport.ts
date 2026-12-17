export interface ViewportScale { scrollLeft: number; pxPerUs: number; gutterPx?: number }

export const ZOOM_MIN_PX_PER_SEC = 2;
export const ZOOM_MAX_PX_PER_SEC = 300;
export const clampZoom = (pxPerSec: number) => Math.min(ZOOM_MAX_PX_PER_SEC, Math.max(ZOOM_MIN_PX_PER_SEC, pxPerSec));

export const timeAtViewportPx = (viewportPx: number, view: ViewportScale) =>
  view.pxPerUs <= 0 ? 0 : Math.max(0, (view.scrollLeft + viewportPx - (view.gutterPx ?? 0)) / view.pxPerUs);

export const anchoredScrollLeft = (anchorUs: number, scale: { scrollLeft: number; fromPxPerUs: number; toPxPerUs: number }) =>
  Math.max(0, scale.scrollLeft + anchorUs * (scale.toPxPerUs - scale.fromPxPerUs));

export const fitZoom = (durationUs: number, lanesWidthPx: number, marginPx = 32): number | null =>
  durationUs <= 0 || lanesWidthPx <= marginPx ? null : clampZoom((lanesWidthPx - marginPx) / (durationUs / 1_000_000));
