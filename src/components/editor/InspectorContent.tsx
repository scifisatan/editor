"use client";

import { useEditorStore } from "@/lib/stores/editorStore";
import { findClip } from "@/lib/editor/timeline/TimelineEngine";
import CaptionInspector from "./panels/CaptionInspector";
import AudioClipInspector from "./panels/AudioClipInspector";
import FilterSection from "./panels/FilterSection";
import { OverlayCard } from "./panels/OverlayEditor";
import { Button, Field, NumberInput } from "@/components/ui";
import { IconFilm, IconMegaphone, IconSpark, IconTrash, IconType, IconVolume, IconVolumeMute } from "@/components/icons";

/** Controls for an explicitly matched selection inside the working panel. */
export default function InspectorContent() {
  const project = useEditorStore((s) => s.project);
  const selectedClipId = useEditorStore((s) => s.selectedClipId);
  const trimClip = useEditorStore((s) => s.trimClip);
  const deleteClipById = useEditorStore((s) => s.deleteClipById);
  const setClipGain = useEditorStore((s) => s.setClipGain);

  const found = selectedClipId ? findClip(project, selectedClipId) : null;

  if (found) {
    const { clip, track } = found;
    switch (track.type) {
      case "audio":
        return <AudioClipInspector clipId={clip.id} />;
      case "caption":
        return <CaptionInspector clipId={clip.id} />;
      case "text":
        return (
          <OverlayCard
            clip={clip}
            title="Text on timeline"
            icon={<IconType size={13} />}
            tone="var(--track-text)"
            colorMode="text"
          />
        );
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

            {/* A video overlay brings its own sound, which plays under the
                main video's. Without a level here the only way to quiet a
                B-roll clip was the lane's mute, which silences every clip on it. */}
            {asset?.metadata.hasAudio && (
              <div className="space-y-1.5">
                <div className="flex items-baseline justify-between">
                  <span className="text-2xs font-medium uppercase tracking-[0.07em] text-ink-faint">Volume</span>
                  <span className="font-mono text-2xs tabular-nums text-ink-muted">
                    {(clip.gain ?? 1) === 0 ? "muted" : `${Math.round((clip.gain ?? 1) * 100)}%`}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setClipGain(clip.id, (clip.gain ?? 1) === 0 ? 1 : 0)}
                    aria-label={(clip.gain ?? 1) === 0 ? "Unmute clip" : "Mute clip"}
                    aria-pressed={(clip.gain ?? 1) === 0}
                    className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-line bg-surface-3 text-ink-muted hover:text-ink"
                  >
                    {(clip.gain ?? 1) === 0 ? <IconVolumeMute size={14} /> : <IconVolume size={14} />}
                  </button>
                  <input
                    type="range"
                    min={0}
                    max={200}
                    step={5}
                    value={Math.round((clip.gain ?? 1) * 100)}
                    onChange={(e) => setClipGain(clip.id, Number(e.target.value) / 100)}
                    aria-label="Clip volume"
                    className="h-6 min-w-0 flex-1 accent-primary"
                  />
                </div>
              </div>
            )}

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
