"use client";

import { useRef, useState } from "react";
import {
  useEditorStore,
  playbackController,
} from "@/lib/stores/editorStore";
import type { MediaAsset } from "@/lib/editor/model/types";
import { formatTimecode } from "@/lib/editor/model/defaults";
import AudioClipInspector from "./AudioClipInspector";
import { IconButton, PanelHeader, SectionLabel, cx } from "@/components/ui";
import {
  IconFilm,
  IconImage,
  IconMusic,
  IconPlus,
  IconTrash,
  IconUpload,
} from "@/components/icons";

export default function MediaPanel() {
  const project = useEditorStore((s) => s.project);
  const importFiles = useEditorStore((s) => s.importFiles);
  const addAssetToTimeline = useEditorStore((s) => s.addAssetToTimeline);
  const removeAsset = useEditorStore((s) => s.removeAsset);
  const filmstrips = useEditorStore((s) => s.filmstrips);
  const selectedClipId = useEditorStore((s) => s.selectedClipId);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);

  // A selected audio clip gets its inspector here, since this panel already
  // owns audio. Video clips are edited on the timeline itself.
  const selectedAudioClipId = project.tracks
    .find((t) => t.type === "audio")
    ?.clips.find((c) => c.id === selectedClipId)?.id;

  const videos = project.mediaAssets.filter((a) => a.type === "video");
  const audios = project.mediaAssets.filter((a) => a.type === "audio");
  const images = project.mediaAssets.filter((a) => a.type === "image");
  const isEmpty = project.mediaAssets.length === 0;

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
      className="space-y-5"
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
      <PanelHeader
        icon={<IconFilm size={15} />}
        title="Media"
        description="Everything you import lives here. Drop files anywhere in this panel."
      />

      {/* Dropzone. It grows into the empty panel and shrinks to a strip once
          there is a library to look at — the invitation only needs to be loud
          while there is nothing else to see. */}
      <button
        onClick={() => fileInputRef.current?.click()}
        className={cx(
          "group relative w-full cursor-pointer overflow-hidden rounded-xl border border-dashed px-4",
          "transition-colors duration-(--dur-1)",
          isEmpty ? "py-8" : "py-4",
          dragging
            ? "border-primary bg-primary-soft"
            : "border-line bg-muted hover:border-line-strong hover:bg-surface-3",
        )}
      >
        <span
          className={cx(
            "mx-auto flex items-center justify-center rounded-lg border transition-colors duration-(--dur-1)",
            isEmpty ? "mb-2.5 h-10 w-10" : "mb-2 h-8 w-8",
            dragging
              ? "border-primary-line bg-primary text-primary-foreground"
              : "border-line bg-surface-3 text-ink-muted group-hover:text-ink",
          )}
        >
          <IconUpload size={isEmpty ? 18 : 15} />
        </span>
        <span className="block text-[13px] font-medium text-ink">
          {dragging ? "Drop to import" : isEmpty ? "Import your footage" : "Import more"}
        </span>
        {isEmpty && (
          <span className="mt-1 block text-2xs text-ink-faint">
            Video · Audio · Images — MP4, WebM, MOV, PNG, JPG
          </span>
        )}
      </button>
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

      {/* One empty state, not three. The old panel stacked "No video yet",
          "No images yet" and "No audio yet" under a dropzone that had already
          said the same thing — three dashed boxes of pure restatement. */}
      {isEmpty ? (
        <p className="px-1 text-center text-2xs leading-relaxed text-ink-faint">
          Clips, stills and music all land here. Add one to the timeline to
          start cutting — everything stays on your machine.
        </p>
      ) : (
        <div className="space-y-5">
          {videos.length > 0 && (
            <AssetSection label="Video" count={videos.length}>
              {videos.map((asset) => (
                <AssetRow
                  key={asset.id}
                  asset={asset}
                  thumb={filmstrips[asset.id]?.[0]}
                  // Four facts overflowed 168px and truncated mid-word, which
                  // made the useful ones unreadable to save the ones nobody
                  // scans. Resolution and frame rate identify a clip; codec and
                  // byte size live in the tooltip.
                  meta={[
                    `${asset.metadata.width}×${asset.metadata.height}`,
                    asset.metadata.fps ? `${Math.round(asset.metadata.fps)}fps` : null,
                  ]}
                  detail={[
                    (asset.metadata.codec ?? "?").toUpperCase(),
                    `${(asset.sizeBytes / 1_000_000).toFixed(1)} MB`,
                  ].join(" · ")}
                  onAdd={() => add(asset.id)}
                  onRemove={() => removeAsset(asset.id)}
                />
              ))}
            </AssetSection>
          )}

          {images.length > 0 && (
            <AssetSection label="Images" count={images.length}>
              {images.map((asset) => (
                <AssetRow
                  key={asset.id}
                  asset={asset}
                  thumb={filmstrips[asset.id]?.[0]}
                  fallbackIcon={<IconImage size={15} />}
                  contain
                  meta={[
                    `${asset.metadata.width}×${asset.metadata.height}`,
                    "Still",
                  ]}
                  onAdd={() => add(asset.id)}
                  onRemove={() => removeAsset(asset.id)}
                />
              ))}
            </AssetSection>
          )}

          {audios.length > 0 && (
            <AssetSection label="Audio" count={audios.length}>
              {audios.map((asset) => (
                <AssetRow
                  key={asset.id}
                  asset={asset}
                  fallbackIcon={<IconMusic size={15} />}
                  tint="var(--track-audio)"
                  meta={[`${(asset.sizeBytes / 1_000_000).toFixed(1)} MB`]}
                  onAdd={() => add(asset.id)}
                  onRemove={() => removeAsset(asset.id)}
                />
              ))}
            </AssetSection>
          )}
        </div>
      )}

      {selectedAudioClipId && <AudioClipInspector clipId={selectedAudioClipId} />}
    </div>
  );
}

