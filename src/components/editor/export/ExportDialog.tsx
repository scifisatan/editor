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
import { Button, ChoiceCard, IconButton, Notice, SectionLabel, cx } from "@/components/ui";
import {
  IconAlert,
  IconCheck,
  IconClose,
  IconDownload,
  IconExport,
} from "@/components/icons";

interface Props {
  onClose: () => void;
}

const RESOLUTIONS = [
  { id: "720", label: "720p", sub: "Fast" },
  { id: "1080", label: "1080p", sub: "Sharp" },
] as const;

const FRAMERATES = [
  { id: 30, label: "30 FPS", sub: "Standard" },
  { id: 60, label: "60 FPS", sub: "Smooth" },
] as const;

const QUALITIES = [
  { id: "standard", label: "Standard", sub: "Smaller file" },
  { id: "high", label: "High", sub: "Best detail" },
] as const;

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

  // Escape closes the dialog — but never mid-render, where it would silently
  // discard work in progress.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && phase !== "running") {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, phase]);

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
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 backdrop-blur-[3px] animate-fade-in"
      onClick={() => phase !== "running" && onClose()}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Export video"
        className="w-[420px] rounded-xl border border-line bg-surface-1 p-5 shadow-e3 animate-pop-in edge-light"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="mb-5 flex items-center gap-2.5">
          <span
            className={cx(
              "flex h-8 w-8 items-center justify-center rounded-md",
              phase === "done"
                ? "bg-success-soft text-success"
                : phase === "error"
                  ? "bg-danger-soft text-danger"
                  : "bg-surface-3 text-ink-muted",
            )}
          >
            {phase === "done" ? (
              <IconCheck size={16} />
            ) : phase === "error" ? (
              <IconAlert size={16} />
            ) : (
              <IconExport size={16} />
            )}
          </span>
          <div className="min-w-0 flex-1">
            <h2 className="text-sm font-semibold tracking-[-0.01em] text-ink">
              {phase === "done"
                ? "Export complete"
                : phase === "running"
                  ? "Rendering"
                  : phase === "error"
                    ? "Export failed"
                    : "Export video"}
            </h2>
            <p className="truncate font-mono text-2xs text-ink-faint">
              {project.name}.{resultExt}
            </p>
          </div>
          <IconButton
            label="Close"
            icon={<IconClose size={15} />}
            size="sm"
            onClick={onClose}
            disabled={phase === "running"}
            tooltipSide="top"
          />
        </header>

        {phase === "settings" && (
          <div className="space-y-4">
            <section>
              <SectionLabel
                trailing={
                  <span className="font-mono text-2xs tabular-nums text-ink-faint">
                    {dims.width}×{dims.height}
                  </span>
                }
              >
                Resolution
              </SectionLabel>
              <OptionGrid
                options={RESOLUTIONS.map((r) => ({ value: r.id, label: r.label, sub: r.sub }))}
                value={resolution}
                onChange={(v) => setResolution(v as "720" | "1080")}
              />
            </section>

            <section>
              <SectionLabel>Frame rate</SectionLabel>
              <OptionGrid
                options={FRAMERATES.map((f) => ({
                  value: String(f.id),
                  label: f.label,
                  sub: f.sub,
                }))}
                value={String(fps)}
                onChange={(v) => setFps(Number(v) as 30 | 60)}
              />
            </section>

            <section>
              <SectionLabel>Quality</SectionLabel>
              <OptionGrid
                options={QUALITIES.map((q) => ({ value: q.id, label: q.label, sub: q.sub }))}
                value={quality}
                onChange={(v) => setQuality(v as "standard" | "high")}
              />
            </section>

            <Button
              variant="primary"
              size="lg"
              block
              icon={<IconExport size={15} />}
              onClick={() => void startExport()}
            >
              Export {(durationUs / 1e6).toFixed(1)}s · ~{totalFrames} frames
            </Button>
          </div>
        )}

        {phase === "running" && (
          <div className="space-y-4">
            <div className="flex items-baseline justify-between">
              <span className="font-mono text-2xl font-semibold tabular-nums text-ink">
                {Math.round(ratio * 100)}
                <span className="text-base text-ink-faint">%</span>
              </span>
              <span className="text-2xs text-ink-muted">
                {progress?.phase === "audio"
                  ? "Encoding audio…"
                  : `Frame ${progress?.frameIndex ?? 0} / ${totalFrames}`}
              </span>
            </div>

            <div className="h-1.5 overflow-hidden rounded-full bg-surface-3">
              <div
                className="h-full rounded-full bg-accent transition-[width] duration-200 ease-out"
                style={{ width: `${ratio * 100}%` }}
              />
            </div>

            <div className="flex items-center justify-between text-2xs">
              <span className="text-ink-faint">Container</span>
              <span className="font-mono text-ink-muted">
                {formatLabel || "detecting…"}
              </span>
            </div>

            <Button variant="danger" size="md" block onClick={() => exportServiceInstance.cancel()}>
              Cancel export
            </Button>
          </div>
        )}

        {phase === "done" && (
          <div className="space-y-4">
            <div className="flex items-center justify-between rounded-md border border-line bg-surface-2 px-3 py-2.5 text-2xs">
              <span className="text-ink-faint">Rendered with</span>
              <span className="font-mono text-ink">{formatLabel}</span>
            </div>
            <a
              href={resultUrl ?? "#"}
              download={`${project.name.replace(/\s+/g, "-").toLowerCase()}.${resultExt}`}
              className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-lg bg-accent text-sm font-medium text-accent-fg shadow-e1 transition-colors hover:bg-accent-hover active:bg-accent-press"
            >
              <IconDownload size={16} />
              Download .{resultExt.toUpperCase()}
            </a>
          </div>
        )}

        {phase === "error" && (
          <div className="space-y-4">
            <Notice tone="danger" icon={<IconAlert size={13} />}>
              {error}
            </Notice>
            <Button size="md" block onClick={() => setPhase("settings")}>
              Back to settings
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}

function OptionGrid({
  options,
  value,
  onChange,
}: {
  options: Array<{ value: string; label: string; sub: string }>;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <div className="grid grid-cols-2 gap-1.5">
      {options.map((o) => (
        <ChoiceCard
          key={o.value}
          selected={value === o.value}
          onClick={() => onChange(o.value)}
          className="text-left"
        >
          <span className="block text-xs font-semibold text-ink">{o.label}</span>
          <span className="mt-0.5 block text-2xs font-normal text-ink-faint">{o.sub}</span>
        </ChoiceCard>
      ))}
    </div>
  );
}
