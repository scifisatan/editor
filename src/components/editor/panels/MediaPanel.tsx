"use client";

import { useRef } from "react";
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
      <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--text-dim)]">
        Media
      </h2>

      <button
        onClick={() => fileInputRef.current?.click()}
        onDragOver={(e) => e.preventDefault()}
        onDrop={async (e) => {
          e.preventDefault();
          if (e.dataTransfer.files.length) await importFiles(e.dataTransfer.files);
        }}
        className="w-full border border-dashed border-[var(--border)] rounded-xl px-4 py-6 text-sm text-[var(--text-dim)] hover:text-white hover:border-[var(--accent)] transition-colors"
      >
        <div className="text-2xl mb-2">＋</div>
        <span className="font-medium">Import Media</span>
        <p className="text-[11px] mt-1.5 opacity-70">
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
              className="group bg-[var(--panel-2)] border border-[var(--border)] rounded-xl overflow-hidden hover:border-white/20 transition-colors"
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
                  <button
                    onClick={() => removeAsset(asset.id)}
                    title="Remove asset"
                    className="px-2 rounded-md text-[var(--text-dim)] hover:text-[var(--danger)] hover:bg-white/5 text-xs"
                  >
                    ✕
                  </button>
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
            className="bg-[var(--panel-2)] border border-[var(--border)] rounded-xl p-2.5 hover:border-white/20 transition-colors"
          >
            <div className="flex items-center gap-2">
              <div className="w-8 h-8 rounded-lg bg-black/40 flex items-center justify-center text-sm">
                🎵
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-xs font-medium truncate">{asset.name}</p>
                <p className="text-[10px] text-[var(--text-dim)]">
                  {formatTimecode(asset.metadata.durationUs)}
                </p>
              </div>
              <button
                onClick={() => removeAsset(asset.id)}
                title="Remove asset"
                className="px-1.5 text-[var(--text-dim)] hover:text-[var(--danger)] text-xs"
              >
                ✕
              </button>
            </div>
            <button
              onClick={() => {
                addAssetToTimeline(asset.id);
                playbackController.pause();
              }}
              className="mt-2 w-full btn-accent text-[11px] font-semibold rounded-md py-1.5"
            >
              Add to timeline
            </button>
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
      <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-dim)] mb-2">
        {title}
      </h3>
      {count === 0 ? (
        <p className="text-[11px] text-[var(--text-dim)]">{emptyText}</p>
      ) : (
        <div className="space-y-3">{children}</div>
      )}
    </div>
  );
}