function AssetSection({
  label,
  count,
  children,
}: {
  label: string;
  count: number;
  children: React.ReactNode;
}) {
  return (
    <section>
      <SectionLabel
        trailing={
          <span className="font-mono text-2xs tabular-nums text-ink-faint">{count}</span>
        }
      >
        {label}
      </SectionLabel>
      <div className="space-y-1">{children}</div>
    </section>
  );
}

/**
 * One library item as a compact row.
 *
 * The card version gave every asset a full-bleed 16:9 thumbnail and its own
 * full-width cobalt button, so two clips filled the sidebar and a library of
 * any size became a column of competing calls to action. Cobalt is supposed
 * to mean "the one thing to press on this screen"; it cannot also mean "any
 * of these fifteen rows". Here the row itself is the button, the thumbnail is
 * sized to identify rather than to impress, and destructive actions stay out
 * of the way until you hover.
 */
function AssetRow({
  asset,
  thumb,
  meta,
  detail,
  fallbackIcon,
  tint,
  contain = false,
  onAdd,
  onRemove,
}: {
  asset: MediaAsset;
  thumb?: string;
  meta: Array<string | null>;
  /** Secondary facts, surfaced on hover rather than competing for the row. */
  detail?: string;
  fallbackIcon?: React.ReactNode;
  tint?: string;
  contain?: boolean;
  onAdd: () => void;
  onRemove: () => void;
}) {
  const duration = formatTimecode(asset.metadata.durationUs, false);
  const parts = meta.filter(Boolean) as string[];

  return (
    <div className="group/asset relative">
      <button
        onClick={onAdd}
        draggable
        onDragStart={(e) => {
          // Native DnD bridge to the timeline rows: the carried payload is
          // the asset id; the receiving track row resolves the drop time.
          e.dataTransfer.setData("text/x-asset-id", asset.id);
          e.dataTransfer.effectAllowed = "copy";
        }}
        aria-label={`Add ${asset.name} to timeline`}
        title="Click to add at the playhead, or drag onto a timeline lane"
        className={cx(
          "flex w-full cursor-pointer items-center gap-2.5 rounded-lg border border-transparent p-1.5 pr-9 text-left",
          "transition-colors duration-(--dur-1)",
          "hover:border-line hover:bg-surface-2",
          "focus-visible:border-ring focus-visible:bg-surface-2",
        )}
      >
        {/* Thumbnail */}
        <span className="relative flex h-11 w-[68px] shrink-0 items-center justify-center overflow-hidden rounded-md bg-sunken ring-1 ring-inset ring-line-subtle">
          {thumb ? (
            // eslint-disable-next-line @next/next/no-img-element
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
            <span className="absolute bottom-0.5 right-0.5 rounded-[4px] bg-black/75 px-1 font-mono text-[9px] tabular-nums text-white/90">
              {duration}
            </span>
          )}
        </span>

        {/* Identity */}
        <span className="min-w-0 flex-1">
          <span
            className="block truncate text-xs font-medium text-ink"
            title={detail ? `${asset.name} — ${detail}` : asset.name}
          >
            {asset.name}
          </span>
          <span className="mt-0.5 block truncate font-mono text-[10px] tabular-nums text-ink-faint">
            {parts.join(" · ")}
          </span>
        </span>

        {/* Affordance for what the row does, revealed on hover. */}
        <span
          aria-hidden
          className="absolute right-9 flex h-6 w-6 items-center justify-center rounded-md bg-surface-4 text-ink opacity-0 transition-opacity duration-(--dur-1) group-hover/asset:opacity-100"
        >
          <IconPlus size={13} />
        </span>
      </button>

      {/* Destructive action sits outside the add button so a stray click on
          the row can never delete the asset. */}
      <span className="absolute right-1.5 top-1/2 -translate-y-1/2 opacity-0 transition-opacity duration-(--dur-1) group-hover/asset:opacity-100 group-focus-within/asset:opacity-100">
        <IconButton
          label={`Remove ${asset.name} from project`}
          icon={<IconTrash size={13} />}
          size="sm"
          onClick={onRemove}
          className="hover:text-danger"
          tooltipSide="left"
        />
      </span>
    </div>
  );
}
