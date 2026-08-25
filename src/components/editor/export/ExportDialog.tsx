"use client";

import { useEffect, useMemo, useState } from "react";
import {
  useEditorStore,
  getFileForAsset,
  exportServiceInstance,
} from "@/lib/stores/exportBridge";
import type { ExportProgress } from "@/lib/media/export/ExportService";
import { projectDurationUs } from "@/lib/editor/timeline/TimelineEngine";
import { CANVAS_PRESETS } from "@/lib/editor/model/defaults";

interface Props {
  onClose: () => void;
}

const RESOLUTIONS = [
  { id: "720", label: "720p" },
  { id: "1080", label: "1080p" },
] as const;

const FRAMERATES = [30, 60] as const;
const QUALITIES = ["standard", "high"] as const;

export default function ExportDialog({ onClose }: Props) {
  const project = useEditorStore((s) => s.project);

  const baseDim = CANVAS_PRESETS[project.aspectRatio];
  const [resolution, setResolution] = useState<"720" | "1080">("1080");
  const [fps, setFps] = useState<30 | 60>(30);
  const [quality, setQuality] = useState<"standard" | "high">("high");

  const [phase, setPhase] = useState<"settings" | "running" | "done" | "error">("settings");
  const [progress, setProgress] = useState<ExportProgress | null>(null);
  const [formatLabel, setFormatLabel] = useState<string>("");
  const [resultUrl, setResultUrl] = useState<string | null>(null);
  const [resultExt, setResultExt] = useState<string>("mp4");
  const [error, setError] = useState<string | null>(null);

  const dims = useMemo(() => {
    const scale = Number(resolution) / Math.min(baseDim.width, baseDim.height);
    return {
      width: Math.round((baseDim.width * scale) / 2) * 2,
      height: Math.round((baseDim.height * scale) / 2) * 2,
    };
  }, [baseDim, resolution]);

  // Cancel on unmount.
  useEffect(() => () => exportServiceInstance.terminate(), []);

  const durationUs = projectDurationUs(project);
  const totalFrames =
    phase === "running" && progress?.totalFrames
      ? progress.totalFrames
      : Math.ceil(durationUs / (1e6 / fps));

  const startExport = async () => {
    if (durationUs <= 0) {
      setError("Nothing to export — the timeline is empty.");
      setPhase("error");
      return;
    }
    setPhase("running");
    setProgress(null);
    try {
      const files: Record<string, File> = {};
      for (const asset of project.mediaAssets) {
        const file = getFileForAsset(asset.id);
        if (file) files[asset.id] = file;
      }
      const result = await exportServiceInstance.run(
        project,
        files,
        { width: dims.width, height: dims.height, fps, quality },
        (p) => setProgress(p),
        (label) => setFormatLabel(label),
      );
      const url = URL.createObjectURL(result.blob);
      setResultUrl(url);
      setResultExt(result.extension);
      setPhase("done");
    } catch (err) {
      if ((err as Error).name === "ExportCancelledError") {
        setPhase("settings");
        return;
      }
      setError(err instanceof Error ? err.message : "Export failed");
      setPhase("error");
    }
  };

  const ratio = progress ? Math.min(1, Math.max(0.02, progress.ratio)) : 0.02;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center"
      onClick={onClose}
    >
      <div
        className="w-[min(92vw,440px)] bg-[var(--panel)] border border-[var(--border-strong)] rounded-2xl shadow-2xl p-5"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between mb-5">
          <h2 className="text-base font-bold">
            {phase === "done" ? "Export complete" : "Export Video"}
          </h2>
          <button
            onClick={onClose}
            className="text-[var(--text-dim)] hover:text-white text-sm w-7 h-7 rounded-md hover:bg-white/10"
          >
            ✕
          </button>
        </div>

        {phase === "settings" && (
          <>
            <Section label="Resolution">
              <ChoiceRow
                options={RESOLUTIONS.map((r) => ({ value: r.id, label: r.label }))}
                value={resolution}
                onChange={(v) => setResolution(v as "720" | "1080")}
              />
              <p className="text-[10px] text-[var(--text-dim)] mt-1.5 font-mono">
                {dims.width} × {dims.height} · {project.aspectRatio}
              </p>
            </Section>

            <Section label="Frame rate">
              <ChoiceRow
                options={FRAMERATES.map((f) => ({ value: String(f), label: `${f} FPS` }))}
                value={String(fps)}
                onChange={(v) => setFps(Number(v) as 30 | 60)}
              />
            </Section>

            <Section label="Quality">
              <ChoiceRow
                options={QUALITIES.map((q) => ({
                  value: q,
                  label: q === "standard" ? "Standard" : "High",
                }))}
                value={quality}
                onChange={(v) => setQuality(v as "standard" | "high")}
              />
            </Section>

            <button
              onClick={() => void startExport()}
              className="w-full btn-accent rounded-xl py-3 text-sm font-bold mt-4"
            >
              Export · {(durationUs / 1e6).toFixed(1)}s · ~{totalFrames} frames
            </button>
          </>
        )}

        {phase === "running" && (
          <div className="rounded-xl border border-[var(--border)] bg-[var(--panel-raised)] p-4 space-y-4">
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="eyebrow">Exporting video</p>
                <p className="mt-1 text-sm font-medium">{progress?.phase === "audio" ? "Encoding audio" : "Rendering frames"}</p>
              </div>
              <span className="font-mono tabular-nums text-xl text-[var(--accent)]">{Math.round(ratio * 100)}%</span>
            </div>
            <div className="h-1.5 rounded-full bg-black/50 overflow-hidden">
              <div
                className="h-full btn-accent transition-all duration-200"
                style={{ width: `${ratio * 100}%` }}
              />
            </div>
            <div className="flex items-center justify-between text-[11px] text-[var(--text-dim)]">
              <span>{progress?.phase === "audio" ? "Finalizing soundtrack" : `Frame ${progress?.frameIndex ?? 0} of ${totalFrames}`}</span>
              <span className="font-mono text-[var(--text-faint)]">{formatLabel || "Preparing format"}</span>
            </div>
            <button
              onClick={() => exportServiceInstance.cancel()}
              className="w-full rounded-lg py-2 text-xs font-semibold border border-[var(--border)] text-[var(--danger)] hover:bg-[var(--danger)]/10 transition-colors"
            >
              Stop export
            </button>
          </div>
        )}

        {phase === "done" && (
          <div className="space-y-4 text-center">
            <div className="text-4xl">🎉</div>
            <p className="text-xs text-[var(--text-dim)]">
              Rendered with <span className="text-white">{formatLabel}</span>
            </p>
            <a
              href={resultUrl ?? "#"}
              download={`${project.name.replace(/\s+/g, "-").toLowerCase()}.${resultExt}`}
              className="block w-full btn-accent rounded-xl py-3 text-sm font-bold"
            >
              Download .{resultExt.toUpperCase()}
            </a>
          </div>
        )}

        {phase === "error" && (
          <div className="space-y-4">
            <p className="text-xs text-[#ff8a80] bg-[#3b1010] border border-[#5c1a1a] rounded-lg px-3 py-2.5 leading-relaxed">
              {error}
            </p>
            <button
              onClick={() => setPhase("settings")}
              className="w-full rounded-xl py-2.5 text-sm font-semibold border border-[var(--border)] text-white hover:bg-white/10"
            >
              Back to settings
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

function Section({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="mb-4">
      <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-dim)] mb-2">
        {label}
      </h3>
      {children}
    </div>
  );
}

function ChoiceRow({
  options,
  value,
  onChange,
}: {
  options: Array<{ value: string; label: string }>;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <div className="grid grid-cols-2 gap-1.5">
      {options.map((o) => (
        <button
          key={o.value}
          onClick={() => onChange(o.value)}
          className={`text-xs rounded-lg px-3 py-2 border transition-colors ${
            value === o.value
              ? "border-[var(--accent)] bg-[var(--accent-soft)] text-white font-semibold"
              : "border-[var(--border)] text-[var(--text-dim)] hover:text-white hover:border-white/25"
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
