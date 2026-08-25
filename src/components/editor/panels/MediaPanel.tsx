"use client";

import { useRef, useState } from "react";
import { useEditorStore, getFileForAsset, playbackController } from "@/lib/stores/editorStore";
import { formatTimecode } from "@/lib/editor/model/defaults";

export default function MediaPanel() {
  const project = useEditorStore((s) => s.project);
  const importFiles = useEditorStore((s) => s.importFiles);
  const addAssetToTimeline = useEditorStore((s) => s.addAssetToTimeline);
  const removeAsset = useEditorStore((s) => s.removeAsset);
  const filmstrips = useEditorStore((s) => s.filmstrips);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const videos = project.mediaAssets.filter((a) => a.type === "video");
  const audios = project.mediaAssets.filter((a) => a.type === "audio");

  return (
    <div
      className="space-y-5"
      onDragOver={(e) => e.preventDefault()}
      onDrop={async (e) => {
        e.preventDefault();
        if (e.dataTransfer.files.length) await importFiles(e.dataTransfer.files);
      }}
    >
      <div>
        <h2 className="text-base font-semibold tracking-[-0.03em]">Media library</h2>
        <p className="text-[11px] leading-relaxed text-[var(--text-dim)] mt-1">Bring in your source clips and build the story from here.</p>
      </div>

      <button
        onClick={() => fileInputRef.current?.click()}
        onDragOver={(e) => e.preventDefault()}
        onDrop={async (e) => {
          e.preventDefault();
          if (e.dataTransfer.files.length) await importFiles(e.dataTransfer.files);
        }}
        className="w-full border border-dashed border-[var(--border-strong)] bg-[var(--panel-raised)]/60 rounded-2xl px-4 py-7 text-sm text-[var(--text-dim)] hover:text-white hover:border-[var(--accent)] hover:bg-[var(--accent-soft)] transition-colors"
      >
        <div className="w-9 h-9 rounded-xl border border-[var(--border)] bg-[var(--panel-2)] flex items-center justify-center mx-auto mb-2.5 text-xl text-[var(--accent)]">＋</div>
        <span className="font-semibold">Import media</span>
        <p className="text-[11px] mt-1.5 text-[var(--text-faint)]">
          Drop video or audio here · MP4 · WebM
        </p>
      </button>
      <input
        ref={fileInputRef}
        type="file"
        accept="video/*,audio/*,.mp4,.webm,.mov"
        multiple
        hidden
        onChange={async (e) => {
          if (e.target.files?.length) await importFiles(e.target.files);
          e.target.value = "";
        }}
      />

      <MediaSection title="Videos" emptyText="No videos imported yet." count={videos.length}>
        {videos.map((asset) => {
          const thumb = filmstrips[asset.id]?.[0];
          return (
            <div
              key={asset.id}
            className="group bg-[var(--panel-raised)] border border-[var(--border)] rounded-xl overflow-hidden hover:border-[var(--border-strong)] transition-colors"
            >
              <div className="aspect-video bg-black relative flex items-center justify-center">
                {thumb ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={thumb} alt="" className="w-full h-full object-cover opacity-90" />
                ) : (
                  <span className="text-[var(--text-dim)] text-xs">Loading…</span>
                )}
                <span className="absolute bottom-1.5 right-1.5 text-[10px] font-mono bg-black/70 rounded px-1.5 py-0.5">
                  {formatTimecode(asset.metadata.durationUs)}
                </span>
              </div>
              <div className="p-2.5">
                <p className="text-xs font-medium truncate">{asset.name}</p>
                <p className="text-[10px] text-[var(--text-dim)] mt-0.5">
                  {asset.metadata.width}×{asset.metadata.height} ·{" "}
                  {(asset.metadata.codec ?? "?").toUpperCase()}
                  {asset.metadata.fps ? ` · ${Math.round(asset.metadata.fps)}fps` : ""}
                  {getFileForAsset(asset.id)
                    ? ` · ${(asset.sizeBytes / 1_000_000).toFixed(1)} MB`
                    : ""}
                </p>
                <div className="flex gap-1.5 mt-2">
                  <button
                    onClick={() => {
                      addAssetToTimeline(asset.id);
                      playbackController.pause();
                    }}
                    className="flex-1 btn-accent text-[11px] font-semibold rounded-md py-1.5"
                  >
                    Add to timeline
                  </button>
                  <RemoveAssetButton assetId={asset.id} onRemove={removeAsset} />
                </div>
              </div>
            </div>
          );
        })}
      </MediaSection>

      <MediaSection title="Audio" emptyText="No audio imported yet." count={audios.length}>
        {audios.map((asset) => (
          <div
            key={asset.id}
          className="bg-[var(--panel-raised)] border border-[var(--border)] rounded-xl p-2.5 flex items-center gap-2"
          >
            <div className="w-8 h-8 rounded-lg bg-black/40 flex items-center justify-center text-sm">
              🎵
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-xs font-medium truncate">{asset.name}</p>
              <p className="text-[10px] text-[var(--text-dim)]">
                {formatTimecode(asset.metadata.durationUs)}
              </p>
            </div>
            <RemoveAssetButton assetId={asset.id} onRemove={removeAsset} />
          </div>
        ))}
      </MediaSection>
    </div>
  );
}

function MediaSection({
  title,
  emptyText,
  count,
  children,
}: {
  title: string;
  emptyText: string;
  count: number;
  children: React.ReactNode;
}) {
  return (
    <div>
      <h3 className="eyebrow flex items-center justify-between mb-2">
        <span>{title}</span><span className="text-[var(--text-faint)] tabular-nums">{count}</span>
      </h3>
      {count === 0 ? (
        <p className="text-[11px] text-[var(--text-dim)]">{emptyText}</p>
      ) : (
        <div className="space-y-3">{children}</div>
      )}
    </div>
  );
}

/**
 * Removing an asset also deletes every clip cut from it, which is not
 * recoverable from the media list alone — so the button asks first and says
 * exactly what will go.
 */
function RemoveAssetButton({
  assetId,
  onRemove,
}: {
  assetId: string;
  onRemove: (assetId: string) => void;
}) {
  const [confirming, setConfirming] = useState(false);
  const clipCount = useEditorStore((s) =>
    s.project.tracks.reduce(
      (n, track) => n + track.clips.filter((c) => c.assetId === assetId).length,
      0,
    ),
  );

  if (!confirming) {
    return (
      <button
        onClick={() => setConfirming(true)}
        title="Remove asset"
        aria-label="Remove asset"
        className="px-2 rounded-md text-[var(--text-dim)] hover:text-[var(--danger)] hover:bg-white/5 text-xs"
      >
        ✕
      </button>
    );
  }

  return (
    <span className="flex items-center gap-1.5">
      <button
        onClick={() => onRemove(assetId)}
        className="px-2 py-1 rounded-md bg-[var(--danger)] text-[11px] font-semibold text-black"
      >
        {clipCount > 0
          ? `Remove + ${clipCount} clip${clipCount === 1 ? "" : "s"}`
          : "Remove"}
      </button>
      <button
        onClick={() => setConfirming(false)}
        className="px-1.5 py-1 rounded-md text-[11px] text-[var(--text-dim)] hover:text-white"
      >
        Cancel
      </button>
    </span>
  );
}
