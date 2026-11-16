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
} from "@/components/icons";

export default function MediaPanel({ mode = "media" }: { mode?: "media" | "overlays" | "music" }) {
  const project = useEditorStore((s) => s.project);
  const importFiles = useEditorStore((s) => s.importFiles);
  const addAssetToTimeline = useEditorStore((s) => s.addAssetToTimeline);
  const removeAsset = useEditorStore((s) => s.removeAsset);
  const filmstrips = useEditorStore((s) => s.filmstrips);
  const importQueue = useEditorStore((s) => s.importQueue);
  const fileInputRef = useRef<HTMLInputElement>(null);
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
  const isEmpty = mode === "music" ? audios.length === 0 : mode === "overlays" ? videos.length + images.length === 0 : project.mediaAssets.length === 0;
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
          : mode === "overlays" ? [...videos, ...images] : [...videos, ...images, ...audios];

  const receive = async (files: FileList | null) => {
    setDragging(false);
    if (files?.length) await importFiles(files);
  };

  const add = (assetId: string) => {
    addAssetToTimeline(assetId);
    playbackController.pause();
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
          {mode === "music" ? "Music" : mode === "overlays" ? "Overlays" : "Media"}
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
      {isEmpty ? (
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
                : "Import your footage"}
          </span>
          <span className="mt-1 block text-2xs text-ink-faint">
            Video · Images · Audio — MP4, WebM, MOV, PNG, JPG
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
              onAdd={() => add(asset.id)}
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
  onAdd,
  onRemove,
}: {
  asset: MediaAsset;
  thumb?: string;
  meta: Array<string | null>;
  fallbackIcon?: React.ReactNode;
  tint?: string;
  contain?: boolean;
  onAdd: () => void;
  onRemove: () => void;
}) {
  const duration = formatTimecode(asset.metadata.durationUs, false);
  const parts = meta.filter(Boolean) as string[];

  return (
    <div className="group/card relative">
      <button
        onClick={onAdd}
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
        aria-label={`Add ${asset.name} to timeline`}
        title="Click to add at the playhead, or drag onto a timeline lane"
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
