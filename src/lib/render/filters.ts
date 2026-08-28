/**
 * ClipFilters → CSS filter string for the canvas 2D context.
 *
 * Pure and side-effect-free so the compositor (preview AND export worker)
 * share one serialization, and so it is trivially unit-testable.
 *
 * Neutral values are omitted rather than emitted: `ctx.filter = "none"` is
 * measurably cheaper than a string of identity filters, and the common
 * unfiltered project pays zero cost.
 */
import type { ClipFilters } from "../editor/model/types";

export function buildFilterString(
  filters: ClipFilters | undefined,
  canvasHeight: number,
): string {
  if (!filters) return "none";
  const parts: string[] = [];

  if (filters.brightness !== undefined && filters.brightness !== 1) {
    parts.push(`brightness(${clamp(filters.brightness, 0, 2)})`);
  }
  if (filters.contrast !== undefined && filters.contrast !== 1) {
    parts.push(`contrast(${clamp(filters.contrast, 0, 2)})`);
  }
  if (filters.saturation !== undefined && filters.saturation !== 1) {
    parts.push(`saturate(${clamp(filters.saturation, 0, 2)})`);
  }
  if (filters.blurPx !== undefined && filters.blurPx > 0) {
    // Stored as a fraction of canvas height so 1080p and 2160p exports blur
    // identically; CSS blur only accepts absolute lengths.
    const px = clamp(filters.blurPx, 0, 0.25) * canvasHeight;
    parts.push(`blur(${px.toFixed(2)}px)`);
  }
  if (filters.hueRotateDeg !== undefined && filters.hueRotateDeg !== 0) {
    parts.push(`hue-rotate(${clamp(filters.hueRotateDeg, -180, 180)}deg)`);
  }
  if (filters.grayscale !== undefined && filters.grayscale > 0) {
    parts.push(`grayscale(${clamp(filters.grayscale, 0, 1)})`);
  }
  if (filters.sepia !== undefined && filters.sepia > 0) {
    parts.push(`sepia(${clamp(filters.sepia, 0, 1)})`);
  }

  return parts.length > 0 ? parts.join(" ") : "none";
}

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}