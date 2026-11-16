"use client";

import { useEditorStore } from "@/lib/stores/editorStore";
import { findClip } from "@/lib/editor/timeline/TimelineEngine";
import CaptionInspector from "./panels/CaptionInspector";
import AudioClipInspector from "./panels/AudioClipInspector";
import FilterSection from "./panels/FilterSection";
import { OverlayCard } from "./panels/OverlayEditor";
import { Button, Field, NumberInput } from "@/components/ui";
import { IconFilm, IconMegaphone, IconSpark, IconTrash } from "@/components/icons";

/** Controls for an explicitly matched selection inside the working panel. */
export default function InspectorContent() {
  const project = useEditorStore((s) => s.project);
  const selectedClipId = useEditorStore((s) => s.selectedClipId);
  const trimClip = useEditorStore((s) => s.trimClip);
  const deleteClipById = useEditorStore((s) => s.deleteClipById);

  const found = selectedClipId ? findClip(project, selectedClipId) : null;

  if (found) {
    const { clip, track } = found;
    switch (track.type) {
      case "audio":
        return <AudioClipInspector clipId={clip.id} />;
      case "caption":
        return <CaptionInspector clipId={clip.id} />;
      case "text":
      case "hook":
        return (
          <OverlayCard
            clip={clip}
            title="Hook on timeline"
            icon={<IconSpark size={13} />}
            tone="var(--track-hook)"
            colorMode="text"
          />
        );
      case "cta":
        return (
          <OverlayCard
            clip={clip}
            title="CTA on timeline"
            icon={<IconMegaphone size={13} />}
            tone="var(--track-cta)"
            colorMode="background"
          />
        );
      default: {
        const asset = project.mediaAssets.find((a) => a.id === clip.assetId);
        return (
          <section className="space-y-3.5 rounded-lg border border-line bg-surface-2 p-3.5">
            <header className="flex items-center gap-2">
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-[7px] bg-surface-3 text-track-video">
                <IconFilm size={13} />
              </span>
              <h3
                className="truncate text-2xs font-semibold uppercase tracking-[0.09em] text-ink-muted"
                title={asset?.name}
              >
                {asset?.name ?? "Clip"}
              </h3>
            </header>

            <div className="grid grid-cols-2 gap-2">
              <Field label="Start" hint="s">
                <NumberInput
                  min={0}
                  step={0.1}
                  value={+(clip.startUs / 1e6).toFixed(2)}
                  onChange={(e) =>
                    trimClip(clip.id, {
                      newStartUs: Math.max(0, Number(e.target.value) * 1e6),
                      newDurationUs: clip.durationUs,
                    })
                  }
                />
              </Field>
              <Field label="Duration" hint="s">
                <NumberInput
                  min={0.1}
                  step={0.1}
                  value={+(clip.durationUs / 1e6).toFixed(2)}
                  onChange={(e) =>
                    trimClip(clip.id, {
                      newDurationUs: Math.max(100_000, Number(e.target.value) * 1e6),
                    })
                  }
                />
              </Field>
            </div>

            <FilterSection clipId={clip.id} />

            <Button
              variant="danger"
              size="sm"
              block
              icon={<IconTrash size={13} />}
              onClick={() => deleteClipById(clip.id)}
            >
              Delete clip
            </Button>
          </section>
        );
      }
    }
  }

  return null;
}
