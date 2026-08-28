/**
 * Filter presets — camera-app style looks (Vivid, Sepia, B&W, …) as an
 * EXTENDIBLE registry. Adding a look is one entry here; the timeline filter
 * bar, the compositor, and export all pick it up automatically.
 *
 * Each preset is expressed in the same ClipFilters vocabulary the compositor
 * renders, so preview and export stay WYSIWYG by construction.
 */
import type { ClipFilters, TimelineClip } from "../editor/model/types";
import { DEFAULT_FILTERS_NEUTRAL } from "../editor/model/types";

export interface FilterPreset {
  id: string;
  name: string;
  filters: ClipFilters;
}

export const FILTER_PRESETS: FilterPreset[] = [
  { id: "none", name: "None", filters: {} },
  { id: "vivid", name: "Vivid", filters: { saturation: 1.35, contrast: 1.1 } },
  { id: "warm", name: "Warm", filters: { saturation: 1.1, sepia: 0.3, brightness: 1.05 } },
  { id: "cool", name: "Cool", filters: { hueRotateDeg: -14, saturation: 1.08 } },
  { id: "sepia", name: "Sepia", filters: { sepia: 0.85, brightness: 1.02 } },
  { id: "mono", name: "B&W", filters: { grayscale: 1, contrast: 1.12 } },
  { id: "fade", name: "Fade", filters: { saturation: 0.72, contrast: 0.88, brightness: 1.08 } },
  { id: "dramatic", name: "Dramatic", filters: { contrast: 1.4, saturation: 0.85, brightness: 0.94 } },
];

export function getFilterPreset(id: string | undefined): FilterPreset | null {
  if (!id) return null;
  return FILTER_PRESETS.find((p) => p.id === id) ?? null;
}

/**
 * Resolves a clip's filterId + filterIntensity into concrete ClipFilters by
 * lerping from neutral (intensity 0) to the full preset (intensity 1).
 * Returns undefined when the clip has no filter — the compositor's no-op.
 */
export function resolveClipFilters(
  clip: Pick<TimelineClip, "filterId" | "filterIntensity">,
): ClipFilters | undefined {
  const preset = getFilterPreset(clip.filterId);
  if (!preset || Object.keys(preset.filters).length === 0) return undefined;
  const t = Math.min(1, Math.max(0, clip.filterIntensity ?? 1));
  const out: ClipFilters = {};
  for (const key of Object.keys(preset.filters) as Array<keyof ClipFilters>) {
    const target = preset.filters[key] ?? 0;
    const base = DEFAULT_FILTERS_NEUTRAL[key] ?? 0;
    out[key] = base + (target - base) * t;
  }
  return out;
}