"use client";

import { useState } from "react";
import { useEditorStore } from "@/lib/stores/editorStore";
import { findClip, projectDurationUs } from "@/lib/editor/timeline/TimelineEngine";
import { DEFAULT_TRANSFORM, type AspectRatioId, type TimelineClip } from "@/lib/editor/model/types";
import { CANVAS_PRESETS, formatTimecode } from "@/lib/editor/model/defaults";
import CaptionInspector, { CaptionGlobalStyleControls } from "./panels/CaptionInspector";
import FilterSection from "./panels/FilterSection";
import { OverlayCard } from "./panels/OverlayEditor";
import { Button, ColorWell, Field, NumberInput, SectionLabel, Tooltip, cx } from "@/components/ui";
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

/** Shared start + duration editor: commits on blur/Enter; Start moves the clip without reslicing media. */
export function ClipTimingFields({ clip, fps = 30, minDurUs = 100_000 }: { clip: TimelineClip; fps?: number; minDurUs?: number }) {
  const moveClip = useEditorStore((s) => s.moveClip);
  const trimClip = useEditorStore((s) => s.trimClip);
  const [draft, setDraft] = useState<{ id: string; start: string; dur: string } | null>(null);
  const active = draft?.id === clip.id ? draft : null;
  const step = +(1 / (fps || 30)).toFixed(3);
  const startStr = String(+(clip.startUs / 1e6).toFixed(3));
  const durStr = String(+(clip.durationUs / 1e6).toFixed(3));

  // Blur also fires on simply tabbing through. The fields show rounded seconds,
  // so committing an untouched one nudged the clip and cost an undo step; an
  // emptied one read as 0 and sent the clip to the start.
  const edited = (val: string, shown: string) => val.trim() !== "" && val !== shown && Number.isFinite(Number(val));
  const commitStart = (val: string) => {
    setDraft(null);
    const sec = Number(val);
    if (edited(val, startStr)) moveClip(clip.id, Math.max(0, Math.round(sec * 1e6)));
  };
  const commitDur = (val: string) => {
    setDraft(null);
    const sec = Number(val);
    if (edited(val, durStr)) trimClip(clip.id, { newDurationUs: Math.max(minDurUs, Math.round(sec * 1e6)) });
  };

  return (
    <div className="grid grid-cols-2 gap-2">
      <Field label="Start" hint="s">
        <NumberInput
          min={0}
          step={step}
          value={active?.start ?? startStr}
          onChange={(e) => setDraft({ id: clip.id, start: e.target.value, dur: active?.dur ?? durStr })}
          onBlur={(e) => commitStart(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }}
        />
      </Field>
      <Field label="Duration" hint="s">
        <NumberInput
          min={step}
          step={step}
          value={active?.dur ?? durStr}
          onChange={(e) => setDraft({ id: clip.id, start: active?.start ?? startStr, dur: e.target.value })}
          onBlur={(e) => commitDur(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }}
        />
      </Field>
    </div>
  );
}

/** Shared volume slider + reversible mute toggle for audio & video clips (desktop + mobile). */
export function ClipVolumeControl({ clipId, gain = 1, showReset = false }: { clipId: string; gain?: number; showReset?: boolean }) {
  const setClipGain = useEditorStore((s) => s.setClipGain);
  const [preMute, setPreMute] = useState(1);
  const muted = gain === 0;
  return (
    <div className="space-y-1.5">
      <div className="flex items-baseline justify-between">
        <span className="text-2xs font-medium uppercase tracking-[0.07em] text-ink-faint">Volume</span>
        <span className={cx("font-mono text-2xs tabular-nums", muted ? "text-danger" : gain > 1 ? "text-warn" : "text-ink-muted")}>
          {muted ? "muted" : `${Math.round(gain * 100)}%`}
        </span>
      </div>
      <div className="flex items-center gap-2">
        <Tooltip label={muted ? "Unmute" : "Mute"} side="top">
          <button
            type="button"
            onClick={() => { if (muted) setClipGain(clipId, preMute || 1); else { setPreMute(gain); setClipGain(clipId, 0); } }}
            aria-label={muted ? "Unmute clip" : "Mute clip"}
            aria-pressed={muted}
            className={cx(
              "flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-md border transition-colors",
              muted ? "border-danger-line bg-danger-soft text-danger" : "border-line bg-surface-3 text-ink-muted hover:text-ink",
            )}
          >
            {muted ? <IconVolumeMute size={14} /> : <IconVolume size={14} />}
          </button>
        </Tooltip>
        <input
          type="range"
          min={0}
          max={200}
          step={1}
          value={Math.round(gain * 100)}
          onChange={(e) => setClipGain(clipId, Number(e.target.value) / 100)}
          aria-label="Clip volume"
          className="w-full min-w-0 flex-1"
        />
      </div>
      {showReset && gain !== 1 && (
        <button
          type="button"
          onClick={() => setClipGain(clipId, 1)}
          className="ml-10 block cursor-pointer text-[10px] text-ink-faint transition-colors hover:text-ink-muted"
          title="Reset to unity gain"
        >
          reset to 100%
        </button>
      )}
    </div>
  );
}

