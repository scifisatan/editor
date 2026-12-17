"use client";

import { useEditorStore } from "@/lib/stores/editorStore";
import type { TimelineClip } from "@/lib/editor/model/types";
import { Button, ColorWell, Field, NumberInput, TextInput } from "@/components/ui";
import { IconTrash } from "@/components/icons";

/**
 * Shared inspector for text-overlay tracks (hooks, CTAs, plain text).
 * `hideHeader` omits the internal heading when mounted inside the Right
 * Inspector (whose header already names the selected clip kind).
 */
export function OverlayCard({
  clip,
  title,
  icon,
  tone,
  colorMode,
  hideHeader = false,
}: {
  clip: TimelineClip;
  title: string;
  icon: React.ReactNode;
  tone: string;
  colorMode: "text" | "background";
  hideHeader?: boolean;
}) {
  const updateOverlay = useEditorStore((s) => s.updateOverlay);
  const updateOverlayStyle = useEditorStore((s) => s.updateOverlayStyle);
  const trimClip = useEditorStore((s) => s.trimClip);
  const deleteClipById = useEditorStore((s) => s.deleteClipById);

  const overlay = clip.overlay;
  if (!overlay) return null;

  return (
    <section className="space-y-3.5 rounded-xl border border-line-subtle bg-surface-2/80 p-3.5">
      {!hideHeader && (
        <header className="flex items-center gap-2">
          <span
            className="flex h-6 w-6 items-center justify-center rounded-lg bg-surface-3"
            style={{ color: tone }}
          >
            {icon}
          </span>
          <h3 className="flex-1 text-2xs font-semibold uppercase tracking-[0.09em] text-ink-muted">
            {title}
          </h3>
        </header>
      )}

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
            label="Color"
            value={overlay.style.color}
            onChange={(color) => updateOverlayStyle(clip.id, { color })}
          />
        ) : (
          <ColorWell
            label="Fill"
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
        <Field label="Pos X" hint={`${Math.round(overlay.position.x * 100)}%`}>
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
        <Field label="Pos Y" hint={`${Math.round(overlay.position.y * 100)}%`}>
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

      <Button
        variant="danger"
        size="sm"
        block
        icon={<IconTrash size={13} />}
        onClick={() => deleteClipById(clip.id)}
      >
        Delete {title.toLowerCase()}
      </Button>
    </section>
  );
}

/** Clickable AI suggestion. */
export function SuggestionButton({ text, onClick }: { text: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="group flex w-full cursor-pointer items-start gap-2 rounded-lg border border-line-subtle bg-surface-1/80 px-3 py-2 text-left transition-colors duration-(--dur-1) hover:border-primary-line hover:bg-surface-3/70"
    >
      <span className="mt-px text-xs leading-snug text-ink-muted transition-colors group-hover:text-ink">
        <span className="text-ink-faint">“</span>
        {text}
        <span className="text-ink-faint">”</span>
      </span>
    </button>
  );
}
