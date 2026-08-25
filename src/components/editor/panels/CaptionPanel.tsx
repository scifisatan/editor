"use client";

import { useState } from "react";
import { useEditorStore, playbackController } from "@/lib/stores/editorStore";
import CaptionStylePicker from "./CaptionStylePicker";
import CaptionInspector from "./CaptionInspector";
import HookPanel from "./HookPanel";
import CTAPanel from "./CTAPanel";

type TextTool = "captions" | "hooks" | "cta";

export default function CaptionPanel() {
  const [activeTool, setActiveTool] = useState<TextTool>("captions");
  const generating = useEditorStore((s) => s.generatingCaptions);
  const generateCaptions = useEditorStore((s) => s.generateCaptions);
  const captionMockNotice = useEditorStore((s) => s.captionMockNotice);
  const project = useEditorStore((s) => s.project);
  const selectedClipId = useEditorStore((s) => s.selectedClipId);
  const setSelectedClip = useEditorStore((s) => s.setSelectedClip);
  const playheadUs = useEditorStore((s) => s.playheadUs);

  const captions =
    project.tracks.find((t) => t.type === "caption")?.clips ?? [];
  const activeCaption = captions.find(
    (c) => playheadUs >= c.startUs && playheadUs < c.startUs + c.durationUs,
  );
  const selected = captions.find((c) => c.id === selectedClipId);
  const inspected = selected ?? activeCaption ?? null;

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-base font-semibold tracking-[-0.03em]">Text studio</h2>
        <p className="text-[11px] leading-relaxed text-[var(--text-dim)] mt-1">Captions, opening hooks, and end cards in one editing space.</p>
      </div>

      <div className="grid grid-cols-3 p-1 rounded-xl bg-black/20 border border-[var(--border)]">
        {([
          ["captions", "Captions"],
          ["hooks", "Hooks"],
          ["cta", "CTA"],
        ] as Array<[TextTool, string]>).map(([tool, label]) => (
          <button
            key={tool}
            onClick={() => setActiveTool(tool)}
            className={`rounded-lg py-1.5 text-[10px] font-semibold transition-colors ${
              activeTool === tool
                ? "bg-[var(--panel-hover)] text-white shadow-sm"
                : "text-[var(--text-dim)] hover:text-white"
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {activeTool === "captions" && <>
      <button
        onClick={() => void generateCaptions("auto")}
        disabled={generating}
        className="w-full btn-accent rounded-lg py-2.5 text-sm font-semibold disabled:opacity-50"
      >
        {generating ? "Generating…" : "Generate Captions"}
      </button>

      {captionMockNotice && (
        <p className="text-[10px] leading-relaxed text-[#ffd60a] bg-[#3b2a1066] border border-[#3b2a10] rounded-lg px-3 py-2">
          Mock transcription is active (no OPENAI_API_KEY configured). Segment
          timings are simulated — edit any caption below to make it yours.
        </p>
      )}

      {captions.length > 0 && (
        <div>
          <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-dim)] mb-2">
            Transcript · {captions.length} segments
          </h3>
          <div className="space-y-1.5 max-h-72 overflow-y-auto pr-1">
            {captions
              .slice()
              .sort((a, b) => a.startUs - b.startUs)
              .map((clip) => (
                <button
                  key={clip.id}
                  onClick={() => {
                    setSelectedClip(clip.id === selectedClipId ? null : clip.id);
                    playbackController.seekTo(clip.startUs + 100_000);
                  }}
                  className={`w-full text-left rounded-lg px-3 py-2 border transition-colors ${
                    selectedClipId === clip.id ||
                    (activeCaption?.id === clip.id && !selectedClipId)
                      ? "border-[var(--accent)] bg-[var(--accent-soft)]"
                      : "border-transparent bg-[var(--panel-2)] hover:border-white/15"
                  }`}
                >
                  <span className="block text-xs leading-snug line-clamp-2">
                    {clip.caption?.text}
                  </span>
                  <span className="text-[10px] font-mono text-[var(--text-dim)]">
                    {(clip.startUs / 1e6).toFixed(1)}s →{" "}
                    {((clip.startUs + clip.durationUs) / 1e6).toFixed(1)}s
                  </span>
                </button>
              ))}
          </div>
        </div>
      )}

      <CaptionStylePicker />

      {inspected?.caption && <CaptionInspector clipId={inspected.id} />}
      </>}

      {activeTool === "hooks" && <HookPanel compact />}
      {activeTool === "cta" && <CTAPanel compact />}
    </div>
  );
}
