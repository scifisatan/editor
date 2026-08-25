"use client";

import { useState } from "react";
import { useEditorStore, playbackController } from "@/lib/stores/editorStore";

export default function HookPanel({ compact = false }: { compact?: boolean }) {
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [context, setContext] = useState("");

  const generateHooks = useEditorStore((s) => s.generateHooks);
  const addHook = useEditorStore((s) => s.addHook);
  const project = useEditorStore((s) => s.project);
  const updateOverlay = useEditorStore((s) => s.updateOverlay);
  const updateOverlayStyle = useEditorStore((s) => s.updateOverlayStyle);
  const trimClip = useEditorStore((s) => s.trimClip);

  const hookClips =
    project.tracks.find((t) => t.type === "hook")?.clips ?? [];

  return (
    <div className={compact ? "space-y-4" : "space-y-5"}>
      {!compact && <div>
        <h2 className="text-base font-semibold tracking-[-0.03em]">Hooks</h2>
        <p className="text-[11px] text-[var(--text-dim)] mt-1 leading-relaxed">
          Attention-grabbing openers generated from your transcript. Placed at
          0–3s on the hook track.
        </p>
      </div>}

      {compact && <p className="text-[11px] text-[var(--text-dim)] leading-relaxed">Generate a concise opener, then tune its timing and position without leaving the text workflow.</p>}

      <textarea
        value={context}
        onChange={(e) => setContext(e.target.value)}
        placeholder="Optional context — what's the video about? Product name?"
        rows={2}
        className="w-full bg-black/40 border border-[var(--border)] rounded-lg px-3 py-2 text-xs outline-none focus:border-[var(--accent)] resize-none placeholder:text-[#5a5a60]"
      />

      <button
        onClick={async () => {
          setLoading(true);
          try {
            setSuggestions(await generateHooks({ context }));
          } finally {
            setLoading(false);
          }
        }}
        disabled={loading}
        className="w-full btn-accent rounded-lg py-2.5 text-sm font-semibold disabled:opacity-50"
      >
        {loading ? "Generating…" : "Generate Hooks"}
      </button>

      {suggestions.length > 0 && (
        <div className="space-y-1.5">
          <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-dim)]">
            Suggestions
          </h3>
          {suggestions.map((s, i) => (
            <button
              key={i}
              onClick={() => {
                addHook(s);
                playbackController.seekTo(0);
              }}
              className="w-full text-left text-xs bg-[var(--panel-2)] hover:border-[var(--accent)] border border-transparent rounded-lg px-3 py-2.5 transition-colors"
            >
              “{s}”
            </button>
          ))}
        </div>
      )}

      {hookClips.map((clip) => {
        const overlay = clip.overlay;
        if (!overlay) return null;
        return (
          <div
            key={clip.id}
            className="border border-[var(--border)] rounded-2xl p-3 bg-[var(--panel-raised)] space-y-3 shadow-sm"
          >
            <div className="flex items-center justify-between">
              <h3 className="eyebrow">Hook overlay</h3>
              <span className="text-[10px] font-mono text-[var(--accent)]">{(clip.startUs / 1e6).toFixed(1)}s</span>
            </div>
            <input
              value={overlay.text}
              onChange={(e) => updateOverlay(clip.id, { text: e.target.value })}
              className="w-full bg-black/40 border border-[var(--border)] rounded-lg px-3 py-2 text-sm outline-none focus:border-[var(--accent)]"
            />
            <div className="grid grid-cols-2 gap-2">
              <label className="text-[10px] text-[var(--text-dim)] space-y-1 block">
                Start (s)
                <input
                  type="number"
                  min={0}
                  step={0.1}
                  value={+(clip.startUs / 1e6).toFixed(2)}
                  onChange={(e) =>
                    trimClip(clip.id, {
                      newStartUs: Math.max(0, Number(e.target.value) * 1e6),
                      newDurationUs: clip.durationUs,
                    })
                  }
                  className="w-full bg-black/40 border border-[var(--border)] rounded-md px-2 py-1.5 text-xs outline-none focus:border-[var(--accent)]"
                />
              </label>
              <label className="text-[10px] text-[var(--text-dim)] space-y-1 block">
                Duration (s)
                <input
                  type="number"
                  min={0.5}
                  step={0.1}
                  value={+(clip.durationUs / 1e6).toFixed(2)}
                  onChange={(e) =>
                    trimClip(clip.id, {
                      newDurationUs: Math.max(500_000, Number(e.target.value) * 1e6),
                    })
                  }
                  className="w-full bg-black/40 border border-[var(--border)] rounded-md px-2 py-1.5 text-xs outline-none focus:border-[var(--accent)]"
                />
              </label>
            </div>
            <div className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-3 border-y border-[var(--border)] py-2.5">
              <ColorField
                value={overlay.style.color}
                onChange={(color) => updateOverlayStyle(clip.id, { color })}
                label="Color"
              />
              <SizeSlider
                value={overlay.style.fontSize}
                onChange={(fontSize) => updateOverlayStyle(clip.id, { fontSize })}
              />
            </div>
            <PositionRow
              x={overlay.position.x}
              y={overlay.position.y}
              onChange={(position) => updateOverlay(clip.id, { position })}
            />
          </div>
        );
      })}
    </div>
  );
}

export function ColorField({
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
        className="w-7 h-7 rounded-lg border border-white/20 block shadow-sm"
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

export function SizeSlider({
  value,
  onChange,
}: {
  value: number;
  onChange: (v: number) => void;
}) {
  return (
    <label className="flex items-center gap-2 min-w-0">
      <span className="text-[10px] text-[var(--text-dim)] shrink-0">Size</span>
      <input
        type="range"
        min={25}
        max={90}
        step={1}
        value={Math.round(value * 1000)}
        onChange={(e) => onChange(Number(e.target.value) / 1000)}
        className="flex-1"
      />
    </label>
  );
}

export function PositionRow({
  x,
  y,
  onChange,
}: {
  x: number;
  y: number;
  onChange: (p: { x: number; y: number }) => void;
}) {
  return (
    <div className="grid grid-cols-2 gap-3">
      <label className="text-[10px] text-[var(--text-dim)] space-y-1.5 block">
        Horizontal · {Math.round(x * 100)}%
        <input
          type="range"
          min={10}
          max={90}
          value={Math.round(x * 100)}
          onChange={(e) => onChange({ x: Number(e.target.value) / 100, y })}
          className="w-full"
        />
      </label>
      <label className="text-[10px] text-[var(--text-dim)] space-y-1.5 block">
        Vertical · {Math.round(y * 100)}%
        <input
          type="range"
          min={5}
          max={95}
          value={Math.round(y * 100)}
          onChange={(e) => onChange({ x, y: Number(e.target.value) / 100 })}
          className="w-full"
        />
      </label>
    </div>
  );
}
