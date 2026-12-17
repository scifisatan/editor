"use client";

import { useState } from "react";
import { useEditorStore } from "@/lib/stores/editorStore";
import type { TimelineClip } from "@/lib/editor/model/types";
import { findClip } from "@/lib/editor/timeline/TimelineEngine";
import { formatTimecode } from "@/lib/editor/model/defaults";
import CaptionInspector from "./panels/CaptionInspector";
import FilterSection from "./panels/FilterSection";
import { OverlayCard } from "./panels/OverlayEditor";
import { Button, Field, NumberInput, Tooltip, cx } from "@/components/ui";
import { IconFilm, IconMegaphone, IconSpark, IconTrash, IconType, IconVolume, IconVolumeMute } from "@/components/icons";

/** Shared start + duration editor: commits on blur/Enter; Start moves the clip without reslicing media. */
export function ClipTimingFields({ clip, fps = 30, minDurUs = 100_000 }: { clip: TimelineClip; fps?: number; minDurUs?: number }) {
  const moveClip = useEditorStore((s) => s.moveClip);
  const trimClip = useEditorStore((s) => s.trimClip);
  const [draft, setDraft] = useState<{ id: string; start: string; dur: string } | null>(null);
  const active = draft?.id === clip.id ? draft : null;
  const step = +(1 / (fps || 30)).toFixed(3);
  const startStr = String(+(clip.startUs / 1e6).toFixed(3));
  const durStr = String(+(clip.durationUs / 1e6).toFixed(3));

  const commitStart = (val: string) => {
    setDraft(null);
    const sec = Number(val);
    if (Number.isFinite(sec)) moveClip(clip.id, Math.max(0, Math.round(sec * 1e6)));
  };
  const commitDur = (val: string) => {
    setDraft(null);
    const sec = Number(val);
    if (Number.isFinite(sec)) trimClip(clip.id, { newDurationUs: Math.max(minDurUs, Math.round(sec * 1e6)) });
  };

  return (
    <div className="grid grid-cols-2 gap-2">
      <Field label="Start" hint="s">
        <NumberInput
          min={0} step={step}
          value={active?.start ?? startStr}
          onChange={(e) => setDraft({ id: clip.id, start: e.target.value, dur: active?.dur ?? durStr })}
          onBlur={(e) => commitStart(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }}
        />
      </Field>
      <Field label="Duration" hint="s">
        <NumberInput
          min={step} step={step}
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
            className={cx("flex h-8 w-8 shrink-0 items-center justify-center rounded-md border transition-colors",
              muted ? "border-danger-line bg-danger-soft text-danger" : "border-line bg-surface-3 text-ink-muted hover:text-ink")}
          >
            {muted ? <IconVolumeMute size={14} /> : <IconVolume size={14} />}
          </button>
        </Tooltip>
        <input
          type="range" min={0} max={200} step={1} value={Math.round(gain * 100)}
          onChange={(e) => setClipGain(clipId, Number(e.target.value) / 100)}
          aria-label="Clip volume" className="w-full min-w-0 flex-1 accent-primary"
        />
      </div>
      {showReset && (
        <div className="flex items-center justify-between text-2xs text-ink-faint pl-10">
          <span>0%</span>
          <button type="button" onClick={() => setClipGain(clipId, 1)} className="text-[10px] hover:text-ink-muted">reset to 100%</button>
          <span>200%</span>
        </div>
      )}
    </div>
  );
}

export default function InspectorContent() {
  const project = useEditorStore((s) => s.project);
  const selectedClipId = useEditorStore((s) => s.selectedClipId);
  const deleteClipById = useEditorStore((s) => s.deleteClipById);
  const found = selectedClipId ? findClip(project, selectedClipId) : null;
  if (!found) return null;

  const { clip, track } = found;
  if (track.type === "caption") return <CaptionInspector clipId={clip.id} />;
  if (track.type === "text" || track.type === "hook" || track.type === "cta") {
    const meta = {
      text: { title: "Text on timeline", icon: <IconType size={13} />, colorMode: "text" as const },
      hook: { title: "Hook on timeline", icon: <IconSpark size={13} />, colorMode: "text" as const },
      cta: { title: "CTA on timeline", icon: <IconMegaphone size={13} />, colorMode: "background" as const },
    }[track.type];
    return <OverlayCard clip={clip} title={meta.title} icon={meta.icon} tone={`var(--track-${track.type})`} colorMode={meta.colorMode} />;
  }

  const asset = project.mediaAssets.find((a) => a.id === clip.assetId);
  const isAudio = track.type === "audio";
  return (
    <section className="space-y-3.5 rounded-lg border border-line bg-surface-2 p-3.5">
      <header className="flex items-center gap-2">
        <span className={cx("flex h-6 w-6 shrink-0 items-center justify-center rounded-[7px] bg-surface-3", isAudio ? "text-track-audio" : "text-track-video")}>
          {isAudio ? <IconVolume size={13} /> : <IconFilm size={13} />}
        </span>
        <h3 className="min-w-0 flex-1 truncate text-2xs font-semibold uppercase tracking-[0.09em] text-ink-muted" title={asset?.name}>
          {asset?.name ?? (isAudio ? "Audio clip" : "Clip")}
        </h3>
        {isAudio && <span className="font-mono text-2xs tabular-nums text-ink-faint">{formatTimecode(clip.durationUs, false)}</span>}
      </header>
      <ClipTimingFields clip={clip} fps={project.canvas.fps} />
      {(isAudio || asset?.metadata.hasAudio) && <ClipVolumeControl clipId={clip.id} gain={clip.gain} showReset={isAudio} />}
      {!isAudio && <FilterSection clipId={clip.id} />}
      <Button variant="danger" size="sm" block icon={<IconTrash size={13} />} onClick={() => deleteClipById(clip.id)}>
        {isAudio ? "Remove from timeline" : "Delete clip"}
      </Button>
    </section>
  );
}
