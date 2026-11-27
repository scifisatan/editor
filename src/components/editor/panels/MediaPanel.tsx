"use client";

import { useRef, useState } from "react";
import {
  useEditorStore,
  playbackController,
} from "@/lib/stores/editorStore";
import type { MediaAsset } from "@/lib/editor/model/types";
import { formatTimecode } from "@/lib/editor/model/defaults";
import { Button, IconButton, Segmented, cx } from "@/components/ui";
import {
  IconFilm,
  IconImage,
  IconLayers,
  IconMusic,
  IconTrash,
  IconUpload,
  IconVolume,
  IconVolumeMute,
} from "@/components/icons";

type PanelMode = "media" | "music";

/** One explicit placement a library card offers. The first is also what a
 *  click on the thumbnail does. */
interface PlaceAction {
  /** Visible, short — cards are ~140px wide. */
  label: string;
  /** Full sentence for screen readers and the tooltip. */
  describe: string;
  run: () => void;
}

export default function MediaPanel({ mode = "media" }: { mode?: PanelMode }) {
  const project = useEditorStore((s) => s.project);
  // Subscribe to the whole-second label, not raw µs: playback moves the
  // playhead every frame, and re-rendering the full media grid at 60fps was
  // a measurable share of playback jank once the library held a few assets.
  const here = useEditorStore((s) => formatTimecode(s.playheadUs, false));
  const importFiles = useEditorStore((s) => s.importFiles);
  const addMainVideo = useEditorStore((s) => s.addMainVideo);
  const addAssetToTimeline = useEditorStore((s) => s.addAssetToTimeline);
  const addOverlayAtPlayhead = useEditorStore((s) => s.addOverlayAtPlayhead);
  const removeAsset = useEditorStore((s) => s.removeAsset);
  const filmstrips = useEditorStore((s) => s.filmstrips);
  const importQueue = useEditorStore((s) => s.importQueue);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const mainVideoInputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);

  /**
   * Type segregation lives in the header block as a segmented control with
   * per-type counts. The library below is one flat grid with a stable
   * video → image → audio order, so picking a type reflows same-size cards
   * instead of shuffling grouped sections around — no layout jumps.
   */
  type MediaFilter = "all" | "video" | "image" | "audio";
  const [chosenFilter, setFilter] = useState<MediaFilter>("all");

  const filter = mode === "music" ? "audio" : chosenFilter;
  const videos = project.mediaAssets.filter((a) => a.type === "video");
  const audios = project.mediaAssets.filter((a) => a.type === "audio");
  const images = project.mediaAssets.filter((a) => a.type === "image");
  const isEmpty = mode === "music" ? audios.length === 0 : project.mediaAssets.length === 0;
  const filterEmpty =
    (filter === "video" && videos.length === 0) ||
    (filter === "image" && images.length === 0) ||
    (filter === "audio" && audios.length === 0);

  const visible =
    filter === "video"
      ? videos
      : filter === "image"
        ? images
        : filter === "audio"
          ? audios
          : [...videos, ...images, ...audios];

  const receive = async (files: FileList | null) => {
    setDragging(false);
    if (files?.length) await importFiles(files);
  };

  // "Main video" means the base lane. Until it has footage there is nothing
  // to overlay, so overlay actions would be a lie and first use leads.
  const hasVisualContent = project.tracks.some((t) => t.type === "video" && t.clips.length > 0);
  const needsMainVideo = mode === "media" && !hasVisualContent;

  const place = (run: () => void) => () => {
    playbackController.pause();
    run();
  };

  const actionsFor = (asset: MediaAsset): PlaceAction[] => {
    const toVideo: PlaceAction = {
      label: "Add to video",
      describe: `Add ${asset.name} to the main video`,
      run: place(() => addAssetToTimeline(asset.id)),
    };
    const overlay = (label: string): PlaceAction => ({
      label,
      describe: `Add ${asset.name} as an overlay at ${here}`,
      run: place(() => addOverlayAtPlayhead(asset.id)),
    });
    if (asset.type === "audio") {
      return [{
        label: "Add music here",
        describe: `Add ${asset.name} as music at ${here}`,
        run: place(() => addAssetToTimeline(asset.id)),
      }];
    }
    if (!hasVisualContent) return [toVideo];
    if (asset.type === "image") return [overlay("Add overlay here")];
    return [{ ...toVideo, label: "To video" }, overlay("Overlay here")];
  };

  const pickMainVideo = async (files: FileList | null) => {
    setDragging(false);
    if (files?.length) await addMainVideo(files);
  };

  return (
    <div
      className="space-y-3"
      onDragOver={(e) => {
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(e) => {
        e.preventDefault();
        void receive(e.dataTransfer.files);
      }}
    >
      {/* Compact header — title left, Import right. Everything the old panel
          said in three paragraphs is now said by the grid itself. */}
      <header className="flex items-center gap-2">
        <h2 className="flex shrink-0 items-center gap-1.5 text-[13px] font-semibold text-ink">
          <span className="text-ink-muted">
            <IconFilm size={15} />
          </span>
          {mode === "music" ? "Music" : "Media"}
        </h2>

        <div className="flex-1" />

        <Button
          size="sm"
          icon={<IconUpload size={14} />}
          disabled={!!importQueue}
          onClick={() => fileInputRef.current?.click()}
        >
          {importQueue
            ? `Importing ${importQueue.done + 1}/${importQueue.total}`
            : "Import"}
        </Button>
      </header>

      {/* "Here" is the playhead. Saying the time turns an abstract label into
          a promise the user can check against the timeline. */}
      {!needsMainVideo && (mode !== "media" || !isEmpty) && (
        <p className="text-2xs text-ink-faint">
          {mode === "music"
            ? `"Add music here" places audio at the playhead (${here}).`
            : `"To video" continues the main video. "Overlay here" adds a layer at ${here}.`}
        </p>
      )}

      {needsMainVideo && (
        <button
          type="button"
          onClick={() => mainVideoInputRef.current?.click()}
          onDragOver={(e) => {
            e.preventDefault();
            e.stopPropagation();
            setDragging(true);
          }}
          onDrop={(e) => {
            e.preventDefault();
            e.stopPropagation();
            void pickMainVideo(e.dataTransfer.files);
          }}
          disabled={!!importQueue}
          className={cx(
            "w-full cursor-pointer rounded-xl border border-dashed px-4 py-8 text-center",
            "transition-colors duration-(--dur-1) disabled:cursor-wait",
            dragging
              ? "border-primary bg-primary-soft"
              : "border-primary-line bg-primary-soft/40 hover:bg-primary-soft",
          )}
        >
          <span className="mx-auto mb-2.5 flex h-10 w-10 items-center justify-center rounded-lg bg-primary text-primary-foreground">
            <IconFilm size={18} />
          </span>
          <span className="block text-sm font-semibold text-ink">
            {importQueue
              ? `Importing ${importQueue.done + 1} of ${importQueue.total}…`
              : "Add your main video"}
          </span>
          <span className="mt-1 block text-2xs text-ink-faint">
            Imports and places it on the timeline · MP4, WebM, MOV
          </span>
        </button>
      )}

      <input
        ref={mainVideoInputRef}
        type="file"
        accept="video/*,.mp4,.webm,.mov"
        multiple
        hidden
        onChange={async (e) => {
          await pickMainVideo(e.target.files);
          e.target.value = "";
        }}
      />

      {mode === "music" && <MusicOnTimeline />}

      {/* Type filter, right-aligned directly under the header. Counts turn it
          into an inventory: you can see a type is missing (or how loaded it
          is) without scrolling the grid. */}
      {!isEmpty && mode === "media" && (
        <div className="flex justify-end">
          <Segmented
            size="sm"
            ariaLabel="Filter media by type"
            value={filter}
            onChange={setFilter}
            options={[
              {
                value: "all",
                title: `All — ${project.mediaAssets.length}`,
                label: (
                  <SegmentIcon
                    icon={<IconLayers size={12} />}
                    count={project.mediaAssets.length}
                  />
                ),
              },
              {
                value: "video",
                title: `Video — ${videos.length}`,
                label: <SegmentIcon icon={<IconFilm size={12} />} count={videos.length} />,
              },
              {
                value: "image",
                title: `Images — ${images.length}`,
                label: <SegmentIcon icon={<IconImage size={12} />} count={images.length} />,
              },
              {
                value: "audio",
                title: `Audio — ${audios.length}`,
                label: <SegmentIcon icon={<IconMusic size={12} />} count={audios.length} />,
              },
            ]}
          />
        </div>
      )}

      <input
        ref={fileInputRef}
        type="file"
        accept="video/*,audio/*,image/*,.mp4,.webm,.mov,.jpg,.jpeg,.png,.webp,.gif,.avif"
        multiple
        hidden
        onChange={async (e) => {
          await receive(e.target.files);
          e.target.value = "";
        }}
      />

      {/* The dropzone only exists while the panel is empty — after that the
          header's Import button takes over and the grid claims the space.
          Files can still be dropped anywhere in the panel at any time. */}
      {isEmpty && needsMainVideo ? null : isEmpty ? (
        <button
          onClick={() => fileInputRef.current?.click()}
          className={cx(
            "w-full cursor-pointer rounded-xl border border-dashed py-10",
            "transition-colors duration-(--dur-1)",
            dragging
              ? "border-primary bg-primary-soft"
              : "border-line bg-muted hover:border-line-strong hover:bg-surface-3",
          )}
        >
          <span
            className={cx(
              "mx-auto mb-2.5 flex h-10 w-10 items-center justify-center rounded-lg border transition-colors duration-(--dur-1)",
              dragging
                ? "border-primary-line bg-primary text-primary-foreground"
                : "border-line bg-surface-3 text-ink-muted",
            )}
          >
            <IconUpload size={18} />
          </span>
          <span className="block text-[13px] font-medium text-ink">
            {importQueue
              ? `Importing ${importQueue.done + 1} of ${importQueue.total}…`
              : dragging
                ? "Drop to import"
                : mode === "music"
                  ? "Import music"
                  : "Import your footage"}
          </span>
          <span className="mt-1 block text-2xs text-ink-faint">
            {mode === "music"
              ? "MP3, WAV, M4A — or any file with audio"
              : "Video · Images · Audio — MP4, WebM, MOV, PNG, JPG"}
          </span>
        </button>
      ) : (
        <div
          className={cx(
            "grid grid-cols-2 gap-2 transition-shadow duration-(--dur-1)",
            dragging && "rounded-lg ring-1 ring-primary",
          )}
        >
          {importQueue?.names.map((name) => (
            <div key={`pending-${name}`} className="group/card relative">
              <span className="relative flex h-[72px] w-full items-center justify-center overflow-hidden rounded-lg bg-sunken ring-1 ring-inset ring-line-subtle">
                <span className="shimmer h-full w-full" />
              </span>
              <span className="mt-1.5 block truncate text-2xs font-medium text-ink-muted" title={name}>
                {name}
              </span>
              <span className="block truncate font-mono text-[10px] text-ink-faint">
                Importing…
              </span>
            </div>
          ))}
          {visible.map((asset) => (
            <AssetCard
              key={asset.id}
              asset={asset}
              thumb={filmstrips[asset.id]?.[0]}
              contain={asset.type === "image"}
              fallbackIcon={
                asset.type === "image" ? (
                  <IconImage size={16} />
                ) : asset.type === "audio" ? (
                  <IconMusic size={16} />
                ) : undefined
              }
              tint={asset.type === "audio" ? "var(--track-audio)" : undefined}
              meta={
                asset.type === "audio"
                  ? [`${(asset.sizeBytes / 1_000_000).toFixed(1)} MB`]
                  : [
                      `${asset.metadata.width}×${asset.metadata.height}`,
                      asset.type === "video"
                        ? asset.metadata.fps
                          ? `${Math.round(asset.metadata.fps)}fps`
                          : null
                        : "Still",
                    ]
              }
              actions={actionsFor(asset)}
              onRemove={() => removeAsset(asset.id)}
            />
          ))}
        </div>
      )}

      {/* A type filter that matches nothing says so, instead of leaving a
          silent blank panel. */}
      {filterEmpty && (
        <p className="px-1 text-center text-2xs text-ink-faint">
          Nothing of this type in the library yet — use Import above.
        </p>
      )}
    </div>
  );
}

