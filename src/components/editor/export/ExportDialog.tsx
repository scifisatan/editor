"use client";

import { useEffect, useMemo, useState } from "react";
import type { EditorProject } from "@/lib/editor/model/types";
import { useEditorStore, getFileForAsset, exportServiceInstance } from "@/lib/stores/exportBridge";
import type { ExportProgress } from "@/lib/media/export/ExportService";
import { countSampleCaptions, projectDurationUs } from "@/lib/editor/timeline/TimelineEngine";
import { CANVAS_PRESETS } from "@/lib/editor/model/defaults";
import { exportCancelled, exportCompleted, exportFailed, exportStarted, getProjectComplexity, type ExportStage } from "@/lib/telemetry";
import { Button, ChoiceCard, Dialog, DialogDescription, DialogPopup, DialogTitle, Notice, SectionLabel, cx } from "@/components/ui";
import { IconAlert, IconCheck, IconDownload, IconExport } from "@/components/icons";

const OPTS = {
  res: [{ value: "720", label: "720p", sub: "Fast" }, { value: "1080", label: "1080p", sub: "Sharp" }],
  fps: [{ value: "30", label: "30 FPS", sub: "Standard" }, { value: "60", label: "60 FPS", sub: "Smooth" }],
  qual: [{ value: "standard", label: "Standard", sub: "Smaller file" }, { value: "high", label: "High", sub: "Best detail" }],
} as const;

const fmtBytes = (b: number) => (b < 1e6 ? `${Math.max(1, Math.round(b / 1000))} KB` : `${(b / 1e6).toFixed(b < 1e7 ? 1 : 0)} MB`);

function OptionGrid({ label, options, value, onChange }: { label: string; options: ReadonlyArray<{ value: string; label: string; sub: string }>; value: string; onChange: (v: string) => void }) {
  return (
    <div role="radiogroup" aria-label={label} className="grid grid-cols-2 gap-1.5">
      {options.map((o) => (
        <ChoiceCard key={o.value} selected={value === o.value} onClick={() => onChange(o.value)} className="text-left">
          <span className="block text-xs font-semibold text-ink">{o.label}</span>
          <span className="mt-0.5 block text-2xs font-normal text-ink-faint">{o.sub}</span>
        </ChoiceCard>
      ))}
    </div>
  );
}

