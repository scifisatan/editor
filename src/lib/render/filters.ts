import type { ClipFilters } from "../editor/model/types";

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

export function buildFilterString(f: ClipFilters | undefined, canvasHeight: number): string {
  if (!f) return "none";
  const p: string[] = [];
  if (f.brightness !== undefined && f.brightness !== 1) p.push(`brightness(${clamp(f.brightness, 0, 2)})`);
  if (f.contrast !== undefined && f.contrast !== 1) p.push(`contrast(${clamp(f.contrast, 0, 2)})`);
  if (f.saturation !== undefined && f.saturation !== 1) p.push(`saturate(${clamp(f.saturation, 0, 2)})`);
  if (f.blurPx !== undefined && f.blurPx > 0) p.push(`blur(${(clamp(f.blurPx, 0, 0.25) * canvasHeight).toFixed(2)}px)`);
  if (f.hueRotateDeg !== undefined && f.hueRotateDeg !== 0) p.push(`hue-rotate(${clamp(f.hueRotateDeg, -180, 180)}deg)`);
  if (f.grayscale !== undefined && f.grayscale > 0) p.push(`grayscale(${clamp(f.grayscale, 0, 1)})`);
  if (f.sepia !== undefined && f.sepia > 0) p.push(`sepia(${clamp(f.sepia, 0, 1)})`);
  return p.length ? p.join(" ") : "none";
}
