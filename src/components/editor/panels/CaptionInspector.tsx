"use client";

import { useEditorStore } from "@/lib/stores/editorStore";
import {
  Button,
  ColorWell,
  Field,
  NumberInput,
  Select,
  TextArea,
  Tooltip,
  cx,
} from "@/components/ui";
import { IconAlignFrame, IconBox, IconOutline, IconTrash, IconType } from "@/components/icons";

const FONT_FAMILIES = [
  { value: "'Inter', 'Helvetica Neue', Arial, sans-serif", label: "Inter / Sans" },
  { value: "'Arial Black', Impact, sans-serif", label: "Arial Black" },
  { value: "Georgia, serif", label: "Georgia" },
  { value: "'Courier New', monospace", label: "Monospace" },
];

const ALIGNMENTS = [
  { key: "top", y: 0.12, label: "Top third" },
  { key: "center", y: 0.5, label: "Centre" },
  { key: "bottom", y: 0.85, label: "Lower third" },
] as const;

export default function CaptionInspector({ clipId }: { clipId: string }) {
  const project = useEditorStore((s) => s.project);
  const updateCaptionText = useEditorStore((s) => s.updateCaptionText);
  const trimClip = useEditorStore((s) => s.trimClip);
  const deleteClipById = useEditorStore((s) => s.deleteClipById);

  const track = project.tracks.find(
    (t) => t.type === "caption" && t.clips.some((c) => c.id === clipId),
  );
  const clip = track?.clips.find((c) => c.id === clipId);
  if (!clip?.caption) return null;

  return (
    <section className="space-y-3.5 rounded-xl border border-line-subtle bg-surface-2/80 p-3.5">
      <header className="flex items-center gap-2">
        <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-surface-3 text-track-caption">
          <IconType size={13} />
        </span>
        <h3 className="text-2xs font-semibold uppercase tracking-[0.09em] text-ink-muted">
          Selected caption
        </h3>
      </header>

      <TextArea
        value={clip.caption.text}
        onChange={(e) => updateCaptionText(clipId, e.target.value)}
        rows={2}
        className="text-sm"
        aria-label="Caption text"
      />

      <div className="grid grid-cols-2 gap-2">
        <Field label="Start" hint="s">
          <NumberInput
            step={0.1}
            min={0}
            value={+(clip.startUs / 1e6).toFixed(2)}
            onChange={(e) =>
              trimClip(clipId, {
                newStartUs: Math.max(0, Number(e.target.value) * 1e6),
                newDurationUs: clip.durationUs,
              })
            }
          />
        </Field>
        <Field label="Duration" hint="s">
          <NumberInput
            step={0.1}
            min={0.1}
            value={+(clip.durationUs / 1e6).toFixed(2)}
            onChange={(e) =>
              trimClip(clipId, {
                newDurationUs: Math.max(100_000, Number(e.target.value) * 1e6),
              })
            }
          />
        </Field>
      </div>

      <Button
        variant="danger"
        size="sm"
        block
        icon={<IconTrash size={13} />}
        onClick={() => deleteClipById(clipId)}
      >
        Delete caption
      </Button>
    </section>
  );
}

export function CaptionGlobalStyleControls() {
  const project = useEditorStore((s) => s.project);
  const updateCaptionStyle = useEditorStore((s) => s.updateCaptionStyle);
  const style = project.captionStyles.find((s) => s.id === project.captionStyleId);
  const positionY = style?.positionY ?? 0.85;

  return (
    <div className="space-y-3.5">
      {style && (
        <>
          <div className="grid grid-cols-2 gap-2">
            <Field label="Font">
              <Select
                value={style.fontFamily}
                onChange={(e) => updateCaptionStyle({ fontFamily: e.target.value })}
              >
                {FONT_FAMILIES.map((f) => (
                  <option key={f.value} value={f.value}>
                    {f.label}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Size" hint={`${Math.round(style.fontSize * 1000)}`}>
              <div className="flex h-[30px] items-center">
                <input
                  type="range"
                  className="w-full"
                  min={20}
                  max={90}
                  value={Math.round(style.fontSize * 1000)}
                  onChange={(e) => updateCaptionStyle({ fontSize: Number(e.target.value) / 1000 })}
                  aria-label="Caption size"
                />
              </div>
            </Field>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <ColorWell
              label="Text"
              value={style.color}
              onChange={(color) => updateCaptionStyle({ color })}
            />
            <ColorWell
              label="Highlight"
              value={style.activeWord?.color ?? "#FFD60A"}
              onChange={(color) =>
                updateCaptionStyle({ activeWord: { ...style.activeWord, color } })
              }
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            {/* Decoration toggles */}
            <div className="flex items-center gap-1.5">
              <ToggleChip
                label="Background box"
                active={Boolean(style.backgroundColor)}
                icon={<IconBox size={14} />}
                onClick={() =>
                  updateCaptionStyle({
                    backgroundColor: style.backgroundColor ? undefined : "#111114EE",
                    backgroundCornerRadius: 18,
                    backgroundPadding: { x: 26, y: 14 },
                  })
                }
              />
              <ToggleChip
                label="Outline stroke"
                active={Boolean(style.strokeColor)}
                icon={<IconOutline size={14} />}
                onClick={() =>
                  updateCaptionStyle({
                    strokeColor: style.strokeColor ? undefined : "#000000",
                    strokeWidth: style.strokeColor ? undefined : 6,
                  })
                }
              />
            </div>

            {/* Vertical placement */}
            <div className="flex items-center gap-1 rounded-sm border border-line bg-surface-1 p-0.5">
              {ALIGNMENTS.map((a) => (
                <Tooltip key={a.key} label={a.label} side="top">
                  <button
                    onClick={() => updateCaptionStyle({ positionY: a.y })}
                    aria-label={a.label}
                    aria-pressed={Math.abs(positionY - a.y) < 0.02}
                    className={cx(
                      "flex h-11 w-11 items-center justify-center rounded-[6px] transition-colors",
                      Math.abs(positionY - a.y) < 0.02
                        ? "bg-surface-4 text-primary"
                        : "text-ink-faint hover:text-ink",
                    )}
                  >
                    <IconAlignFrame align={a.key} size={15} />
                  </button>
                </Tooltip>
              ))}
            </div>
          </div>
        </>
      )}
    </div>
  );
}

function ToggleChip({
  label,
  icon,
  active,
  onClick,
}: {
  label: string;
  icon: React.ReactNode;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <Tooltip label={label} side="top">
      <button
        onClick={onClick}
        aria-label={label}
        aria-pressed={active}
        className={cx(
          "flex h-11 w-11 items-center justify-center rounded-sm border transition-colors duration-150",
          active
            ? "border-primary-line bg-primary-soft text-primary"
            : "border-line bg-surface-1 text-ink-faint hover:text-ink hover:border-line-strong",
        )}
      >
        {icon}
      </button>
    </Tooltip>
  );
}
