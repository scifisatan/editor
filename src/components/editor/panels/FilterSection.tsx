"use client";

import { useEditorStore } from "@/lib/stores/editorStore";
import { findClip } from "@/lib/editor/timeline/TimelineEngine";
import { FILTER_PRESETS } from "@/lib/render/filterPresets";
import { SectionLabel, Slider, cx } from "@/components/ui";

export default function FilterSection({ clipId }: { clipId: string }) {
  const project = useEditorStore((s) => s.project);
  const { setClipFilterPreset, setClipFilterIntensity } = useEditorStore.getState();
  const found = findClip(project, clipId);
  if (!found || found.track.type !== "video" || !found.clip.assetId) return null;
  const { clip } = found;
  const activeId = clip.filterId ?? "none";
  const intensity = clip.filterIntensity ?? 1;

  return (
    <section>
      <SectionLabel>Filters</SectionLabel>
      <div role="radiogroup" aria-label="Filter preset" className="flex flex-wrap gap-1.5">
        {FILTER_PRESETS.map((p) => {
          const active = activeId === p.id;
          return (
            <button
              key={p.id} role="radio" aria-checked={active}
              onClick={() => setClipFilterPreset(clip.id, p.id, p.id === "none" ? undefined : intensity)}
              className={cx("cursor-pointer rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors",
                active ? "border-primary/60 bg-primary/15 text-ink" : "border-line-subtle text-ink-muted hover:bg-surface-3 hover:text-ink")}
            >
              {p.name}
            </button>
          );
        })}
      </div>
      {activeId !== "none" && (
        <div className="mt-3 flex items-center gap-2">
          <span className="shrink-0 text-2xs text-ink-faint">Strength</span>
          <Slider aria-label="Filter strength" min={0} max={1} step={0.05} value={[intensity]} onValueChange={(v) => setClipFilterIntensity(clip.id, Array.isArray(v) ? v[0] : v)} className="flex-1" />
          <span className="w-9 shrink-0 text-right font-mono text-2xs tabular-nums text-ink-muted">{Math.round(intensity * 100)}%</span>
        </div>
      )}
    </section>
  );
}
