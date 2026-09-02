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
import {
  exportCancelled,
  exportCompleted,
  exportFailed,
  exportStarted,
  getProjectComplexity,
  type ExportStage,
} from "@/lib/telemetry";
import { Button, ChoiceCard, Notice, SectionLabel, cx } from "@/components/ui";
import {
  Dialog,
  DialogDescription,
  DialogPopup,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  IconAlert,
  IconCheck,
  IconDownload,
  IconExport,
} from "@/components/icons";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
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

/** Rough bitrate model, only ever shown as an approximation. Users choosing
 *  between 720p/1080p and standard/high are really asking "how big will this
 *  be?", and a ballpark answers it better than three abstract labels. */
function estimateBytes(
  width: number,
  height: number,
  fps: number,
  quality: "standard" | "high",
  seconds: number,
): number {
  const pixels = width * height;
  const bitsPerPixel = quality === "high" ? 0.12 : 0.07;
  const videoBps = pixels * fps * bitsPerPixel;
  const audioBps = 128_000;
  return ((videoBps + audioBps) * seconds) / 8;
}

function formatBytes(bytes: number): string {
  if (bytes < 1_000_000) return `${Math.max(1, Math.round(bytes / 1000))} KB`;
  return `${(bytes / 1_000_000).toFixed(bytes < 10_000_000 ? 1 : 0)} MB`;
}