/** Icon + count for the header filter segments. */
function SegmentIcon({ icon, count }: { icon: React.ReactNode; count: number }) {
  return (
    <span className="flex items-center gap-1">
      {icon}
      <span className="font-mono text-[9px] leading-none tabular-nums opacity-70">
        {count}
      </span>
    </span>
  );
}

/**
 * One library item as a fixed-size grid card.
 *
 * The uniform tile height (h-[72px]) is the anti-jump contract: every asset
 * type renders in exactly the same footprint, so switching the type filter
 * (or importing a new file) reflows the grid without resizing anything.
 * Video thumbnails crop to fill, stills letterbox into place, audio gets an
 * icon tile with its duration badge.
 */
function AssetCard({
  asset,
  thumb,
  meta,
  fallbackIcon,
  tint,
  contain = false,
  actions,
  onRemove,
}: {
  asset: MediaAsset;
  thumb?: string;
  meta: Array<string | null>;
  fallbackIcon?: React.ReactNode;
  tint?: string;
  contain?: boolean;
  actions: PlaceAction[];
  onRemove: () => void;
}) {
  const duration = formatTimecode(asset.metadata.durationUs, false);
  const parts = meta.filter(Boolean) as string[];

  return (
    <div className="group/card relative">
      <button
        onClick={actions[0].run}
        draggable
        onDragStart={(e) => {
          // Native DnD bridge to the timeline rows: the carried payload is
          // the asset id; the receiving track row resolves the drop time.
          e.dataTransfer.setData("text/x-asset-id", asset.id);
          e.dataTransfer.effectAllowed = "copy";
          // Parked in the store as well, because `dragover` cannot read
          // dataTransfer data in every engine — and without knowing WHICH
          // asset, the drop preview cannot show its real length or name.
          useEditorStore.getState().setDraggingAsset(asset.id);
        }}
        onDragEnd={() => {
          const store = useEditorStore.getState();
          store.setDraggingAsset(null);
          store.setPhantomLane(null);
          store.setTimelineDragPreview(null);
        }}
        aria-label={actions[0].describe}
        title={`${actions[0].describe}, or drag onto a timeline lane`}
        className={cx(
          "block w-full cursor-pointer rounded-lg text-left",
          "focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring",
        )}
      >
        {/* Thumbnail — fixed height, no matter the source aspect ratio. */}
        <span className="relative flex h-[72px] w-full items-center justify-center overflow-hidden rounded-lg bg-sunken ring-1 ring-inset ring-line-subtle transition-shadow duration-(--dur-1) group-hover/card:ring-line-strong">
          {thumb ? (
            <img
              src={thumb}
              alt=""
              className={cx(
                "h-full w-full",
                contain ? "object-contain" : "object-cover",
              )}
              draggable={false}
            />
          ) : fallbackIcon ? (
            <span style={{ color: tint ?? "var(--text-faint)" }}>{fallbackIcon}</span>
          ) : (
            <span className="shimmer h-full w-full" />
          )}

          {asset.metadata.durationUs > 0 && (
            <span className="absolute bottom-1 right-1 rounded-[4px] bg-black/75 px-1 font-mono text-[9px] tabular-nums text-white/90">
              {duration}
            </span>
          )}
        </span>

        {/* Identity — name, then one metadata line, both clamped to exactly
            one row so a long filename can never change the card height. */}
        <span className="mt-1.5 block truncate text-2xs font-medium text-ink" title={asset.name}>
          {asset.name}
        </span>
        <span className="block truncate font-mono text-[10px] tabular-nums text-ink-faint">
          {parts.join(" · ")}
        </span>
      </button>

      {/* Explicit placement. Fixed height whatever the count, so cards of
          every type keep one footprint (the anti-jump contract above). */}
      <span className="mt-1.5 flex h-11 gap-1 sm:h-7">
        {actions.map((a, i) => (
          <button
            key={a.label}
            type="button"
            onClick={a.run}
            aria-label={a.describe}
            title={a.describe}
            className={cx(
              "min-w-0 flex-1 cursor-pointer truncate rounded-md border px-1.5 text-[11px] font-medium",
              "transition-colors duration-(--dur-1) focus-visible:outline-2 focus-visible:outline-primary",
              i === 0
                ? "border-primary-line bg-primary-soft text-primary hover:bg-primary-soft/80"
                : "border-line bg-surface-2 text-ink-muted hover:bg-surface-3 hover:text-ink",
            )}
          >
            {a.label}
          </button>
        ))}
      </span>

      {/* Destructive action sits outside the add button so a stray click on
          the card can never delete the asset. */}
      <span className="absolute right-1.5 top-1.5 opacity-0 transition-opacity duration-(--dur-1) group-hover/card:opacity-100 group-focus-within/card:opacity-100">
        <IconButton
          label={`Remove ${asset.name} from project`}
          icon={<IconTrash size={12} />}
          size="sm"
          onClick={onRemove}
          tooltipSide="left"
          className="border-0 bg-black/60 text-white hover:bg-black/80 hover:text-danger"
        />
      </span>
    </div>
  );
}