/** Controls for the selected clip (used in desktop Right Inspector and mobile sheet). */
export default function InspectorContent({
  showCaptionGlobals = false,
  hideOverlayHeader = false,
}: {
  showCaptionGlobals?: boolean;
  hideOverlayHeader?: boolean;
}) {
  const project = useEditorStore((s) => s.project);
  const selectedClipId = useEditorStore((s) => s.selectedClipId);
  const deleteClipById = useEditorStore((s) => s.deleteClipById);
  const updateClipTransform = useEditorStore((s) => s.updateClipTransform);

  const found = selectedClipId ? findClip(project, selectedClipId) : null;
  if (!found) return null;

  const { clip, track } = found;
  switch (track.type) {
    case "audio": {
      const asset = project.mediaAssets.find((a) => a.id === clip.assetId);
      return (
        <section className="space-y-3.5 rounded-xl border border-line-subtle bg-surface-2/80 p-3.5">
          <header className="flex items-center gap-2">
            <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-surface-3 text-track-audio">
              <IconVolume size={13} />
            </span>
            <h3 className="min-w-0 flex-1 truncate text-xs font-semibold text-ink" title={asset?.name}>
              {asset?.name ?? "Audio clip"}
            </h3>
            <span className="font-mono text-2xs tabular-nums text-ink-faint">
              {formatTimecode(clip.durationUs, false)}
            </span>
          </header>
          <ClipVolumeControl clipId={clip.id} gain={clip.gain ?? 1} showReset />
          <ClipTimingFields clip={clip} fps={project.canvas.fps} />
          <Button variant="danger" size="sm" block icon={<IconTrash size={13} />} onClick={() => deleteClipById(clip.id)}>
            Remove from timeline
          </Button>
        </section>
      );
    }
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
        <OverlayCard clip={clip} title="Text overlay" icon={<IconType size={13} />} tone="var(--track-text)" colorMode="text" hideHeader={hideOverlayHeader} />
      );
    case "hook":
      return (
        <OverlayCard clip={clip} title="Headline" icon={<IconSpark size={13} />} tone="var(--track-hook)" colorMode="text" hideHeader={hideOverlayHeader} />
      );
    case "cta":
      return (
        <OverlayCard clip={clip} title="Call to action" icon={<IconMegaphone size={13} />} tone="var(--track-cta)" colorMode="background" hideHeader={hideOverlayHeader} />
      );
    default: {
      const asset = project.mediaAssets.find((a) => a.id === clip.assetId);
      const t = { ...DEFAULT_TRANSFORM, ...clip.transform };
      const isTransformModified =
        t.x !== 0 || t.y !== 0 || t.scaleX !== 1 || t.scaleY !== 1 || t.rotation !== 0 || t.opacity !== 1;

      return (
        <div className="space-y-4">
          {/* Clip identity & timing */}
          <section className="space-y-3.5 rounded-xl border border-line-subtle bg-surface-2/80 p-3.5">
            <header className="flex items-center gap-2.5">
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-surface-3 text-track-video">
                <IconFilm size={14} />
              </span>
              <div className="min-w-0 flex-1">
                <h3 className="truncate text-xs font-semibold text-ink" title={asset?.name}>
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
            <ClipTimingFields clip={clip} fps={project.canvas.fps} />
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
                min={20} max={250} step={2}
                value={Math.round(t.scaleX * 100)}
                onChange={(v) => { const scale = v / 100; updateClipTransform(clip.id, { scaleX: scale, scaleY: scale }); }}
              />
              <SliderRow
                label="Opacity"
                valueText={`${Math.round(t.opacity * 100)}%`}
                min={0} max={100} step={1}
                value={Math.round(t.opacity * 100)}
                onChange={(v) => updateClipTransform(clip.id, { opacity: v / 100 })}
              />
              <SliderRow
                label="Rotation"
                valueText={`${Math.round(t.rotation)}°`}
                min={-180} max={180} step={1}
                value={Math.round(t.rotation)}
                onChange={(v) => updateClipTransform(clip.id, { rotation: v })}
              />
              <div className="grid grid-cols-2 gap-2 pt-0.5">
                <Field label="Pos X" hint={`${Math.round(t.x * 100)}%`}>
                  <input type="range" min={-100} max={100} step={1} value={Math.round(t.x * 100)} onChange={(e) => updateClipTransform(clip.id, { x: Number(e.target.value) / 100 })} aria-label="Horizontal offset" className="w-full" />
                </Field>
                <Field label="Pos Y" hint={`${Math.round(t.y * 100)}%`}>
                  <input type="range" min={-100} max={100} step={1} value={Math.round(t.y * 100)} onChange={(e) => updateClipTransform(clip.id, { y: Number(e.target.value) / 100 })} aria-label="Vertical offset" className="w-full" />
                </Field>
              </div>
            </div>
          </section>

          {asset?.metadata.hasAudio && (
            <section className="rounded-xl border border-line-subtle bg-surface-2/80 p-3.5">
              <ClipVolumeControl clipId={clip.id} gain={clip.gain ?? 1} />
            </section>
          )}

          <section className="rounded-xl border border-line-subtle bg-surface-2/80 p-3.5">
            <FilterSection clipId={clip.id} />
          </section>

          <Button variant="danger" size="sm" block icon={<IconTrash size={13} />} onClick={() => deleteClipById(clip.id)}>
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
      <section className="space-y-2.5 rounded-xl border border-line-subtle bg-surface-2/80 p-3.5">
        <SectionLabel trailing={<span className="font-mono text-[10px] tabular-nums text-ink-faint">{preset.width}×{preset.height}</span>}>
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
                  active ? "border-primary-line bg-primary-soft text-ink" : "border-line-subtle bg-surface-1/80 text-ink-muted hover:border-line-strong hover:text-ink",
                )}
              >
                <span className={active ? "text-primary" : "text-ink-faint"}>{opt.icon}</span>
                <span className="font-mono text-[11px] font-semibold tabular-nums">{opt.name}</span>
                <span className="max-w-full truncate text-[9.5px] text-ink-faint">{opt.use}</span>
              </button>
            );
          })}
        </div>
      </section>

      <section className="space-y-2.5 rounded-xl border border-line-subtle bg-surface-2/80 p-3.5">
        <SectionLabel trailing={<span className="font-mono text-[10px] uppercase tabular-nums text-ink-faint">{project.canvas.backgroundColor}</span>}>
          Canvas backdrop
        </SectionLabel>
        <div className="grid grid-cols-5 gap-2">
          {BG_SWATCHES.map((s) => {
            const active = project.canvas.backgroundColor.toLowerCase() === s.color.toLowerCase();
            return (
              <button
                key={s.color}
                type="button"
                title={s.label}
                aria-label={`Set backdrop to ${s.label}`}
                aria-pressed={active}
                onClick={() => setCanvasBackground(s.color)}
                className={cx("h-7 w-full cursor-pointer rounded-md border transition-transform hover:scale-105", active ? "border-primary ring-2 ring-primary/40" : "border-line-strong")}
                style={{ backgroundColor: s.color }}
              />
            );
          })}
        </div>
        <ColorWell label="Custom color" value={project.canvas.backgroundColor} onChange={(color) => setCanvasBackground(color)} />
      </section>

      <section className="rounded-xl border border-line-subtle bg-surface-2/60 px-3.5 py-2.5">
        <dl className="divide-y divide-line-subtle text-xs">
          <div className="flex items-center justify-between py-1.5">
            <dt className="text-ink-faint">Duration</dt>
            <dd className="font-mono tabular-nums text-ink">{durationUs > 0 ? formatTimecode(durationUs, false) : "0:00"}</dd>
          </div>
          <div className="flex items-center justify-between py-1.5">
            <dt className="text-ink-faint">Frame rate</dt>
            <dd className="font-mono tabular-nums text-ink">{project.canvas.fps} fps</dd>
          </div>
          <div className="flex items-center justify-between py-1.5">
            <dt className="text-ink-faint">Timeline</dt>
            <dd className="font-mono tabular-nums text-ink">
              {clipCount} {clipCount === 1 ? "clip" : "clips"} · {project.mediaAssets.length} {project.mediaAssets.length === 1 ? "file" : "files"}
            </dd>
          </div>
        </dl>
      </section>
    </div>
  );
}

function SliderRow({ label, valueText, min, max, step, value, onChange }: {
  label: string; valueText: string; min: number; max: number; step: number; value: number; onChange: (value: number) => void;
}) {
  return (
    <div className="space-y-1">
      <div className="flex items-baseline justify-between">
        <span className="text-2xs font-medium text-ink-muted">{label}</span>
        <span className="font-mono text-2xs tabular-nums text-ink-faint">{valueText}</span>
      </div>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} aria-label={label} className="w-full" />
    </div>
  );
}
