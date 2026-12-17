"use client";

import { useState } from "react";
import { useEditorStore } from "@/lib/stores/editorStore";
import { formatTimecode } from "@/lib/editor/model/defaults";
import { Button, Field, NumberInput, Tooltip, cx } from "@/components/ui";
import { IconTrash, IconVolume, IconVolumeMute } from "@/components/icons";

/**
 * Inspector for a selected audio clip.
 *
 * `clip.gain` already reaches the preview graph (previewAudio) and the export
 * mixer (audioMix); this is the control surface for it. Unity is 1 — the
 * slider runs to 2 so quiet source material can be brought up, and the scale
 * marks unity so it can be found without nudging.
 */
export default function AudioClipInspector({ clipId }: { clipId: string }) {
  const project = useEditorStore((s) => s.project);
  const setClipGain = useEditorStore((s) => s.setClipGain);
  const trimClip = useEditorStore((s) => s.trimClip);
  const deleteClipById = useEditorStore((s) => s.deleteClipById);
  // Remembers the level to come back to, so mute is reversible in one click.
  const [preMuteGain, setPreMuteGain] = useState(1);

  const track = project.tracks.find(
    (t) => t.type === "audio" && t.clips.some((c) => c.id === clipId),
  );
  const clip = track?.clips.find((c) => c.id === clipId);
  if (!clip) return null;

  const asset = project.mediaAssets.find((a) => a.id === clip.assetId);
  const gain = clip.gain ?? 1;
  const muted = gain === 0;

  return (
    <section className="space-y-3.5 rounded-xl border border-line-subtle bg-surface-2/80 p-3.5">
      <header className="flex items-center gap-2">
        <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-surface-3 text-track-audio">
          <IconVolume size={13} />
        </span>
        <h3 className="min-w-0 flex-1 truncate text-2xs font-semibold uppercase tracking-[0.09em] text-ink-muted">
          Audio clip
        </h3>
        <span className="font-mono text-2xs tabular-nums text-ink-faint">
          {formatTimecode(clip.durationUs, false)}
        </span>
      </header>

      {asset && (
        <p className="truncate text-xs font-medium text-ink" title={asset.name}>
          {asset.name}
        </p>
      )}

      {/* Level */}
      <div className="space-y-1.5">
        <div className="flex items-baseline justify-between">
          <span className="text-2xs font-medium uppercase tracking-[0.07em] text-ink-faint">
            Level
          </span>
          <span
            className={cx(
              "font-mono text-2xs tabular-nums",
              muted ? "text-danger" : gain > 1 ? "text-warn" : "text-ink-muted",
            )}
          >
            {muted ? "muted" : `${Math.round(gain * 100)}%`}
          </span>
        </div>

        <div className="flex items-center gap-2">
          <Tooltip label={muted ? "Unmute" : "Mute"} side="top">
            <button
              onClick={() => {
                if (muted) {
                  setClipGain(clipId, preMuteGain || 1);
                } else {
                  setPreMuteGain(gain);
                  setClipGain(clipId, 0);
                }
              }}
              aria-label={muted ? "Unmute clip" : "Mute clip"}
              aria-pressed={muted}
              className={cx(
                "flex h-8 w-8 shrink-0 items-center justify-center rounded-sm border transition-colors duration-150",
                muted
                  ? "border-danger-line bg-danger-soft text-danger"
                  : "border-line bg-surface-1 text-ink-muted hover:border-line-strong hover:text-ink",
              )}
            >
              {muted ? <IconVolumeMute size={15} /> : <IconVolume size={15} />}
            </button>
          </Tooltip>

          <input
            type="range"
            min={0}
            max={200}
            step={1}
            value={Math.round(gain * 100)}
            onChange={(e) => setClipGain(clipId, Number(e.target.value) / 100)}
            className="w-full"
            aria-label="Clip level"
          />
        </div>

        {/* Unity reference — 100% sits at the midpoint of a 0–200 range. */}
        <button
          onClick={() => setClipGain(clipId, 1)}
          className="ml-10 block text-[10px] text-ink-faint transition-colors hover:text-ink-muted"
          title="Reset to unity gain"
        >
          reset to 100%
        </button>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <Field label="Start" hint="s">
          <NumberInput
            min={0}
            step={0.1}
            value={+(clip.startUs / 1e6).toFixed(2)}
            onChange={(e) =>
              trimClip(clipId, {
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
              trimClip(clipId, {
                newDurationUs: Math.max(100_000, Number(e.target.value) * 1e6),
              })
            }
          />
        </Field>
      </div>

      <Button
        variant="danger"
        size="sm"
        block
        icon={<IconTrash size={13} />}
        onClick={() => deleteClipById(clipId)}
      >
        Remove from timeline
      </Button>
    </section>
  );
}
