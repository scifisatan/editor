"use client";

import { useMemo } from "react";
import { useEditorStore } from "@/lib/stores/editorStore";
import { findClip } from "@/lib/editor/timeline/TimelineEngine";
import { FILTER_PRESETS } from "@/lib/render/filterPresets";
import { Slider, cx } from "@/components/ui";
import { IconPalette } from "@/components/icons";

/**
 * FilterBar — camera-app style filter presets, resident in the TIMELINE.
 *
 * Appears as a strip under the timeline toolbar whenever a video/image clip
 * is selected: one chip per preset from the extendible FILTER_PRESETS
 * registry, plus a strength slider (0–100%) like a phone camera's intensity
 * control. Adding a look to the app = adding one entry to the registry.
 */
export default function FilterBar() {
  const project = useEditorStore((s) => s.project);
  const selectedClipId = useEditorStore((s) => s.selectedClipId);
  const setClipFilterPreset = useEditorStore((s) => s.setClipFilterPreset);
  const setClipFilterIntensity = useEditorStore((s) => s.setClipFilterIntensity);

  const target = useMemo(() => {
    if (!selectedClipId) return null;
    const found = findClip(project, selectedClipId);
    if (!found || found.track.type !== "video" || !found.clip.assetId) return null;
    return found.clip;
  }, [project, selectedClipId]);

  if (!target) return null;

  const activeId = target.filterId ?? "none";
  const intensity = target.filterIntensity ?? 1;

  return (
    <div
      className="flex shrink-0 items-center gap-2 border-b border-line-subtle bg-surface-1 px-2.5 py-1.5"
      data-testid="filter-bar"
    >
      <span className="flex shrink-0 items-center gap-1.5 text-2xs font-semibold uppercase tracking-[0.09em] text-ink-faint">
        <IconPalette size={13} />
        Filters
      </span>

      {/* Preset chips — horizontally scrollable so the registry can grow. */}
      <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {FILTER_PRESETS.map((preset) => {
          const active = activeId === preset.id;
          return (
            <button
              key={preset.id}
              aria-pressed={active}
              onClick={() =>
                setClipFilterPreset(
                  target.id,
                  preset.id,
                  preset.id === "none" ? undefined : intensity,
                )
              }
              className={cx(
                "shrink-0 cursor-pointer rounded-full px-2.5 py-1 text-[11px] font-medium",
                "border transition-colors duration-(--dur-1)",
                active
                  ? "border-primary/60 bg-primary/15 text-ink"
                  : "border-line-subtle text-ink-muted hover:bg-surface-3 hover:text-ink",
              )}
            >
              {preset.name}
            </button>
          );
        })}
      </div>

      {/* Strength — only meaningful when a look is applied. */}
      {activeId !== "none" && (
        <div className="flex shrink-0 items-center gap-2">
          <span className="text-2xs text-ink-faint">Strength</span>
          <Slider
            aria-label="Filter strength"
            min={0}
            max={1}
            step={0.05}
            value={[intensity]}
            onValueChange={(v) =>
              setClipFilterIntensity(target.id, Array.isArray(v) ? v[0] : v)
            }
            className="w-24"
          />
          <span className="w-8 text-right font-mono text-2xs tabular-nums text-ink-muted">
            {Math.round(intensity * 100)}%
          </span>
        </div>
      )}
    </div>
  );
}