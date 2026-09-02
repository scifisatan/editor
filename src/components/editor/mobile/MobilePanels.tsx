"use client";

import { useState } from "react";
import { useEditorStore } from "@/lib/stores/editorStore";
import { findClip } from "@/lib/editor/timeline/TimelineEngine";
import type { AspectRatioId } from "@/lib/editor/model/types";
import { FILTER_PRESETS } from "@/lib/render/filterPresets";
import { Button, Field, NumberInput, Slider, cx } from "@/components/ui";
import {
  IconRatioLandscape,
  IconRatioPortrait,
  IconRatioSquare,
  IconTrash,
  IconVolume,
  IconVolumeMute,
} from "@/components/icons";

/**
 * MobileFilterPanel — Filter presets with strength slider for selected clip
 */
export function MobileFilterPanel() {
  const project = useEditorStore((s) => s.project);
  const selectedClipId = useEditorStore((s) => s.selectedClipId);
  const setClipFilterPreset = useEditorStore((s) => s.setClipFilterPreset);
  const setClipFilterIntensity = useEditorStore((s) => s.setClipFilterIntensity);

  const found = selectedClipId ? findClip(project, selectedClipId) : null;
  if (!found || found.track.type !== "video" || !found.clip.assetId) {
    return (
      <div className="py-6 text-center text-xs text-ink-muted">
        Select a video clip to apply filters.
      </div>
    );
  }

  const { clip } = found;
  const activeId = clip.filterId ?? "none";
  const intensity = clip.filterIntensity ?? 1;

  return (
    <div className="space-y-4 py-1">
      <div className="grid grid-cols-4 gap-2">
        {FILTER_PRESETS.map((preset) => {
          const active = activeId === preset.id;
          return (
            <button
              key={preset.id}
              onClick={() =>
                setClipFilterPreset(
                  clip.id,
                  preset.id,
                  preset.id === "none" ? undefined : intensity,
                )
              }
              className={cx(
                "flex flex-col items-center justify-center rounded-xl p-2.5 text-center transition-all",
                "border cursor-pointer",
                active
                  ? "border-primary bg-primary/20 text-ink ring-1 ring-primary font-semibold"
                  : "border-line-subtle bg-surface-2 text-ink-muted hover:text-ink active:bg-surface-3",
              )}
            >
              <span className="text-xs">{preset.name}</span>
            </button>
          );
        })}
      </div>

      {activeId !== "none" && (
        <div className="rounded-xl border border-line bg-surface-2 p-3 space-y-2">
          <div className="flex items-center justify-between text-2xs font-medium">
            <span className="text-ink-muted">Filter Strength</span>
            <span className="font-mono tabular-nums text-primary font-semibold">
              {Math.round(intensity * 100)}%
            </span>
          </div>
          <Slider
            aria-label="Filter strength"
            min={0}
            max={1}
            step={0.05}
            value={[intensity]}
            onValueChange={(v) =>
              setClipFilterIntensity(clip.id, Array.isArray(v) ? v[0] : v)
            }
          />
        </div>
      )}
    </div>
  );
}

/**
 * MobileVolumePanel — Volume level slider and mute toggle
 */
export function MobileVolumePanel() {
  const project = useEditorStore((s) => s.project);
  const selectedClipId = useEditorStore((s) => s.selectedClipId);
  const setClipGain = useEditorStore((s) => s.setClipGain);

  const found = selectedClipId ? findClip(project, selectedClipId) : null;
  if (!found) {
    return (
      <div className="py-6 text-center text-xs text-ink-muted">
        Select an audio or video clip to adjust volume.
      </div>
    );
  }

  const { clip } = found;
  const gain = clip.gain ?? 1;
  const muted = gain === 0;

  return (
    <div className="space-y-4 py-1">
      <div className="rounded-xl border border-line bg-surface-2 p-4 space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <button
              onClick={() => setClipGain(clip.id, muted ? 1 : 0)}
              className={cx(
                "flex h-9 w-9 items-center justify-center rounded-lg border transition-colors",
                muted
                  ? "border-danger-line bg-danger-soft text-danger"
                  : "border-line bg-surface-3 text-ink-muted",
              )}
              aria-label={muted ? "Unmute" : "Mute"}
            >
              {muted ? <IconVolumeMute size={18} /> : <IconVolume size={18} />}
            </button>
            <div>
              <p className="text-xs font-semibold text-ink">
                {muted ? "Muted" : "Clip Volume"}
              </p>
              <p className="text-2xs text-ink-faint">
                {muted ? "Tap icon to unmute" : "Default unity is 100%"}
              </p>
            </div>
          </div>
          <span className="font-mono text-sm font-semibold tabular-nums text-primary">
            {muted ? "0%" : `${Math.round(gain * 100)}%`}
          </span>
        </div>

        <input
          type="range"
          min={0}
          max={200}
          step={1}
          value={Math.round(gain * 100)}
          onChange={(e) => setClipGain(clip.id, Number(e.target.value) / 100)}
          className="w-full h-3 cursor-pointer"
          aria-label="Volume slider"
        />

        <div className="flex items-center justify-between text-2xs text-ink-faint">
          <span>0%</span>
          <button
            onClick={() => setClipGain(clip.id, 1)}
            className="rounded bg-surface-3 px-2 py-0.5 font-mono text-[10px] text-ink-muted hover:text-ink active:bg-surface-4"
          >
            Reset to 100%
          </button>
          <span>200%</span>
        </div>
      </div>
    </div>
  );
}

/**
 * MobileTimingPanel — Start time & duration numerical editor
 */