export default function ExportDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const project = useEditorStore((s) => s.project);
  const baseDim = CANVAS_PRESETS[project.aspectRatio];
  const [resolution, setResolution] = useState<"720" | "1080">("1080");
  const [fps, setFps] = useState<30 | 60>(30);
  const [quality, setQuality] = useState<"standard" | "high">("high");
  const [storedPhase, setPhase] = useState<"settings" | "running" | "done" | "error">("settings");
  /** The exact project the finished file was rendered from. */
  const [renderedFrom, setRenderedFrom] = useState<EditorProject | null>(null);
  // This dialog stays mounted between openings. A finished render survives a
  // close (it may have taken minutes), but only while it still matches the
  // timeline — otherwise "Export complete" would hand out the old cut.
  const phase = storedPhase === "done" && renderedFrom !== project ? "settings" : storedPhase;
  const [progress, setProgress] = useState<ExportProgress | null>(null);
  const [formatLabel, setFormatLabel] = useState("");
  const [result, setResult] = useState<{ url: string; bytes: number } | null>(null);
  const [resultExt, setResultExt] = useState("mp4");
  const [error, setError] = useState<string | null>(null);

  const dims = useMemo(() => {
    const scale = Number(resolution) / Math.min(baseDim.width, baseDim.height);
    return { width: Math.round((baseDim.width * scale) / 2) * 2, height: Math.round((baseDim.height * scale) / 2) * 2 };
  }, [baseDim, resolution]);

  useEffect(() => () => exportServiceInstance.terminate(), []);
  // Each finished file is held in memory until its URL is revoked.
  useEffect(() => {
    if (!result) return;
    return () => URL.revokeObjectURL(result.url);
  }, [result]);
  useEffect(() => {
    useEditorStore.setState({ isExporting: phase === "running" });
    return () => useEditorStore.setState({ isExporting: false });
  }, [phase]);

  const durationUs = projectDurationUs(project);
  const durationSec = durationUs / 1e6;
  const totalFrames = phase === "running" && progress?.totalFrames ? progress.totalFrames : Math.ceil(durationUs / (1e6 / fps));
  const estSize = fmtBytes(((dims.width * dims.height * fps * (quality === "high" ? 0.12 : 0.07) + 128_000) * durationSec) / 8);

  const startExport = async () => {
    if (durationUs <= 0) { setError("Nothing to export — the timeline is empty."); setPhase("error"); return; }
    setPhase("running"); setProgress(null); setFormatLabel(""); setResult(null);
    const t0 = performance.now();
    let stage: ExportStage = "preparing";
    exportStarted({ ...getProjectComplexity(project), width: dims.width, height: dims.height, fps, quality, timeline_duration_ms: Math.round(durationUs / 1000) });
    try {
      const files: Record<string, File> = {};
      for (const a of project.mediaAssets) { const f = getFileForAsset(a.id); if (f) files[a.id] = f; }
      const output = await exportServiceInstance.run(project, files, { width: dims.width, height: dims.height, fps, quality }, (p) => { stage = p.phase; setProgress(p); }, setFormatLabel);
      exportCompleted({ duration_ms: Math.round(performance.now() - t0), output_size_bytes: output.blob.size, format: output.mimeType, extension: output.extension });
      setResult({ url: URL.createObjectURL(output.blob), bytes: output.blob.size });
      setResultExt(output.extension);
      setRenderedFrom(project);
      setPhase("done");
    } catch (err) {
      if ((err as Error).name === "ExportCancelledError") { exportCancelled(performance.now() - t0); setPhase("settings"); return; }
      exportFailed({ stage, error_name: err instanceof Error ? err.name : undefined, error_message: err instanceof Error ? err.message : String(err), duration_ms: Math.round(performance.now() - t0) });
      setError(err instanceof Error ? err.message : "Export failed");
      setPhase("error");
    }
  };

  const ratio = progress ? Math.min(1, Math.max(0.02, progress.ratio)) : 0.02;
  const sampleCaptions = countSampleCaptions(project);
  const missingAssetIds = useEditorStore((s) => s.missingAssetIds);
  const missingClips = project.tracks.reduce((n, t) => n + t.clips.filter((c) => c.assetId && missingAssetIds.includes(c.assetId)).length, 0);
  const titles = { settings: "Export video", running: "Rendering", done: "Export complete", error: "Export failed" };

  return (
    <Dialog open={open} disablePointerDismissal={phase === "running"} onOpenChange={(next, details) => { if (!next && phase === "running") { details.cancel(); return; } if (!next && storedPhase === "error") setPhase("settings"); onOpenChange(next); }}>
      <DialogPopup className="max-w-[440px]" showCloseButton={phase !== "running"}>
        <div className="p-5">
          <header className="mb-5 flex items-center gap-2.5">
            <span className={cx("flex h-8 w-8 shrink-0 items-center justify-center rounded-lg", phase === "done" ? "bg-success-soft text-success" : phase === "error" ? "bg-danger-soft text-danger" : "bg-surface-4 text-ink-muted")}>
              {phase === "done" ? <IconCheck size={16} /> : phase === "error" ? <IconAlert size={16} /> : <IconExport size={16} />}
            </span>
            <div className="min-w-0 flex-1">
              <DialogTitle className="text-sm font-semibold tracking-[-0.01em] text-ink">{titles[phase]}</DialogTitle>
              <DialogDescription className="truncate font-mono text-2xs text-ink-faint">{project.name}.{resultExt}</DialogDescription>
            </div>
          </header>

          {phase === "settings" && (
            <div className="space-y-4">
              <section>
                <SectionLabel trailing={<span className="font-mono text-2xs tabular-nums text-ink-faint">{dims.width}×{dims.height}</span>}>Resolution</SectionLabel>
                <OptionGrid label="Resolution" options={OPTS.res} value={resolution} onChange={(v) => setResolution(v as "720" | "1080")} />
              </section>
              <section>
                <SectionLabel>Frame rate</SectionLabel>
                <OptionGrid label="Frame rate" options={OPTS.fps} value={String(fps)} onChange={(v) => setFps(Number(v) as 30 | 60)} />
              </section>
              <section>
                <SectionLabel>Quality</SectionLabel>
                <OptionGrid label="Quality" options={OPTS.qual} value={quality} onChange={(v) => setQuality(v as "standard" | "high")} />
              </section>
              <dl className="flex items-center justify-between rounded-lg border border-line bg-muted px-3 py-2.5 text-2xs">
                <dt className="text-ink-faint">{durationSec.toFixed(1)}s · {totalFrames} frames</dt>
                <dd className="font-mono tabular-nums text-ink-muted">≈ {estSize}</dd>
              </dl>
              {missingClips > 0 && (
                <Notice tone="danger" icon={<IconAlert size={13} />}>
                  {missingClips === 1 ? "1 clip has" : `${missingClips} clips have`} no source file and will be blank and silent in this video. Import the file again to replace {missingClips === 1 ? "it" : "them"}.
                </Notice>
              )}
              {sampleCaptions > 0 && (
                <Notice tone="warn" icon={<IconAlert size={13} />}>
                  {sampleCaptions === 1 ? "1 caption is" : `${sampleCaptions} captions are`} still placeholder text and will appear in this video.
                </Notice>
              )}
              <Button variant="primary" size="lg" block icon={<IconExport size={15} />} disabled={durationUs <= 0} onClick={() => void startExport()}>
                {durationUs <= 0 ? "Timeline is empty" : "Export video"}
              </Button>
            </div>
          )}

          {phase === "running" && (
            <div className="space-y-4">
              <div className="flex items-baseline justify-between">
                <span className="font-mono text-2xl font-semibold tabular-nums text-ink">{Math.round(ratio * 100)}<span className="text-base text-ink-faint">%</span></span>
                <span className="text-2xs text-ink-muted">
                  {progress?.phase === "preparing" ? "Mixing audio…" : progress?.phase === "audio" ? "Encoding audio…" : progress?.phase === "finalizing" ? "Finalizing…" : `Frame ${progress?.frameIndex ?? 0} / ${totalFrames}`}
                </span>
              </div>
              <div role="progressbar" aria-label="Export progress" aria-valuenow={Math.round(ratio * 100)} aria-valuemin={0} aria-valuemax={100} className="h-1.5 overflow-hidden rounded-full bg-surface-3">
                <div className="h-full rounded-full bg-primary transition-[width] duration-(--dur-2) ease-out" style={{ width: `${ratio * 100}%` }} />
              </div>
              <div className="flex items-center justify-between text-2xs">
                <span className="text-ink-faint">Container</span>
                <span className="font-mono text-ink-muted">{formatLabel || "detecting…"}</span>
              </div>
              <Button variant="danger" size="md" block onClick={() => exportServiceInstance.cancel()}>Cancel export</Button>
            </div>
          )}

          {phase === "done" && (
            <div className="space-y-4">
              <div className="flex items-center justify-between rounded-lg border border-line bg-muted px-3 py-2.5 text-2xs">
                <span className="text-ink-faint">{result ? fmtBytes(result.bytes) : ""}</span><span className="font-mono text-ink">{formatLabel}</span>
              </div>
              <Button variant="primary" size="lg" block icon={<IconDownload size={16} />} render={<a href={result?.url ?? "#"} download={`${project.name.replace(/\s+/g, "-").toLowerCase()}.${resultExt}`} />}>
                Download .{resultExt.toUpperCase()}
              </Button>
              <Button size="md" block onClick={() => setPhase("settings")}>Export with different settings</Button>
            </div>
          )}

          {phase === "error" && (
            <div className="space-y-4">
              <Notice tone="danger" icon={<IconAlert size={13} />}>{error}</Notice>
              <Button size="md" block onClick={() => setPhase("settings")}>Back to settings</Button>
            </div>
          )}
        </div>
      </DialogPopup>
    </Dialog>
  );
}
