import type { ClipFilters, TimelineClip } from "../editor/model/types";
import { DEFAULT_FILTERS_NEUTRAL } from "../editor/model/types";

export interface FilterPreset { id: string; name: string; filters: ClipFilters }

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

export const getFilterPreset = (id: string | undefined) => (id ? FILTER_PRESETS.find((p) => p.id === id) ?? null : null);

export function resolveClipFilters(clip: Pick<TimelineClip, "filterId" | "filterIntensity">): ClipFilters | undefined {
  const preset = getFilterPreset(clip.filterId);
  if (!preset || !Object.keys(preset.filters).length) return undefined;
  const t = Math.min(1, Math.max(0, clip.filterIntensity ?? 1));
  const out: ClipFilters = {};
  for (const k of Object.keys(preset.filters) as Array<keyof ClipFilters>) {
    const base = DEFAULT_FILTERS_NEUTRAL[k] ?? 0;
    out[k] = base + ((preset.filters[k] ?? 0) - base) * t;
  }
  return out;
}
