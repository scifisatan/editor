"use client";

import { useEffect, useRef, useState } from "react";
import { useEditorStore, playbackController } from "@/lib/stores/editorStore";
import type { CaptionStyle, TimelineTrack } from "@/lib/editor/model/types";
import {
  defaultCaptionSourceTrackId,
  countSampleCaptions,
  getCaptionSourceTracks,
} from "@/lib/editor/timeline/TimelineEngine";
import { drawCaption } from "@/lib/render/TextRenderer";
import { Button, Disclosure, Notice, SectionLabel, cx } from "@/components/ui";
import { IconAlert, IconCheck, IconSpark, IconVolumeMute } from "@/components/icons";

const BOX_W = 168;
const BOX_H = 54;
const FRAME_H = Math.round(BOX_W * (16 / 9));

function StyleCard({
  style,
  active,
  onSelect,
  sampleText,
}: {
  style: CaptionStyle;
  active: boolean;
  onSelect: () => void;
  sampleText?: string;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    const dpr = Math.min(3, window.devicePixelRatio || 1);
    canvas.width = Math.round(BOX_W * dpr);
    canvas.height = Math.round(BOX_H * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = "#050506";
    ctx.fillRect(0, 0, BOX_W, BOX_H);
    ctx.save();
    ctx.translate(0, -(FRAME_H / 2 - BOX_H / 2));
    drawCaption(ctx, BOX_W, FRAME_H, sampleText ?? "CAPTION", undefined, style, {
      localTimeUs: 10_000_000,
      positionY: 0.5,
    });
    ctx.restore();
  }, [style, sampleText]);

  return (
    <button
      type="button"
      onClick={onSelect}
      role="radio"
      aria-checked={active}
      aria-label={style.name}
      className={cx(
        "group relative cursor-pointer overflow-hidden rounded-lg border transition-colors",
        active ? "border-primary shadow-glow" : "border-line hover:border-line-strong",
      )}
    >
      <canvas ref={canvasRef} className="block w-full" style={{ height: BOX_H }} aria-hidden />
      <span className="flex items-center justify-between gap-1 border-t border-line-subtle bg-surface-2 px-2 py-1 text-[10px] font-medium text-ink-muted group-hover:text-ink">
        {style.name}
        {active && (
          <span className="flex h-3.5 w-3.5 items-center justify-center rounded-full bg-primary text-primary-foreground">
            <IconCheck size={9} strokeWidth={3} />
          </span>
        )}
      </span>
    </button>
  );
}

function TrackSourcePills({
  tracks,
  activeId,
  captionedId,
  disabled,
  onSelect,
}: {
  tracks: TimelineTrack[];
  activeId: string | null;
  captionedId?: string;
  disabled: boolean;
  onSelect: (trackId: string) => void;
}) {
  return (
    <div
      role="radiogroup"
      aria-label="Caption source track"
      className="flex flex-wrap gap-1.5"
    >
      {tracks.map((track) => {
        const selected = track.id === activeId;
        const isCurrentSource = track.id === captionedId;
        return (
          <button
            key={track.id}
            type="button"
            role="radio"
            aria-checked={selected}
            disabled={disabled}
            title={
              track.muted
                ? `${track.name} is muted`
                : isCurrentSource
                  ? `Captions generated from ${track.name}`
                  : `Use ${track.name} for captions`
            }
            onClick={() => onSelect(track.id)}
            className={cx(
              "inline-flex max-w-full cursor-pointer items-center gap-1.5 rounded-md border px-2 py-1 text-[11px] font-medium transition-colors duration-(--dur-1) disabled:cursor-not-allowed disabled:opacity-50",
              selected
                ? "border-primary-line bg-primary-soft/60 text-ink"
                : "border-line-subtle bg-surface-2/60 text-ink-muted hover:border-line-strong hover:text-ink",
              track.muted && "opacity-60",
            )}
          >
            <span
              className="h-1.5 w-1.5 shrink-0 rounded-full"
              style={{ backgroundColor: `var(--track-${track.type})` }}
            />
            <span className="truncate">{track.name}</span>
            {track.muted && <IconVolumeMute size={10} className="shrink-0 text-ink-faint" />}
          </button>
        );
      })}
    </div>
  );
}

