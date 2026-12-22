"use client";

import { useMemo, useRef, useState } from "react";
import {
  useEditorStore,
  playbackController,
} from "@/lib/stores/editorStore";
import type { MediaAsset } from "@/lib/editor/model/types";
import { formatTimecode } from "@/lib/editor/model/defaults";
import { Button, IconButton, cx } from "@/components/ui";
import {
  IconAlert,
  IconCheck,
  IconImage,
  IconMusic,
  IconPlus,
  IconTrash,
  IconUpload,
  IconVolume,
  IconVolumeMute,
} from "@/components/icons";

type PanelMode = "media" | "music";
type VisualFilter = "all" | "video" | "image";

interface PlaceAction {
  label: string;
  describe: string;
  run: () => void;
}

/**
 * Media & Music asset library.
 *
 * Clean separation of concerns:
 * - `mode="media"` owns visual footage (videos & images) in a portrait-first
 *   2-column bin — no audio filter leakage, no redundant dual import CTAs.
 * - `mode="music"` owns audio tracks plus live timeline music mixing.
 */
export default function MediaPanel({ mode = "media" }: { mode?: PanelMode }) {
  const project = useEditorStore((s) => s.project);
  // Subscribe to whole-second label, never raw playheadUs (INV-UI-004).
  const here = useEditorStore((s) => formatTimecode(s.playheadUs, false));
  const importFiles = useEditorStore((s) => s.importFiles);
  const addMainVideo = useEditorStore((s) => s.addMainVideo);
  const addAssetToTimeline = useEditorStore((s) => s.addAssetToTimeline);
  const addOverlayAtPlayhead = useEditorStore((s) => s.addOverlayAtPlayhead);
  const removeAsset = useEditorStore((s) => s.removeAsset);
  const filmstrips = useEditorStore((s) => s.filmstrips);
  const importQueue = useEditorStore((s) => s.importQueue);
  const missingAssetIds = useEditorStore((s) => s.missingAssetIds);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const [visualFilter, setVisualFilter] = useState<VisualFilter>("all");

  const videos = project.mediaAssets.filter((a) => a.type === "video");
  const images = project.mediaAssets.filter((a) => a.type === "image");
  const audios = project.mediaAssets.filter((a) => a.type === "audio");

  const hasVisualContent = project.tracks.some(
    (t) => t.type === "video" && t.clips.length > 0,
  );

  // Track which library assets are currently placed on the timeline so cards
  // can show a quiet "In timeline" indicator instead of guessing.
  const usedAssetIds = useMemo(() => {
    const ids = new Set<string>();
    for (const track of project.tracks) {
      for (const clip of track.clips) {
        if (clip.assetId) ids.add(clip.assetId);
      }
    }
    return ids;
  }, [project.tracks]);

  const visuals = [...videos, ...images];
  const isEmpty = mode === "music" ? audios.length === 0 : visuals.length === 0;
  const showTypeFilter = mode === "media" && videos.length > 0 && images.length > 0;
  const activeFilter: VisualFilter = showTypeFilter ? visualFilter : "all";

  const visibleVisuals =
    activeFilter === "video"
      ? videos
      : activeFilter === "image"
        ? images
        : visuals;

  // Smart import: when the timeline has no footage yet and the user imports
  // in Media, place the footage straight onto the main track in one undo step
  // (INV-UI-003). Once footage exists, import cleanly into the bin.
  const handleFiles = async (files: FileList | null) => {
    setDragging(false);
    if (!files?.length) return;
    if (mode === "media" && !hasVisualContent) {
      await addMainVideo(files);
    } else {
      await importFiles(files);
    }
  };

  const place = (run: () => void) => () => {
    playbackController.pause();
    run();
  };

  const actionsForVisual = (asset: MediaAsset): PlaceAction[] => {
    if (!hasVisualContent) {
      return [
        {
          label: "Add to timeline",
          describe: `Add ${asset.name} to the main video track`,
          run: place(() => addAssetToTimeline(asset.id)),
        },
      ];
    }
    if (asset.type === "image") {
      return [
        {
          label: "+ Overlay",
          describe: `Add ${asset.name} as an overlay at ${here}`,
          run: place(() => addOverlayAtPlayhead(asset.id)),
        },
      ];
    }
    return [
      {
        label: "+ Main",
        describe: `Append ${asset.name} to the main video track`,
        run: place(() => addAssetToTimeline(asset.id)),
      },
      {
        label: "+ Overlay",
        describe: `Add ${asset.name} as an overlay at ${here}`,
        run: place(() => addOverlayAtPlayhead(asset.id)),
      },
    ];
  };

  return (
    <div
      className="space-y-3"
      onDragOver={(e) => {
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setDragging(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        void handleFiles(e.dataTransfer.files);
      }}
    >
      <input
        ref={fileInputRef}
        type="file"
        accept={
          mode === "music"
            ? "audio/*,.mp3,.wav,.m4a,.aac,.ogg"
            : "video/*,image/*,.mp4,.webm,.mov,.jpg,.jpeg,.png,.webp,.gif,.avif"
        }
        multiple
        hidden
        onChange={async (e) => {
          await handleFiles(e.target.files);
          e.target.value = "";
        }}
      />

      {mode === "music" && <MusicOnTimeline />}

      {isEmpty && !importQueue ? (
        /* Single unified empty dropzone — zero redundant Import bar above it */
        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          className={cx(
            "group flex w-full cursor-pointer flex-col items-center rounded-xl border border-dashed px-4 py-9 text-center transition-all duration-(--dur-1)",
            dragging
              ? "border-primary bg-primary-soft/45"
              : "border-line bg-surface-2/50 hover:border-line-strong hover:bg-surface-2",
          )}
        >
          <span
            className={cx(
              "mb-3 flex h-10 w-10 items-center justify-center rounded-xl border transition-colors duration-(--dur-1)",
              dragging
                ? "border-primary-line bg-primary text-primary-foreground"
                : "border-line bg-surface-3 text-ink-muted group-hover:text-ink",
            )}
          >
            {mode === "music" ? <IconMusic size={18} /> : <IconUpload size={18} />}
          </span>
          <span className="text-[13px] font-semibold tracking-[-0.01em] text-ink">
            {dragging
              ? "Drop to import"
              : mode === "music"
                ? "Import audio"
                : "Import media"}
          </span>
          <span className="mt-1 max-w-52 text-[11px] leading-relaxed text-ink-faint">
            {mode === "music"
              ? "MP3, WAV, M4A · Drop files or click to browse"
              : "Videos & images · Drop files or click to browse"}
          </span>
        </button>
      ) : (
        <>
          {/* Single compact action row: Import left, conditional text filter right */}
          <div className="flex items-center justify-between gap-2">
            <Button
              size="sm"
              variant="secondary"
              icon={<IconPlus size={13} />}
              disabled={!!importQueue}
              onClick={() => fileInputRef.current?.click()}
              className="h-7.5"
            >
              {importQueue
                ? `Importing ${importQueue.done + 1}/${importQueue.total}`
                : mode === "music"
                  ? "Import audio"
                  : "Import"}
            </Button>

            {showTypeFilter && (
              <div
                role="radiogroup"
                aria-label="Filter media"
                className="flex items-center gap-0.5 rounded-lg border border-line-subtle bg-surface-2/80 p-0.5"
              >
                {(
                  [
                    ["all", "All"],
                    ["video", "Videos"],
                    ["image", "Images"],
                  ] as const
                ).map(([val, label]) => (
                  <button
                    key={val}
                    type="button"
                    role="radio"
                    aria-checked={activeFilter === val}
                    onClick={() => setVisualFilter(val)}
                    className={cx(
                      "cursor-pointer rounded-md px-2 py-0.5 text-[11px] font-medium transition-colors",
                      activeFilter === val
                        ? "bg-surface-4 text-ink"
                        : "text-ink-faint hover:text-ink",
                    )}
                  >
                    {label}
                  </button>
                ))}
              </div>
            )}
          </div>

          {mode === "music" ? (
            /* Audio bin — clean compact rows */
            <div
              className={cx(
                "space-y-1.5 transition-shadow duration-(--dur-1)",
                dragging && "rounded-xl ring-1 ring-primary",
              )}
            >
              {importQueue?.names.map((name) => (
                <div
                  key={`pending-${name}`}
                  className="flex items-center gap-2.5 rounded-xl border border-line-subtle bg-surface-2/60 p-2.5"
                >
                  <span className="shimmer h-9 w-9 shrink-0 rounded-lg bg-surface-3" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-xs font-medium text-ink-muted">{name}</p>
                    <p className="font-mono text-[10px] text-ink-faint">Importing…</p>
                  </div>
                </div>
              ))}
              {audios.map((asset) => {
                const used = usedAssetIds.has(asset.id);
                const addAudio = place(() => addAssetToTimeline(asset.id));
                return (
                  <div
                    key={asset.id}
                    className="group/row flex items-center gap-2.5 rounded-xl border border-line-subtle bg-surface-2/75 p-2 transition-colors hover:border-line-strong hover:bg-surface-2"
                  >
                    <button
                      type="button"
                      onClick={addAudio}
                      draggable
                      onDragStart={(e) => {
                        e.dataTransfer.setData("text/x-asset-id", asset.id);
                        e.dataTransfer.effectAllowed = "copy";
                        useEditorStore.getState().setDraggingAsset(asset.id);
                      }}
                      onDragEnd={() => {
                        const store = useEditorStore.getState();
                        store.setDraggingAsset(null);
                        store.setPhantomLane(null);
                        store.setTimelineDragPreview(null);
                      }}
                      aria-label={`Add ${asset.name} as music at ${here}`}
                      className="flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-lg bg-surface-3 text-track-audio"
                    >
                      <IconMusic size={15} />
                    </button>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-xs font-medium text-ink" title={asset.name}>
                        {asset.name}
                      </p>
                      <p className="flex items-center gap-1.5 font-mono text-[10px] tabular-nums text-ink-faint">
                        <span>{formatTimecode(asset.metadata.durationUs, false)}</span>
                        {missingAssetIds.includes(asset.id) && <span className="text-danger">File missing</span>}
                        {used && (
                          <span className="inline-flex items-center gap-0.5 text-success">
                            <IconCheck size={10} /> In timeline
                          </span>
                        )}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={addAudio}
                      title={`Add ${asset.name} at ${here}`}
                      className="h-7 shrink-0 cursor-pointer rounded-md border border-line bg-surface-3 px-2 text-[11px] font-medium text-ink transition-colors hover:border-line-strong hover:bg-surface-4"
                    >
                      + Add
                    </button>
                    <IconButton
                      label={`Remove ${asset.name}`}
                      icon={<IconTrash size={12} />}
                      size="sm"
                      onClick={() => removeAsset(asset.id)}
                      tooltipSide="left"
                      className="h-6 w-6 opacity-0 transition-opacity group-hover/row:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100 hover:text-danger"
                    />
                  </div>
                );
              })}
            </div>
          ) : (
            /* Visual bin — portrait-friendly 2-column thumbnail grid */
            <div
              className={cx(
                "grid grid-cols-2 gap-2.5 transition-shadow duration-(--dur-1)",
                dragging && "rounded-xl ring-1 ring-primary",
              )}
            >
              {importQueue?.names.map((name) => (
                <div key={`pending-${name}`} className="space-y-1.5">
                  <div className="aspect-[4/5] w-full overflow-hidden rounded-xl bg-sunken ring-1 ring-inset ring-line-subtle">
                    <span className="shimmer block h-full w-full" />
                  </div>
                  <p className="truncate text-[11px] font-medium text-ink-muted">{name}</p>
                </div>
              ))}

              {visibleVisuals.map((asset) => (
                <VisualAssetTile
                  key={asset.id}
                  asset={asset}
                  thumb={filmstrips[asset.id]?.[0]}
                  used={usedAssetIds.has(asset.id)}
                  missing={missingAssetIds.includes(asset.id)}
                  actions={actionsForVisual(asset)}
                  onRemove={() => removeAsset(asset.id)}
                />
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}

/**
 * Portrait-first visual bin tile built for vertical short-form clips.
 * Thumbnail does the visual recognition work; metadata lives in tooltip;
 * destructive delete stays tucked in the hover corner away from the title.
 */
function VisualAssetTile({
  asset,
  thumb,
  used,
  missing,
  actions,
  onRemove,
}: {
  asset: MediaAsset;
  thumb?: string;
  used: boolean;
  missing: boolean;
  actions: PlaceAction[];
  onRemove: () => void;
}) {
  const duration = formatTimecode(asset.metadata.durationUs, false);
  const techInfo = [
    asset.name,
    asset.metadata.width && asset.metadata.height
      ? `${asset.metadata.width}×${asset.metadata.height}`
      : null,
    asset.type === "video" && asset.metadata.fps
      ? `${Math.round(asset.metadata.fps)}fps`
      : asset.type === "image"
        ? "Still image"
        : null,
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <div className="group/tile flex flex-col">
      {/* Poster thumbnail */}
      <div className="relative aspect-[4/5] w-full overflow-hidden rounded-xl bg-sunken ring-1 ring-inset ring-line-subtle transition-all duration-(--dur-1) group-hover/tile:ring-line-strong">
        <button
          type="button"
          onClick={actions[0].run}
          draggable
          onDragStart={(e) => {
            e.dataTransfer.setData("text/x-asset-id", asset.id);
            e.dataTransfer.effectAllowed = "copy";
            useEditorStore.getState().setDraggingAsset(asset.id);
          }}
          onDragEnd={() => {
            const store = useEditorStore.getState();
            store.setDraggingAsset(null);
            store.setPhantomLane(null);
            store.setTimelineDragPreview(null);
          }}
          aria-label={actions[0].describe}
          title={`${actions[0].describe} (or drag onto timeline)`}
          className="relative block h-full w-full cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary"
        >
          {missing ? (
            <span className="flex h-full w-full flex-col items-center justify-center gap-1.5 px-2 text-center text-[11px] font-medium leading-snug text-danger">
              <IconAlert size={18} />
              File missing
            </span>
          ) : thumb ? (
            <img
              src={thumb}
              alt=""
              className={cx(
                "h-full w-full transition-transform duration-(--dur-2) group-hover/tile:scale-[1.03]",
                asset.type === "image" ? "object-contain p-1" : "object-cover",
              )}
              draggable={false}
            />
          ) : asset.type === "image" ? (
            <span className="flex h-full w-full items-center justify-center text-ink-faint">
              <IconImage size={20} />
            </span>
          ) : (
            <span className="shimmer block h-full w-full" />
          )}

          {/* Subtle bottom scrim for duration legibility */}
          <span
            aria-hidden
            className="pointer-events-none absolute inset-x-0 bottom-0 h-10 bg-gradient-to-t from-black/75 to-transparent"
          />

          {/* "In timeline" indicator */}
          {used && (
            <span
              title="On timeline"
              className="absolute left-1.5 top-1.5 flex h-5 items-center gap-0.5 rounded-md bg-black/65 px-1.5 text-[9.5px] font-medium text-success backdrop-blur-xs"
            >
              <IconCheck size={10} />
            </span>
          )}

          {/* Duration pill */}
          {asset.metadata.durationUs > 0 && (
            <span className="absolute bottom-1.5 right-1.5 rounded bg-black/70 px-1.5 py-0.5 font-mono text-[9.5px] font-medium tabular-nums text-white/95 backdrop-blur-xs">
              {duration}
            </span>
          )}
        </button>

        {/* Destructive remove — hover-only in top-right corner */}
        <span className="absolute right-1.5 top-1.5 opacity-0 transition-opacity duration-(--dur-1) group-hover/tile:opacity-100 group-focus-within/tile:opacity-100 pointer-coarse:opacity-100">
          <IconButton
            label={`Remove ${asset.name} from project`}
            icon={<IconTrash size={12} />}
            size="sm"
            onClick={onRemove}
            tooltipSide="left"
            className="h-6 w-6 border-0 bg-black/65 text-white/85 backdrop-blur-xs hover:bg-black/85 hover:text-danger"
          />
        </span>
      </div>

      {/* Quiet single-line filename (full details on hover) */}
      <p
        className="mt-1.5 truncate px-0.5 text-[11px] font-medium text-ink-muted"
        title={techInfo}
      >
        {asset.name}
      </p>

      {/* Crisp, non-truncating placement actions */}
      <div className="mt-1 flex gap-1">
        {actions.map((a, i) => (
          <button
            key={a.label}
            type="button"
            onClick={a.run}
            aria-label={a.describe}
            title={a.describe}
            className={cx(
              "h-9 sm:h-6.5 min-w-0 flex-1 cursor-pointer truncate rounded-md border px-1.5 text-[11px] font-medium transition-colors duration-(--dur-1)",
              i === 0
                ? "border-line bg-surface-3/90 text-ink hover:border-line-strong hover:bg-surface-4"
                : "border-line-subtle bg-surface-2 text-ink-muted hover:border-line-strong hover:bg-surface-3 hover:text-ink",
            )}
          >
            {a.label}
          </button>
        ))}
      </div>
    </div>
  );
}

/**
 * Music that is already on the timeline, with per-clip level and lane mute.
 */
function MusicOnTimeline() {
  const project = useEditorStore((s) => s.project);
  const selectedClipId = useEditorStore((s) => s.selectedClipId);
  const setSelectedClip = useEditorStore((s) => s.setSelectedClip);
  const setClipGain = useEditorStore((s) => s.setClipGain);
  const toggleTrackMuted = useEditorStore((s) => s.toggleTrackMuted);

  const lanes = project.tracks.filter((t) => t.type === "audio" && t.clips.length > 0);
  if (lanes.length === 0) return null;

  return (
    <section
      aria-label="Music on the timeline"
      className="space-y-2.5 rounded-xl border border-line-subtle bg-surface-2/80 p-3"
    >
      <h3 className="text-2xs font-semibold uppercase tracking-[0.09em] text-ink-faint">
        On the timeline
      </h3>
      {lanes.map((lane) => (
        <div key={lane.id} className="space-y-1.5">
          <div className="flex items-center gap-2">
            <span className="min-w-0 flex-1 truncate text-xs font-medium text-ink">
              {lane.name}
            </span>
            <button
              type="button"
              onClick={() => toggleTrackMuted(lane.id)}
              aria-pressed={!!lane.muted}
              aria-label={lane.muted ? `Unmute ${lane.name}` : `Mute ${lane.name}`}
              className={cx(
                "flex h-7 cursor-pointer items-center gap-1 rounded-md border px-2 text-[11px] font-medium transition-colors",
                lane.muted
                  ? "border-danger-line bg-danger-soft text-danger"
                  : "border-line text-ink-muted hover:text-ink",
              )}
            >
              {lane.muted ? <IconVolumeMute size={12} /> : <IconVolume size={12} />}
              {lane.muted ? "Muted" : "Mute"}
            </button>
          </div>
          {[...lane.clips]
            .sort((a, b) => a.startUs - b.startUs)
            .map((clip) => {
              const asset = project.mediaAssets.find((a) => a.id === clip.assetId);
              const gain = clip.gain ?? 1;
              return (
                <div
                  key={clip.id}
                  className={cx(
                    "space-y-1 rounded-lg px-2 py-1.5",
                    clip.id === selectedClipId ? "bg-primary-soft" : "bg-surface-1",
                  )}
                >
                  <button
                    type="button"
                    onClick={() => setSelectedClip(clip.id)}
                    className="flex w-full cursor-pointer items-baseline gap-2 text-left"
                    aria-label={`Select ${asset?.name ?? "audio clip"} at ${formatTimecode(clip.startUs, false)}`}
                  >
                    <span className="min-w-0 flex-1 truncate text-2xs text-ink">
                      {asset?.name ?? "Audio"}
                    </span>
                    <span className="font-mono text-[10px] tabular-nums text-ink-faint">
                      {formatTimecode(clip.startUs, false)}
                    </span>
                  </button>
                  <label className="flex items-center gap-2">
                    <span className="sr-only">Volume of {asset?.name ?? "audio clip"}</span>
                    <input
                      type="range"
                      min={0}
                      max={200}
                      step={5}
                      value={Math.round(gain * 100)}
                      onChange={(e) => setClipGain(clip.id, Number(e.target.value) / 100)}
                      className="h-6 min-w-0 flex-1"
                    />
                    <span className="w-10 text-right font-mono text-[10px] tabular-nums text-ink-muted">
                      {gain === 0 ? "off" : `${Math.round(gain * 100)}%`}
                    </span>
                  </label>
                </div>
              );
            })}
        </div>
      ))}
    </section>
  );
}
