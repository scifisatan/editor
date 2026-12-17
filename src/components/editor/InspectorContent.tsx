"use client";

import { useEditorStore } from "@/lib/stores/editorStore";
import { findClip, projectDurationUs } from "@/lib/editor/timeline/TimelineEngine";
import { DEFAULT_TRANSFORM, type AspectRatioId } from "@/lib/editor/model/types";
import { CANVAS_PRESETS, formatTimecode } from "@/lib/editor/model/defaults";
import CaptionInspector, { CaptionGlobalStyleControls } from "./panels/CaptionInspector";
import AudioClipInspector from "./panels/AudioClipInspector";
import FilterSection from "./panels/FilterSection";
import { OverlayCard } from "./panels/OverlayEditor";
import { Button, ColorWell, Field, NumberInput, SectionLabel, cx } from "@/components/ui";
import {
  IconFilm,
  IconMegaphone,
  IconRatioLandscape,
  IconRatioPortrait,
  IconRatioSquare,
  IconReset,
  IconSpark,
  IconTrash,
  IconType,
  IconVolume,
  IconVolumeMute,
} from "@/components/icons";

const BG_SWATCHES = [
  { color: "#000000", label: "Pure black" },
  { color: "#0e0e11", label: "Obsidian" },
  { color: "#18181f", label: "Charcoal" },
  { color: "#f4f1ea", label: "Warm paper" },
  { color: "#ffffff", label: "Pure white" },
];

const ASPECT_OPTIONS: Array<{
  id: AspectRatioId;
  name: string;
  use: string;
  icon: React.ReactNode;
}> = [
  { id: "9:16", name: "9:16", use: "Vertical", icon: <IconRatioPortrait size={14} /> },
  { id: "1:1", name: "1:1", use: "Square", icon: <IconRatioSquare size={14} /> },
  { id: "16:9", name: "16:9", use: "Widescreen", icon: <IconRatioLandscape size={14} /> },
];