/** Its own component so a moving bar re-renders this and not the style cards. */
function CaptionProgress() {
  const progress = useEditorStore((s) => s.captionProgress);
  const { cancelCaptions } = useEditorStore.getState();
  const percent = Math.round((progress?.ratio ?? 0) * 100);
  const label =
    progress?.phase === "loading" ? "Loading speech model" : progress ? "Listening for speech" : "Reading audio";
  return (
    <div className="space-y-1.5 rounded-lg border border-line-subtle bg-surface-2/60 p-2.5">
      <div className="flex items-center justify-between gap-2 text-[11px] text-ink-muted">
        <span role="status">{label}…</span>
        <span className="flex items-center gap-2">
          {progress && percent > 0 && <span className="font-mono tabular-nums">{percent}%</span>}
          <button
            type="button"
            onClick={cancelCaptions}
            className="cursor-pointer font-medium text-ink-muted transition-colors hover:text-ink"
          >
            Cancel
          </button>
        </span>
      </div>
      <div
        role="progressbar"
        aria-label="Caption progress"
        aria-valuenow={progress ? percent : undefined}
        aria-valuemin={0}
        aria-valuemax={100}
        className="h-1.5 overflow-hidden rounded-full bg-surface-3"
      >
        <div
          // One window of speech is one step, so a short clip sits at 0% throughout.
          // The pulse says it is alive.
          className={cx("h-full rounded-full bg-primary transition-[width] duration-(--dur-2)", progress?.phase !== "loading" && "animate-pulse")}
          style={{ width: `${Math.max(2, percent)}%` }}
        />
      </div>
      <p className="text-[11px] leading-relaxed text-ink-faint">
        {progress?.phase === "loading"
          ? "About 80 MB the first time, then kept on this device."
          : "You can keep editing while this runs."}
      </p>
    </div>
  );
}

