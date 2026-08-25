"use client";

import { useRef, useState } from "react";
import {
  useEditorStore,
  getFileForAsset,
  playbackController,
} from "@/lib/stores/editorStore";
import { formatTimecode } from "@/lib/editor/model/defaults";
import AudioClipInspector from "./AudioClipInspector";
import {
  Button,
  EmptyState,
  IconButton,
  PanelHeader,
  SectionLabel,
  cx,
} from "@/components/ui";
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

  const receive = async (files: FileList | null) => {
    setDragging(false);
    if (files?.length) await importFiles(files);
  };

  return (
    <div
      className="space-y-6"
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

      {/* Dropzone */}
      <button
        onClick={() => fileInputRef.current?.click()}
        className={cx(
          "group relative w-full overflow-hidden rounded-lg border border-dashed px-4 py-7",
          "transition-all duration-200 ease-out",
          dragging
            ? "border-accent bg-accent-soft"
            : "border-line bg-surface-2 hover:border-line-strong hover:bg-surface-3",
        )}
      >
        <span
          className={cx(
            "mx-auto mb-2.5 flex h-10 w-10 items-center justify-center rounded-md border transition-all duration-200",
            dragging
              ? "border-accent-line bg-accent text-accent-fg"
              : "border-line bg-surface-3 text-ink-muted group-hover:text-ink",
          )}
        >
          <IconUpload size={18} />
        </span>
        <span className="block text-[13px] font-medium text-ink">
          {dragging ? "Drop to import" : "Import media"}
        </span>
        <span className="mt-1 block text-2xs text-ink-faint">
          Video · Audio · Images · MP4 · WebM · MOV · PNG · JPG
        </span>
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

      {/* Videos */}
      <section>
        <SectionLabel
          trailing={
            videos.length > 0 ? (
              <span className="font-mono text-2xs text-ink-faint tabular-nums">
                {videos.length}
              </span>
            ) : undefined
          }
        >
          Video
        </SectionLabel>

        {videos.length === 0 ? (
          <EmptyState icon={<IconFilm size={22} />} title="No video yet" hint="Import a clip to start cutting." />
        ) : (
          <div className="space-y-2.5">
            {videos.map((asset) => {
              const thumb = filmstrips[asset.id]?.[0];
              const file = getFileForAsset(asset.id);
              return (
                <article
                  key={asset.id}
                  className="group overflow-hidden rounded-lg border border-line bg-surface-2 transition-colors hover:border-line-strong"
                >
                  <div className="relative flex aspect-video items-center justify-center bg-sunken">
                    {thumb ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={thumb}
                        alt=""
                        className="h-full w-full object-cover opacity-90 transition-opacity duration-200 group-hover:opacity-100"
                        draggable={false}
                      />
                    ) : (
                      <div className="h-full w-full shimmer" />
                    )}

                    <span className="absolute bottom-1.5 right-1.5 rounded-[5px] bg-black/75 px-1.5 py-0.5 font-mono text-[10px] tabular-nums text-white backdrop-blur-xs">
                      {formatTimecode(asset.metadata.durationUs, false)}
                    </span>
                  </div>

                  <div className="space-y-2 p-2.5">
                    <p className="truncate text-xs font-medium text-ink" title={asset.name}>
                      {asset.name}
                    </p>

                    <div className="flex flex-wrap gap-1">
                      <Meta>
                        {asset.metadata.width}×{asset.metadata.height}
                      </Meta>
                      <Meta>{(asset.metadata.codec ?? "?").toUpperCase()}</Meta>
                      {asset.metadata.fps ? <Meta>{Math.round(asset.metadata.fps)} fps</Meta> : null}
                      {file ? <Meta>{(asset.sizeBytes / 1_000_000).toFixed(1)} MB</Meta> : null}
                    </div>

                    <div className="flex gap-1.5">
                      <Button
                        variant="primary"
                        size="sm"
                        block
                        icon={<IconPlus size={13} />}
                        onClick={() => {
                          addAssetToTimeline(asset.id);
                          playbackController.pause();
                        }}
                      >
                        Add to timeline
                      </Button>
                      <IconButton
                        label="Remove from project"
                        icon={<IconTrash size={14} />}
                        size="sm"
                        onClick={() => removeAsset(asset.id)}
                        className="hover:text-danger"
                        tooltipSide="top"
                      />
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      {/* Images */}
      <section>
        <SectionLabel
          trailing={
            images.length > 0 ? (
              <span className="font-mono text-2xs text-ink-faint tabular-nums">
                {images.length}
              </span>
            ) : undefined
          }
        >
          Images
        </SectionLabel>

        {images.length === 0 ? (
          <EmptyState icon={<IconImage size={22} />} title="No images yet" hint="Stills land as overlay layers — perfect for picture-in-picture." />
        ) : (
          <div className="grid grid-cols-2 gap-2">
            {images.map((asset) => {
              const thumb = filmstrips[asset.id]?.[0];
              return (
                <article
                  key={asset.id}
                  className="group overflow-hidden rounded-lg border border-line bg-surface-2 transition-colors hover:border-line-strong"
                >
                  <div className="relative flex aspect-video items-center justify-center bg-sunken">
                    {thumb ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={thumb}
                        alt=""
                        className="h-full w-full object-contain opacity-90 transition-opacity duration-200 group-hover:opacity-100"
                        draggable={false}
                      />
                    ) : (
                      <div className="h-full w-full shimmer" />
                    )}
                  </div>
                  <div className="space-y-1.5 p-1.5">
                    <p className="truncate text-2xs font-medium text-ink" title={asset.name}>
                      {asset.name}
                    </p>
                    <div className="flex items-center gap-1">
                      <Button
                        variant="primary"
                        size="sm"
                        block
                        icon={<IconPlus size={12} />}
                        onClick={() => {
                          addAssetToTimeline(asset.id);
                          playbackController.pause();
                        }}
                      >
                        Add
                      </Button>
                      <IconButton
                        label="Remove from project"
                        icon={<IconTrash size={13} />}
                        size="sm"
                        onClick={() => removeAsset(asset.id)}
                        className="hover:text-danger"
                        tooltipSide="top"
                      />
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      {/* Audio */}
      <section>
        <SectionLabel
          trailing={
            audios.length > 0 ? (
              <span className="font-mono text-2xs text-ink-faint tabular-nums">
                {audios.length}
              </span>
            ) : undefined
          }
        >
          Audio
        </SectionLabel>

        {audios.length === 0 ? (
          <EmptyState icon={<IconMusic size={22} />} title="No audio yet" hint="Music and voiceover land here." />
        ) : (
          <div className="space-y-2">
            {audios.map((asset) => (
              <div
                key={asset.id}
                className="group space-y-2 rounded-md border border-line bg-surface-2 p-2 transition-colors hover:border-line-strong"
              >
                <div className="flex items-center gap-2.5">
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-sm bg-surface-3 text-track-audio">
                    <IconMusic size={16} />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-xs font-medium text-ink" title={asset.name}>
                      {asset.name}
                    </p>
                    <p className="font-mono text-2xs text-ink-faint tabular-nums">
                      {formatTimecode(asset.metadata.durationUs, false)}
                    </p>
                  </div>
                  <IconButton
                    label="Remove from project"
                    icon={<IconTrash size={14} />}
                    size="sm"
                    onClick={() => removeAsset(asset.id)}
                    className="opacity-0 transition-opacity hover:text-danger group-hover:opacity-100"
                    tooltipSide="top"
                  />
                </div>
                <Button
                  variant="secondary"
                  size="sm"
                  block
                  icon={<IconPlus size={13} />}
                  onClick={() => {
                    addAssetToTimeline(asset.id);
                    playbackController.pause();
                  }}
                >
                  Add to timeline
                </Button>
              </div>
            ))}
          </div>
        )}
      </section>

      {selectedAudioClipId && <AudioClipInspector clipId={selectedAudioClipId} />}
    </div>
  );
}

function Meta({ children }: { children: React.ReactNode }) {
  return (
    <span className="rounded-[5px] border border-line-subtle bg-surface-3 px-1.5 py-0.5 font-mono text-[10px] tabular-nums text-ink-faint">
      {children}
    </span>
  );
}
