"use client";

import { useEditorStore } from "@/lib/stores/editorStore";
import type { TimelineClip } from "@/lib/editor/model/types";
import { ColorWell, Field, NumberInput, TextInput } from "@/components/ui";

/**
 * Shared inspector for the two text-overlay tracks (hooks and CTAs). Both edit
 * the same `overlay` payload, so they share one control surface — the only
 * difference is whether the colour well drives the fill or the plate behind it.
 */
export function OverlayCard({
  clip,
  title,
  icon,
  tone,
  colorMode,
}: {
  clip: TimelineClip;
  title: string;
  icon: React.ReactNode;
  tone: string;
  colorMode: "text" | "background";
}) {
  const updateOverlay = useEditorStore((s) => s.updateOverlay);
  const updateOverlayStyle = useEditorStore((s) => s.updateOverlayStyle);
  const trimClip = useEditorStore((s) => s.trimClip);

  const overlay = clip.overlay;
  if (!overlay) return null;

  return (
    <section className="space-y-3.5 rounded-lg border border-line bg-surface-2 p-3.5">
      <header className="flex items-center gap-2">
        <span
          className="flex h-6 w-6 items-center justify-center rounded-[7px] bg-surface-3"
          style={{ color: tone }}
        >
          {icon}
        </span>
        <h3 className="text-2xs font-semibold uppercase tracking-[0.09em] text-ink-muted">
          {title}
        </h3>
      </header>

      <TextInput
        value={overlay.text}
        onChange={(e) => updateOverlay(clip.id, { text: e.target.value })}
        className="text-sm py-2"
        aria-label={title}
      />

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
            min={0.5}
            step={0.1}
            value={+(clip.durationUs / 1e6).toFixed(2)}
            onChange={(e) =>
              trimClip(clip.id, {
                newDurationUs: Math.max(500_000, Number(e.target.value) * 1e6),
              })
            }
          />
        </Field>
      </div>

      <div className="grid grid-cols-2 gap-2">
        {colorMode === "text" ? (
          <ColorWell
            label="Text color"
            value={overlay.style.color}
            onChange={(color) => updateOverlayStyle(clip.id, { color })}
          />
        ) : (
          <ColorWell
            label="Background color"
            value={overlay.style.backgroundColor ?? "#FF2D55E6"}
            onChange={(backgroundColor) => updateOverlayStyle(clip.id, { backgroundColor })}
          />
        )}
        <Field label="Size" hint={`${Math.round(overlay.style.fontSize * 1000)}`}>
          <div className="flex h-[30px] items-center">
            <input
              type="range"
              className="w-full"
              min={25}
              max={90}
              step={1}
              value={Math.round(overlay.style.fontSize * 1000)}
              onChange={(e) =>
                updateOverlayStyle(clip.id, { fontSize: Number(e.target.value) / 1000 })
              }
              aria-label="Text size"
            />
          </div>
        </Field>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <Field label="Horizontal position" hint={`${Math.round(overlay.position.x * 100)}%`}>
          <div className="flex h-[30px] items-center">
            <input
              type="range"
              className="w-full"
              min={10}
              max={90}
              value={Math.round(overlay.position.x * 100)}
              onChange={(e) =>
                updateOverlay(clip.id, {
                  position: { x: Number(e.target.value) / 100, y: overlay.position.y },
                })
              }
              aria-label="Horizontal position"
            />
          </div>
        </Field>
        <Field label="Vertical position" hint={`${Math.round(overlay.position.y * 100)}%`}>
          <div className="flex h-[30px] items-center">
            <input
              type="range"
              className="w-full"
              min={5}
              max={95}
              value={Math.round(overlay.position.y * 100)}
              onChange={(e) =>
                updateOverlay(clip.id, {
                  position: { x: overlay.position.x, y: Number(e.target.value) / 100 },
                })
              }
              aria-label="Vertical position"
            />
          </div>
        </Field>
      </div>
    </section>
  );
}

/** Clickable AI suggestion. */
export function SuggestionButton({ text, onClick }: { text: string; onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      className="group flex w-full items-start gap-2 rounded-md border border-transparent bg-surface-2 px-3 py-2.5 text-left transition-colors duration-150 hover:border-primary-line hover:bg-surface-3"
    >
      <span className="mt-px text-sm leading-snug text-ink-muted transition-colors group-hover:text-ink">
        <span className="text-ink-faint">“</span>
        {text}
        <span className="text-ink-faint">”</span>
      </span>
    </button>
  );
}