export default function CaptionSection() {
  const generating = useEditorStore((s) => s.generatingCaptions);
  const project = useEditorStore((s) => s.project);
  const selectedClipId = useEditorStore((s) => s.selectedClipId);
  const { generateCaptions, setSelectedClip, setCaptionStyle } = useEditorStore.getState();
  const activeCaptionId = useEditorStore(
    (s) =>
      s.project.tracks
        .find((tr) => tr.type === "caption")
        ?.clips.find((c) => s.playheadUs >= c.startUs && s.playheadUs < c.startUs + c.durationUs)
        ?.id ?? null,
  );

  // Tracks the user's uncommitted pill selection; cleared once generated or if the track vanishes.
  const [pickedTrackId, setPickedTrackId] = useState<string | null>(null);

  const captions = project.tracks.find((t) => t.type === "caption")?.clips ?? [];
  const sourceTracks = getCaptionSourceTracks(project);
  const defaultTrackId = defaultCaptionSourceTrackId(project);
  const validPickedId =
    pickedTrackId && sourceTracks.some((t) => t.id === pickedTrackId) ? pickedTrackId : null;
  const targetTrackId = validPickedId ?? defaultTrackId;
  const targetTrack = sourceTracks.find((t) => t.id === targetTrackId) ?? null;

  const currentSourceTrack = project.captionSourceTrackId
    ? project.tracks.find((t) => t.id === project.captionSourceTrackId)
    : undefined;
  const switchingSource =
    captions.length > 0 &&
    !!targetTrack &&
    !!currentSourceTrack &&
    targetTrack.id !== currentSourceTrack.id;

  const sampleCount = countSampleCaptions(project);
  const selected = captions.find((c) => c.id === selectedClipId);
  // Three words fit the card in every style; a whole caption cropped the big ones.
  const sampleText = (selected?.caption?.text ?? captions[0]?.caption?.text)?.split(/\s+/).slice(0, 3).join(" ");

  function runGenerate(trackId?: string) {
    setPickedTrackId(null);
    void generateCaptions({ trackId });
  }

  return (
    <section aria-label="Captions" className="space-y-3 border-t border-line-subtle pt-4">
      <SectionLabel
        trailing={
          captions.length > 0 ? (
            <button
              type="button"
              disabled={generating || !targetTrack || !!targetTrack.muted}
              onClick={() => runGenerate(targetTrack?.id)}
              className="cursor-pointer text-[10.5px] font-medium text-ink-muted transition-colors hover:text-ink disabled:cursor-not-allowed disabled:opacity-40"
            >
              {generating ? "Generating…" : "Regenerate"}
            </button>
          ) : undefined
        }
      >
        <span className="inline-flex min-w-0 items-center gap-1.5">
          <span>Captions</span>
          {captions.length > 0 && currentSourceTrack && sourceTracks.length <= 1 && (
            <span className="truncate font-normal normal-case tracking-normal text-ink-faint">
              · {currentSourceTrack.name}
            </span>
          )}
        </span>
      </SectionLabel>

      {sourceTracks.length > 1 && (
        <TrackSourcePills
          tracks={sourceTracks}
          activeId={targetTrackId}
          captionedId={captions.length > 0 ? currentSourceTrack?.id : undefined}
          disabled={generating}
          onSelect={(id) =>
            setPickedTrackId(id === currentSourceTrack?.id && captions.length > 0 ? null : id)
          }
        />
      )}

      {generating && <CaptionProgress />}

      {captions.length === 0 ? (
        !generating && <div className="space-y-1.5">
          <Button
            block
            size="sm"
            disabled={!targetTrack || !!targetTrack.muted}
            icon={<IconSpark size={14} />}
            onClick={() => runGenerate(targetTrack?.id)}
          >
            Generate captions
          </Button>
          {!targetTrack ? (
            <p className="text-[11px] text-ink-faint">Add a video or audio track first.</p>
          ) : targetTrack.muted ? (
            <p className="text-[11px] text-ink-faint">
              Unmute {targetTrack.name} to add captions.
            </p>
          ) : (
            <p className="text-[11px] leading-relaxed text-ink-muted">
              Transcribed on this device; your audio is never uploaded. The first time downloads a
              speech model (about 80 MB).
            </p>
          )}
        </div>
      ) : (
        <>
          {sampleCount > 0 && (
            <Notice tone="warn" icon={<IconAlert size={13} />}>
              {sampleCount === captions.length
                ? "These captions are placeholder text, not your audio."
                : `${sampleCount} of ${captions.length} captions are still placeholder text.`}{" "}
              Regenerate or edit them before you publish.
            </Notice>
          )}
          {switchingSource && targetTrack && !generating && (
            <Button
              block
              size="sm"
              disabled={!!targetTrack.muted}
              icon={<IconSpark size={14} />}
              onClick={() => runGenerate(targetTrack.id)}
            >
              {targetTrack.muted
                ? `${targetTrack.name} is muted`
                : `Replace using ${targetTrack.name}`}
            </Button>
          )}

          <div
            role="radiogroup"
            aria-label="Caption style presets"
            className="grid grid-cols-2 gap-1.5"
          >
            {project.captionStyles.map((style) => (
              <StyleCard
                key={style.id}
                style={style}
                active={style.id === project.captionStyleId}
                sampleText={sampleText}
                onSelect={() => setCaptionStyle(style.id)}
              />
            ))}
          </div>

          <Disclosure
            title="Transcript"
            badge={
              <span className="font-mono text-[10px] tabular-nums text-ink-faint">
                {captions.length}
              </span>
            }
          >
            <div className="max-h-52 space-y-1 overflow-y-auto pr-0.5">
              {captions
                .slice()
                .sort((a, b) => a.startUs - b.startUs)
                .map((clip) => {
                  const isCurrent =
                    selectedClipId === clip.id ||
                    (activeCaptionId === clip.id && !selectedClipId);
                  return (
                    <button
                      key={clip.id}
                      type="button"
                      aria-pressed={selectedClipId === clip.id}
                      onClick={() => {
                        setSelectedClip(clip.id);
                        playbackController.seekTo(clip.startUs);
                      }}
                      className={cx(
                        "block w-full cursor-pointer rounded-lg border px-2.5 py-1.5 text-left transition-colors duration-(--dur-1)",
                        isCurrent
                          ? "border-primary-line bg-primary-soft/60"
                          : "border-transparent bg-surface-1/70 hover:border-line hover:bg-surface-3/60",
                      )}
                    >
                      <span className="block truncate text-xs text-ink">
                        {clip.caption?.text}
                      </span>
                      <span className="font-mono text-[10px] tabular-nums text-ink-faint">
                        {(clip.startUs / 1e6).toFixed(1)}s
                      </span>
                    </button>
                  );
                })}
            </div>
          </Disclosure>
        </>
      )}
    </section>
  );
}