export function MobileTimingPanel() {
  const project = useEditorStore((s) => s.project);
  const selectedClipId = useEditorStore((s) => s.selectedClipId);
  const moveClip = useEditorStore((s) => s.moveClip);
  const trimClip = useEditorStore((s) => s.trimClip);
  const deleteClipById = useEditorStore((s) => s.deleteClipById);

  const found = selectedClipId ? findClip(project, selectedClipId) : null;
  const clip = found?.clip ?? null;

  /**
   * Committed on blur or Enter, never per keystroke.
   *
   * These fields used to fire a command on every `onChange`, so typing "12"
   * committed at "1" first. Combined with the bug below that meant the
   * intermediate keystroke consumed source media before the real value
   * arrived. Draft state also lets a field be emptied while being retyped.
   */
  const [draft, setDraft] = useState<
    { clipId: string; start: string; duration: string } | null
  >(null);
  // Keyed by clip id so selecting a different clip invalidates it for free —
  // no effect, and no window where the field shows another clip's number.
  const active = draft && draft.clipId === selectedClipId ? draft : null;

  if (!clip) {
    return (
      <div className="py-6 text-center text-xs text-ink-muted">
        Select a clip to edit timing.
      </div>
    );
  }

  // One frame is the smallest step that means anything on a timeline; 0.1s was
  // three frames at 30fps, so the field could not express a real cut point.
  const fps = project.canvas.fps || 30;
  const frameSec = 1 / fps;
  const startSec = +(clip.startUs / 1e6).toFixed(3);
  const durationSec = +(clip.durationUs / 1e6).toFixed(3);

  const commitStart = (value: string) => {
    setDraft(null);
    const seconds = Number(value);
    if (!Number.isFinite(seconds)) return;
    // moveClip, NOT trimClip. Passing newStartUs to trimClip is a HEAD TRIM:
    // it advances sourceStartUs, so the clip kept its length but played
    // different footage -- a reslice, from a field labelled "Start position".
    moveClip(clip.id, Math.max(0, Math.round(seconds * 1e6)));
  };

  const commitDuration = (value: string) => {
    setDraft(null);
    const seconds = Number(value);
    if (!Number.isFinite(seconds)) return;
    trimClip(clip.id, { newDurationUs: Math.max(100_000, Math.round(seconds * 1e6)) });
  };

  return (
    <div className="space-y-4 py-1">
      <div className="grid grid-cols-2 gap-3">
        <Field label="Start position" hint={`sec · ${fps}fps`}>
          <NumberInput
            min={0}
            step={frameSec}
            value={active?.start ?? String(startSec)}
            onChange={(e) =>
              setDraft({
                clipId: clip.id,
                start: e.target.value,
                duration: active?.duration ?? String(durationSec),
              })
            }
            onBlur={(e) => commitStart(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") e.currentTarget.blur();
            }}
          />
        </Field>

        <Field label="Clip duration" hint={`sec · ${fps}fps`}>
          <NumberInput
            min={frameSec}
            step={frameSec}
            value={active?.duration ?? String(durationSec)}
            onChange={(e) =>
              setDraft({
                clipId: clip.id,
                start: active?.start ?? String(startSec),
                duration: e.target.value,
              })
            }
            onBlur={(e) => commitDuration(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") e.currentTarget.blur();
            }}
          />
        </Field>
      </div>

      <Button
        variant="danger"
        size="md"
        block
        icon={<IconTrash size={14} />}
        onClick={() => deleteClipById(clip.id)}
      >
        Delete clip
      </Button>
    </div>
  );
}

/**
 * MobileAspectPanel — Canvas Aspect Ratio selector with card visuals
 */
export function MobileAspectPanel() {
  const project = useEditorStore((s) => s.project);
  const setAspectRatio = useEditorStore((s) => s.setAspectRatio);
  const closeMobileSheet = useEditorStore((s) => s.closeMobileSheet);

  const ASPECTS: Array<{
    value: AspectRatioId;
    title: string;
    subtitle: string;
    icon: React.ReactNode;
  }> = [
    {
      value: "9:16",
      title: "Vertical 9:16",
      subtitle: "TikTok, Reels, Shorts",
      icon: <IconRatioPortrait size={24} />,
    },
    {
      value: "1:1",
      title: "Square 1:1",
      subtitle: "Instagram posts, Carousel",
      icon: <IconRatioSquare size={24} />,
    },
    {
      value: "16:9",
      title: "Landscape 16:9",
      subtitle: "YouTube, Desktop, TV",
      icon: <IconRatioLandscape size={24} />,
    },
  ];

  return (
    <div className="space-y-2 py-1">
      {ASPECTS.map((a) => {
        const active = project.aspectRatio === a.value;
        return (
          <button
            key={a.value}
            onClick={() => {
              setAspectRatio(a.value);
              closeMobileSheet();
            }}
            className={cx(
              "flex w-full cursor-pointer items-center gap-3.5 rounded-xl border p-3 text-left transition-all",
              active
                ? "border-primary bg-primary/15 ring-1 ring-primary"
                : "border-line bg-surface-2 hover:bg-surface-3 active:bg-surface-4",
            )}
          >
            <div
              className={cx(
                "flex h-10 w-10 shrink-0 items-center justify-center rounded-lg",
                active ? "bg-primary text-white" : "bg-surface-3 text-ink-muted",
              )}
            >
              {a.icon}
            </div>
            <div className="flex-1">
              <p className="text-xs font-semibold text-ink">{a.title}</p>
              <p className="text-2xs text-ink-faint">{a.subtitle}</p>
            </div>
            {active && (
              <span className="rounded-full bg-primary px-2 py-0.5 text-[10px] font-semibold text-white">
                Active
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