/** Controls for the selected clip (used in desktop Right Inspector and mobile sheet). */
export default function InspectorContent({
  showCaptionGlobals = false,
}: {
  showCaptionGlobals?: boolean;
}) {
  const project = useEditorStore((s) => s.project);
  const selectedClipId = useEditorStore((s) => s.selectedClipId);
  const trimClip = useEditorStore((s) => s.trimClip);
  const deleteClipById = useEditorStore((s) => s.deleteClipById);
  const setClipGain = useEditorStore((s) => s.setClipGain);
  const updateClipTransform = useEditorStore((s) => s.updateClipTransform);

  const found = selectedClipId ? findClip(project, selectedClipId) : null;

  if (!found) return null;

  const { clip, track } = found;
  switch (track.type) {
    case "audio":
      return <AudioClipInspector clipId={clip.id} />;
    case "caption":
      return (
        <div className="space-y-4">
          <CaptionInspector clipId={clip.id} />
          {showCaptionGlobals && (
            <section className="space-y-3 rounded-xl border border-line-subtle bg-surface-2/70 p-3.5">
              <SectionLabel>All captions style</SectionLabel>
              <CaptionGlobalStyleControls />
            </section>
          )}
        </div>
      );
    case "text":
      return (
        <OverlayCard
          clip={clip}
          title="Text overlay"
          icon={<IconType size={13} />}
          tone="var(--track-text)"
          colorMode="text"
          hideHeader={showCaptionGlobals}
        />
      );
    case "hook":
      return (
        <OverlayCard
          clip={clip}
          title="Headline"
          icon={<IconSpark size={13} />}
          tone="var(--track-hook)"
          colorMode="text"
          hideHeader={showCaptionGlobals}
        />
      );
    case "cta":
      return (
        <OverlayCard
          clip={clip}
          title="Call to action"
          icon={<IconMegaphone size={13} />}
          tone="var(--track-cta)"
          colorMode="background"
          hideHeader={showCaptionGlobals}
        />
      );
    default: {
      const asset = project.mediaAssets.find((a) => a.id === clip.assetId);
      const t = { ...DEFAULT_TRANSFORM, ...clip.transform };
      const isTransformModified =
        t.x !== 0 ||
        t.y !== 0 ||
        t.scaleX !== 1 ||
        t.scaleY !== 1 ||
        t.rotation !== 0 ||
        t.opacity !== 1;
      const gain = clip.gain ?? 1;

      return (
        <div className="space-y-4">
          {/* Clip identity & timing */}
          <section className="space-y-3.5 rounded-xl border border-line-subtle bg-surface-2/80 p-3.5">
            <header className="flex items-center gap-2.5">
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-surface-3 text-track-video">
                <IconFilm size={14} />
              </span>
              <div className="min-w-0 flex-1">
                <h3
                  className="truncate text-xs font-semibold text-ink"
                  title={asset?.name}
                >
                  {asset?.name ?? "Media clip"}
                </h3>
                <p className="font-mono text-[10px] tabular-nums text-ink-faint">
                  {asset?.type === "image"
                    ? "Still image"
                    : asset?.metadata.width
                      ? `${asset.metadata.width}×${asset.metadata.height}`
                      : "Video"}
                  {" · "}
                  {(clip.durationUs / 1e6).toFixed(2)}s
                </p>
              </div>
            </header>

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
                  min={0.1}
                  step={0.1}
                  value={+(clip.durationUs / 1e6).toFixed(2)}
                  onChange={(e) =>
                    trimClip(clip.id, {
                      newDurationUs: Math.max(100_000, Number(e.target.value) * 1e6),
                    })
                  }
                />
              </Field>
            </div>
          </section>

          {/* Transform controls */}
          <section className="space-y-3 rounded-xl border border-line-subtle bg-surface-2/80 p-3.5">
            <SectionLabel
              trailing={
                isTransformModified ? (
                  <button
                    type="button"
                    onClick={() => updateClipTransform(clip.id, { ...DEFAULT_TRANSFORM })}
                    className="flex cursor-pointer items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium text-ink-muted transition-colors hover:bg-surface-3 hover:text-ink"
                    title="Reset transform"
                  >
                    <IconReset size={11} />
                    Reset
                  </button>
                ) : null
              }
            >
              Transform
            </SectionLabel>

            <div className="space-y-2.5">
              <SliderRow
                label="Scale"
                valueText={`${Math.round(t.scaleX * 100)}%`}
                min={20}
                max={250}
                step={2}
                value={Math.round(t.scaleX * 100)}
                onChange={(v) => {
                  const scale = v / 100;
                  updateClipTransform(clip.id, { scaleX: scale, scaleY: scale });
                }}
              />
              <SliderRow
                label="Opacity"
                valueText={`${Math.round(t.opacity * 100)}%`}
                min={0}
                max={100}
                step={1}
                value={Math.round(t.opacity * 100)}
                onChange={(v) => updateClipTransform(clip.id, { opacity: v / 100 })}
              />
              <SliderRow
                label="Rotation"
                valueText={`${Math.round(t.rotation)}°`}
                min={-180}
                max={180}
                step={1}
                value={Math.round(t.rotation)}
                onChange={(v) => updateClipTransform(clip.id, { rotation: v })}
              />
              <div className="grid grid-cols-2 gap-2 pt-0.5">
                <Field label="Pos X" hint={`${Math.round(t.x * 100)}%`}>
                  <input
                    type="range"
                    min={-100}
                    max={100}
                    step={1}
                    value={Math.round(t.x * 100)}
                    onChange={(e) =>
                      updateClipTransform(clip.id, { x: Number(e.target.value) / 100 })
                    }
                    aria-label="Horizontal offset"
                    className="w-full"
                  />
                </Field>
                <Field label="Pos Y" hint={`${Math.round(t.y * 100)}%`}>
                  <input
                    type="range"
                    min={-100}
                    max={100}
                    step={1}
                    value={Math.round(t.y * 100)}
                    onChange={(e) =>
                      updateClipTransform(clip.id, { y: Number(e.target.value) / 100 })
                    }
                    aria-label="Vertical offset"
                    className="w-full"
                  />
                </Field>
              </div>
            </div>
          </section>

          {/* Audio level when the video clip carries audio */}
          {asset?.metadata.hasAudio && (
            <section className="space-y-2.5 rounded-xl border border-line-subtle bg-surface-2/80 p-3.5">
              <div className="flex items-baseline justify-between">
                <span className="text-2xs font-semibold uppercase tracking-[0.09em] text-ink-faint">
                  Audio
                </span>
                <span
                  className={cx(
                    "font-mono text-2xs tabular-nums",
                    gain === 0 ? "text-danger" : "text-ink-muted",
                  )}
                >
                  {gain === 0 ? "Muted" : `${Math.round(gain * 100)}%`}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setClipGain(clip.id, gain === 0 ? 1 : 0)}
                  aria-label={gain === 0 ? "Unmute clip" : "Mute clip"}
                  aria-pressed={gain === 0}
                  className={cx(
                    "flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-md border transition-colors",
                    gain === 0
                      ? "border-danger-line bg-danger-soft text-danger"
                      : "border-line bg-surface-3 text-ink-muted hover:text-ink",
                  )}
                >
                  {gain === 0 ? <IconVolumeMute size={14} /> : <IconVolume size={14} />}
                </button>
                <input
                  type="range"
                  min={0}
                  max={200}
                  step={5}
                  value={Math.round(gain * 100)}
                  onChange={(e) => setClipGain(clip.id, Number(e.target.value) / 100)}
                  aria-label="Clip volume"
                  className="h-6 min-w-0 flex-1"
                />
              </div>
            </section>
          )}

          {/* Color look / filter presets */}
          <section className="rounded-xl border border-line-subtle bg-surface-2/80 p-3.5">
            <FilterSection clipId={clip.id} />
          </section>

          <Button
            variant="danger"
            size="sm"
            block
            icon={<IconTrash size={13} />}
            onClick={() => deleteClipById(clip.id)}
          >
            Delete clip
          </Button>
        </div>
      );
    }
  }
}

