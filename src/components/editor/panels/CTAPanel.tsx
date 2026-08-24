"use client";

import { useState } from "react";
import { useEditorStore } from "@/lib/stores/editorStore";
import { ColorField, SizeSlider, PositionRow } from "./HookPanel";

const GOALS = [
  { id: "follow", label: "Follow" },
  { id: "purchase", label: "Purchase" },
  { id: "visit_website", label: "Visit website" },
  { id: "download", label: "Download" },
  { id: "comment", label: "Comment" },
  { id: "subscribe", label: "Subscribe" },
  { id: "custom", label: "Custom" },
] as const;

export default function CTAPanel() {
  const [goal, setGoal] = useState<string>("follow");
  const [customGoal, setCustomGoal] = useState("");
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);

  const generateCTAs = useEditorStore((s) => s.generateCTAs);
  const addCta = useEditorStore((s) => s.addCta);
  const project = useEditorStore((s) => s.project);
  const updateOverlay = useEditorStore((s) => s.updateOverlay);
  const updateOverlayStyle = useEditorStore((s) => s.updateOverlayStyle);
  const trimClip = useEditorStore((s) => s.trimClip);

  const ctaClips = project.tracks.find((t) => t.type === "cta")?.clips ?? [];

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--text-dim)]">
          CTA
        </h2>
        <p className="text-[11px] text-[var(--text-dim)] mt-1 leading-relaxed">
          End your video with one clear call-to-action. Placed near the end of
          the timeline.
        </p>
      </div>

      <div>
        <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-dim)] mb-2">
          CTA Goal
        </h3>
        <div className="grid grid-cols-2 gap-1.5">
          {GOALS.map((g) => (
            <button
              key={g.id}
              onClick={() => setGoal(g.id)}
              className={`text-xs rounded-lg px-2.5 py-2 border transition-colors ${
                goal === g.id
                  ? "border-[var(--accent)] bg-[var(--accent-soft)] text-white"
                  : "border-[var(--border)] text-[var(--text-dim)] hover:text-white hover:border-white/25"
              }`}
            >
              {g.label}
            </button>
          ))}
        </div>
        {goal === "custom" && (
          <input
            value={customGoal}
            onChange={(e) => setCustomGoal(e.target.value)}
            placeholder="Describe your goal…"
            className="mt-2 w-full bg-black/40 border border-[var(--border)] rounded-lg px-3 py-2 text-xs outline-none focus:border-[var(--accent)] placeholder:text-[#5a5a60]"
          />
        )}
      </div>

      <button
        onClick={async () => {
          setLoading(true);
          try {
            setSuggestions(await generateCTAs(goal, customGoal || undefined));
          } finally {
            setLoading(false);
          }
        }}
        disabled={loading}
        className="w-full btn-accent rounded-lg py-2.5 text-sm font-semibold disabled:opacity-50"
      >
        {loading ? "Generating…" : "Generate CTA"}
      </button>

      {suggestions.length > 0 && (
        <div className="space-y-1.5">
          <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-dim)]">
            Suggestions
          </h3>
          {suggestions.map((s, i) => (
            <button
              key={i}
              onClick={() => addCta(s)}
              className="w-full text-left text-xs bg-[var(--panel-2)] hover:border-[var(--accent)] border border-transparent rounded-lg px-3 py-2.5 transition-colors"
            >
              “{s}”
            </button>
          ))}
        </div>
      )}

      {ctaClips.map((clip) => {
        const overlay = clip.overlay;
        if (!overlay) return null;
        return (
          <div
            key={clip.id}
            className="border border-[var(--border)] rounded-xl p-3.5 bg-[var(--panel-2)] space-y-2.5"
          >
            <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-dim)]">
              CTA on timeline
            </h3>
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
            <div className="flex items-center gap-3">
              <ColorField
                label="Background"
                value={overlay.style.backgroundColor ?? "#FF2D55E6"}
                onChange={(color) =>
                  updateOverlayStyle(clip.id, { backgroundColor: color })
                }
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
