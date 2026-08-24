"use client";

import { useEditorStore } from "@/lib/stores/editorStore";

const FONT_FAMILIES = [
  { value: "'Inter', 'Helvetica Neue', Arial, sans-serif", label: "Inter / Sans" },
  { value: "'Arial Black', Impact, sans-serif", label: "Arial Black" },
  { value: "Georgia, serif", label: "Georgia" },
  { value: "'Courier New', monospace", label: "Monospace" },
];

export default function CaptionInspector({ clipId }: { clipId: string }) {
  const project = useEditorStore((s) => s.project);
  const updateCaptionText = useEditorStore((s) => s.updateCaptionText);
  const updateCaptionStyle = useEditorStore((s) => s.updateCaptionStyle);
  const trimClip = useEditorStore((s) => s.trimClip);
  const deleteClipById = useEditorStore((s) => s.deleteClipById);

  const track = project.tracks.find(
    (t) => t.type === "caption" && t.clips.some((c) => c.id === clipId),
  );
  const clip = track?.clips.find((c) => c.id === clipId);
  if (!clip?.caption) return null;

  const style = project.captionStyles.find((s) => s.id === project.captionStyleId);

  return (
    <div className="space-y-3 border border-[var(--border)] rounded-xl p-3.5 bg-[var(--panel-2)]">
      <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-dim)]">
        Caption Inspector
      </h3>

      <textarea
        value={clip.caption.text}
        onChange={(e) => updateCaptionText(clipId, e.target.value)}
        rows={2}
        className="w-full bg-black/40 border border-[var(--border)] rounded-lg px-3 py-2 text-sm outline-none focus:border-[var(--accent)] resize-none"
      />

      <div className="grid grid-cols-2 gap-2">
        <label className="text-[10px] text-[var(--text-dim)] space-y-1">
          Start (s)
          <input
            type="number"
            step={0.1}
            min={0}
            value={+(clip.startUs / 1e6).toFixed(2)}
            onChange={(e) =>
              trimClip(clipId, {
                newStartUs: Math.max(0, Number(e.target.value) * 1e6),
                newDurationUs: clip.durationUs,
              })
            }
            className="w-full bg-black/40 border border-[var(--border)] rounded-md px-2 py-1.5 text-xs text-white outline-none focus:border-[var(--accent)]"
          />
        </label>
        <label className="text-[10px] text-[var(--text-dim)] space-y-1">
          Duration (s)
          <input
            type="number"
            step={0.1}
            min={0.1}
            value={+(clip.durationUs / 1e6).toFixed(2)}
            onChange={(e) =>
              trimClip(clipId, {
                newDurationUs: Math.max(100_000, Number(e.target.value) * 1e6),
              })
            }
            className="w-full bg-black/40 border border-[var(--border)] rounded-md px-2 py-1.5 text-xs text-white outline-none focus:border-[var(--accent)]"
          />
        </label>
      </div>

      {style && (
        <>
          <div className="grid grid-cols-2 gap-2">
            <StyleField label="Font">
              <select
                value={style.fontFamily}
                onChange={(e) => updateCaptionStyle({ fontFamily: e.target.value })}
                className="w-full bg-black/40 border border-[var(--border)] rounded-md px-2 py-1.5 text-xs outline-none focus:border-[var(--accent)]"
              >
                {FONT_FAMILIES.map((f) => (
                  <option key={f.value} value={f.value}>
                    {f.label}
                  </option>
                ))}
              </select>
            </StyleField>
            <StyleField label={`Size (${Math.round(style.fontSize * 100)}%)`}>
              <input
                type="range"
                min={20}
                max={90}
                value={Math.round(style.fontSize * 1000)}
                onChange={(e) =>
                  updateCaptionStyle({ fontSize: Number(e.target.value) / 1000 })
                }
                className="w-full"
              />
            </StyleField>
          </div>

          <div className="flex items-center gap-3 flex-wrap">
            <ColorSwatch
              label="Text"
              value={style.color}
              onChange={(color) => updateCaptionStyle({ color })}
            />
            <ColorSwatch
              label="Highlight"
              value={style.activeWord?.color ?? "#FFD60A"}
              onChange={(color) =>
                updateCaptionStyle({
                  activeWord: { ...style.activeWord, color },
                })
              }
            />
            <button
              onClick={() =>
                updateCaptionStyle({
                  backgroundColor: style.backgroundColor ? undefined : "#111114EE",
                  backgroundCornerRadius: 18,
                  backgroundPadding: { x: 26, y: 14 },
                })
              }
              className={`px-2.5 py-1.5 rounded-md text-[10px] font-medium border ${
                style.backgroundColor
                  ? "border-[var(--accent)] text-white bg-[var(--accent-soft)]"
                  : "border-[var(--border)] text-[var(--text-dim)] hover:text-white"
              }`}
            >
              Box
            </button>
            <button
              onClick={() =>
                updateCaptionStyle({
                  strokeColor: style.strokeColor ? undefined : "#000000",
                  strokeWidth: style.strokeColor ? undefined : 6,
                })
              }
              className={`px-2.5 py-1.5 rounded-md text-[10px] font-medium border ${
                style.strokeColor
                  ? "border-[var(--accent)] text-white bg-[var(--accent-soft)]"
                  : "border-[var(--border)] text-[var(--text-dim)] hover:text-white"
              }`}
            >
              Stroke
            </button>
            <PositionPicker value={style.positionY ?? 0.85} onPick={(y) => updateCaptionStyle({ positionY: y })} />
          </div>
        </>
      )}

      <button
        onClick={() => deleteClipById(clipId)}
        className="w-full text-xs text-[var(--danger)] hover:bg-[var(--danger)]/10 rounded-lg py-2 font-medium transition-colors"
      >
        Delete caption
      </button>
    </div>
  );
}

function StyleField({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block space-y-1">
      <span className="text-[10px] text-[var(--text-dim)]">{label}</span>
      {children}
    </label>
  );
}

function ColorSwatch({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <label className="flex items-center gap-1.5 cursor-pointer" title={label}>
      <span
        className="w-6 h-6 rounded-md border border-white/20 block"
        style={{ background: value }}
      />
      <span className="text-[10px] text-[var(--text-dim)]">{label}</span>
      <input
        type="color"
        value={value.startsWith("#") ? value.slice(0, 7) : "#ffffff"}
        onChange={(e) => onChange(e.target.value)}
        className="sr-only"
      />
    </label>
  );
}

function PositionPicker({
  onPick,
}: {
  value: number | null;
  onPick: (y: number) => void;
}) {
  return (
    <div className="flex items-center gap-1 ml-auto" title="Vertical position">
      {[
        ["top", 0.12],
        ["mid", 0.5],
        ["bottom", 0.85],
      ].map(([label, y]) => (
        <button
          key={label as string}
          onClick={() => onPick(y as number)}
          className="w-7 h-7 rounded-md border border-[var(--border)] text-[var(--text-dim)] hover:text-white hover:border-white/30 text-[9px]"
        >
          {(label as string).slice(0, 1).toUpperCase()}
        </button>
      ))}
    </div>
  );
}