export default function ExportDialog({ open, onOpenChange }: Props) {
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

  // Mirror the run into the store so the tab's beforeunload guard can see it.
  // The dialog already refuses every dismissal route mid-render; closing the
  // whole tab was the one route it could not reach.
  useEffect(() => {
    useEditorStore.setState({ isExporting: phase === "running" });
    return () => useEditorStore.setState({ isExporting: false });
  }, [phase]);

  const durationUs = projectDurationUs(project);
  const durationSec = durationUs / 1e6;
  const totalFrames =
    phase === "running" && progress?.totalFrames
      ? progress.totalFrames
      : Math.ceil(durationUs / (1e6 / fps));

  const sizeEstimate = formatBytes(
    estimateBytes(dims.width, dims.height, fps, quality, durationSec),
  );

  const startExport = async () => {
    if (durationUs <= 0) {
      setError("Nothing to export — the timeline is empty.");
      setPhase("error");
      return;
    }
    setPhase("running");
    setProgress(null);
    const startedAtMs = performance.now();
    let stage: ExportStage = "preparing";
    exportStarted({
      ...getProjectComplexity(project),
      width: dims.width,
      height: dims.height,
      fps,
      quality,
      timeline_duration_ms: Math.round(durationUs / 1000),
    });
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
        (p) => {
          stage = p.phase;
          setProgress(p);
        },
        (label) => setFormatLabel(label),
      );
      exportCompleted({
        duration_ms: Math.round(performance.now() - startedAtMs),
        output_size_bytes: result.blob.size,
        format: result.mimeType,
        extension: result.extension,
      });
      const url = URL.createObjectURL(result.blob);
      setResultUrl(url);
      setResultExt(result.extension);
      setPhase("done");
    } catch (err) {
      if ((err as Error).name === "ExportCancelledError") {
        exportCancelled(performance.now() - startedAtMs);
        setPhase("settings");
        return;
      }
      exportFailed({
        stage,
        error_name: err instanceof Error ? err.name : undefined,
        error_message: err instanceof Error ? err.message : String(err),
        duration_ms: Math.round(performance.now() - startedAtMs),
      });
      setError(err instanceof Error ? err.message : "Export failed");
      setPhase("error");
    }
  };

  const ratio = progress ? Math.min(1, Math.max(0.02, progress.ratio)) : 0.02;

  return (
    <Dialog
      open={open}
      // A render in progress is real work: dismissing by Escape or backdrop
      // would silently throw it away, so every close route is refused until it
      // finishes or the user cancels explicitly.
      disablePointerDismissal={phase === "running"}
      onOpenChange={(next, details) => {
        if (!next && phase === "running") {
          details.cancel();
          return;
        }
        onOpenChange(next);
      }}
    >
      <DialogPopup className="max-w-[440px]" showCloseButton={phase !== "running"}>
        <div className="p-5">
          <header className="mb-5 flex items-center gap-2.5">
            <span
              className={cx(
                "flex h-8 w-8 shrink-0 items-center justify-center rounded-lg",
                phase === "done"
                  ? "bg-success-soft text-success"
                  : phase === "error"
                    ? "bg-danger-soft text-danger"
                    : "bg-surface-4 text-ink-muted",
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
              <DialogTitle className="text-sm font-semibold tracking-[-0.01em] text-ink">
                {phase === "done"
                  ? "Export complete"
                  : phase === "running"
                    ? "Rendering"
                    : phase === "error"
                      ? "Export failed"
                      : "Export video"}
              </DialogTitle>
              <DialogDescription className="truncate font-mono text-2xs text-ink-faint">
                {project.name}.{resultExt}
              </DialogDescription>
            </div>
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
                  label="Resolution"
                  options={RESOLUTIONS.map((r) => ({ value: r.id, label: r.label, sub: r.sub }))}
                  value={resolution}
                  onChange={(v) => setResolution(v as "720" | "1080")}
                />
              </section>

              <section>
                <SectionLabel>Frame rate</SectionLabel>
                <OptionGrid
                  label="Frame rate"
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
                  label="Quality"
                  options={QUALITIES.map((q) => ({ value: q.id, label: q.label, sub: q.sub }))}
                  value={quality}
                  onChange={(v) => setQuality(v as "standard" | "high")}
                />
              </section>

              {/* The consequences of the three choices above, in one line. */}
              <dl className="flex items-center justify-between rounded-lg border border-line bg-muted px-3 py-2.5 text-2xs">
                <dt className="text-ink-faint">
                  {durationSec.toFixed(1)}s · {totalFrames} frames
                </dt>
                <dd className="font-mono tabular-nums text-ink-muted">
                  ≈ {sizeEstimate}
                </dd>
              </dl>

              <Button
                variant="primary"
                size="lg"
                block
                icon={<IconExport size={15} />}
                disabled={durationUs <= 0}
                onClick={() => void startExport()}
              >
                {durationUs <= 0 ? "Timeline is empty" : "Export video"}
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
                  {progress?.phase === "preparing"
                    ? "Mixing audio…"
                    : progress?.phase === "audio"
                      ? "Encoding audio…"
                      : progress?.phase === "finalizing"
                        ? "Finalizing…"
                        : `Frame ${progress?.frameIndex ?? 0} / ${totalFrames}`}
                </span>
              </div>

              <div
                role="progressbar"
                aria-label="Export progress"
                aria-valuenow={Math.round(ratio * 100)}
                aria-valuemin={0}
                aria-valuemax={100}
                className="h-1.5 overflow-hidden rounded-full bg-surface-3"
              >
                <div
                  className="h-full rounded-full bg-primary transition-[width] duration-(--dur-2) ease-out"
                  style={{ width: `${ratio * 100}%` }}
                />
              </div>

              <div className="flex items-center justify-between text-2xs">
                <span className="text-ink-faint">Container</span>
                <span className="font-mono text-ink-muted">
                  {formatLabel || "detecting…"}
                </span>
              </div>

              <Button
                variant="danger"
                size="md"
                block
                onClick={() => exportServiceInstance.cancel()}
              >
                Cancel export
              </Button>
            </div>
          )}

          {phase === "done" && (
            <div className="space-y-4">
              <div className="flex items-center justify-between rounded-lg border border-line bg-muted px-3 py-2.5 text-2xs">
                <span className="text-ink-faint">Rendered with</span>
                <span className="font-mono text-ink">{formatLabel}</span>
              </div>
              <Button
                variant="primary"
                size="lg"
                block
                icon={<IconDownload size={16} />}
                render={
                  <a
                    href={resultUrl ?? "#"}
                    download={`${project.name.replace(/\s+/g, "-").toLowerCase()}.${resultExt}`}
                  />
                }
              >
                Download .{resultExt.toUpperCase()}
              </Button>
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
      </DialogPopup>
    </Dialog>
  );
}

function OptionGrid({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: Array<{ value: string; label: string; sub: string }>;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <div role="radiogroup" aria-label={label} className="grid grid-cols-2 gap-1.5">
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