/** Shown in the desktop Right Inspector when no clip is selected. */
export function ProjectCanvasInspector() {
  const project = useEditorStore((s) => s.project);
  const setAspectRatio = useEditorStore((s) => s.setAspectRatio);
  const setCanvasBackground = useEditorStore((s) => s.setCanvasBackground);

  const durationUs = projectDurationUs(project);
  const clipCount = project.tracks.reduce((sum, tr) => sum + tr.clips.length, 0);
  const preset = CANVAS_PRESETS[project.aspectRatio];

  return (
    <div className="space-y-4">
      {/* Canvas aspect ratio */}
      <section className="space-y-2.5 rounded-xl border border-line-subtle bg-surface-2/80 p-3.5">
        <SectionLabel
          trailing={
            <span className="font-mono text-[10px] tabular-nums text-ink-faint">
              {preset.width}×{preset.height}
            </span>
          }
        >
          Canvas format
        </SectionLabel>

        <div className="grid grid-cols-3 gap-1.5" role="radiogroup" aria-label="Canvas format">
          {ASPECT_OPTIONS.map((opt) => {
            const active = project.aspectRatio === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => setAspectRatio(opt.id)}
                className={cx(
                  "flex cursor-pointer flex-col items-center gap-1 rounded-lg border px-1.5 py-2.5 text-center transition-all duration-(--dur-1)",
                  active
                    ? "border-primary-line bg-primary-soft text-ink"
                    : "border-line-subtle bg-surface-1/80 text-ink-muted hover:border-line-strong hover:text-ink",
                )}
              >
                <span className={active ? "text-primary" : "text-ink-faint"}>{opt.icon}</span>
                <span className="font-mono text-[11px] font-semibold tabular-nums">
                  {opt.name}
                </span>
                <span className="max-w-full truncate text-[9.5px] text-ink-faint">{opt.use}</span>
              </button>
            );
          })}
        </div>
      </section>

      {/* Backdrop fill — presets row + full-width custom color picker so nothing ever clips */}
      <section className="space-y-2.5 rounded-xl border border-line-subtle bg-surface-2/80 p-3.5">
        <SectionLabel
          trailing={
            <span className="font-mono text-[10px] uppercase tabular-nums text-ink-faint">
              {project.canvas.backgroundColor}
            </span>
          }
        >
          Canvas backdrop
        </SectionLabel>
        <div className="grid grid-cols-5 gap-2">
          {BG_SWATCHES.map((s) => {
            const active =
              project.canvas.backgroundColor.toLowerCase() === s.color.toLowerCase();
            return (
              <button
                key={s.color}
                type="button"
                title={s.label}
                aria-label={`Set backdrop to ${s.label}`}
                aria-pressed={active}
                onClick={() => setCanvasBackground(s.color)}
                className={cx(
                  "h-7 w-full cursor-pointer rounded-md border transition-transform hover:scale-105",
                  active
                    ? "border-primary ring-2 ring-primary/40"
                    : "border-line-strong",
                )}
                style={{ backgroundColor: s.color }}
              />
            );
          })}
        </div>
        <ColorWell
          label="Custom color"
          value={project.canvas.backgroundColor}
          onChange={(color) => setCanvasBackground(color)}
        />
      </section>

      {/* Compact sequence summary — no bulky nested card-in-card tiles */}
      <section className="rounded-xl border border-line-subtle bg-surface-2/60 px-3.5 py-2.5">
        <dl className="divide-y divide-line-subtle text-xs">
          <div className="flex items-center justify-between py-1.5">
            <dt className="text-ink-faint">Duration</dt>
            <dd className="font-mono tabular-nums text-ink">
              {durationUs > 0 ? formatTimecode(durationUs, false) : "0:00"}
            </dd>
          </div>
          <div className="flex items-center justify-between py-1.5">
            <dt className="text-ink-faint">Frame rate</dt>
            <dd className="font-mono tabular-nums text-ink">{project.canvas.fps} fps</dd>
          </div>
          <div className="flex items-center justify-between py-1.5">
            <dt className="text-ink-faint">Timeline</dt>
            <dd className="font-mono tabular-nums text-ink">
              {clipCount} {clipCount === 1 ? "clip" : "clips"} · {project.mediaAssets.length}{" "}
              {project.mediaAssets.length === 1 ? "file" : "files"}
            </dd>
          </div>
        </dl>
      </section>
    </div>
  );
}

function SliderRow({
  label,
  valueText,
  min,
  max,
  step,
  value,
  onChange,
}: {
  label: string;
  valueText: string;
  min: number;
  max: number;
  step: number;
  value: number;
  onChange: (value: number) => void;
}) {
  return (
    <div className="space-y-1">
      <div className="flex items-baseline justify-between">
        <span className="text-2xs font-medium text-ink-muted">{label}</span>
        <span className="font-mono text-2xs tabular-nums text-ink-faint">{valueText}</span>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        aria-label={label}
        className="w-full"
      />
    </div>
  );
}