/**
 * Music that is already on the timeline, with its level and lane mute right
 * here — so adjusting music never depends on finding a thin audio clip in
 * the timeline first. Level is per clip (`clip.gain`); mute is per lane.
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
    <section aria-label="Music on the timeline" className="space-y-2 rounded-lg border border-line bg-surface-2 p-3">
      <h3 className="text-2xs font-semibold uppercase tracking-[0.09em] text-ink-muted">On the timeline</h3>
      {lanes.map((lane) => (
        <div key={lane.id} className="space-y-1.5">
          <div className="flex items-center gap-2">
            <span className="min-w-0 flex-1 truncate text-xs font-medium text-ink">{lane.name}</span>
            <button
              type="button"
              onClick={() => toggleTrackMuted(lane.id)}
              aria-pressed={!!lane.muted}
              aria-label={lane.muted ? `Unmute ${lane.name}` : `Mute ${lane.name}`}
              className={cx(
                "flex h-8 items-center gap-1 rounded-md border px-2 text-[11px] font-medium",
                lane.muted ? "border-danger/40 text-danger" : "border-line text-ink-muted hover:text-ink",
              )}
            >
              {lane.muted ? <IconVolumeMute size={13} /> : <IconVolume size={13} />}
              {lane.muted ? "Muted" : "Mute"}
            </button>
          </div>
          {[...lane.clips].sort((a, b) => a.startUs - b.startUs).map((clip) => {
            const asset = project.mediaAssets.find((a) => a.id === clip.assetId);
            const gain = clip.gain ?? 1;
            return (
              <div
                key={clip.id}
                className={cx(
                  "space-y-1 rounded-md px-2 py-1.5",
                  clip.id === selectedClipId ? "bg-primary-soft" : "bg-surface-1",
                )}
              >
                <button
                  type="button"
                  onClick={() => setSelectedClip(clip.id)}
                  className="flex w-full items-baseline gap-2 text-left"
                  aria-label={`Select ${asset?.name ?? "audio clip"} at ${formatTimecode(clip.startUs, false)}`}
                >
                  <span className="min-w-0 flex-1 truncate text-2xs text-ink">{asset?.name ?? "Audio"}</span>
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
                    className="h-6 min-w-0 flex-1 accent-[var(--track-audio)]"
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
