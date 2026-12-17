"use client";

import { useRef, useState } from "react";
import { useEditorStore, playbackController } from "@/lib/stores/editorStore";
import type { MediaAsset } from "@/lib/editor/model/types";
import { formatTimecode } from "@/lib/editor/model/defaults";
import { Button, IconButton, Segmented, cx } from "@/components/ui";
import { IconFilm, IconImage, IconLayers, IconMusic, IconTrash, IconUpload, IconVolume, IconVolumeMute } from "@/components/icons";

interface PlaceAction { label: string; describe: string; run: () => void }

export default function MediaPanel({ mode = "media" }: { mode?: "media" | "music" }) {
  const project = useEditorStore((s) => s.project);
  const here = useEditorStore((s) => formatTimecode(s.playheadUs, false));
  const filmstrips = useEditorStore((s) => s.filmstrips);
  const importQueue = useEditorStore((s) => s.importQueue);
  const { importFiles, addMainVideo, addAssetToTimeline, addOverlayAtPlayhead, removeAsset } = useEditorStore.getState();

  const fileInputRef = useRef<HTMLInputElement>(null);
  const mainVideoInputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const [chosenFilter, setFilter] = useState<"all" | "video" | "image" | "audio">("all");

  const filter = mode === "music" ? "audio" : chosenFilter;
  const videos = project.mediaAssets.filter((a) => a.type === "video");
  const images = project.mediaAssets.filter((a) => a.type === "image");
  const audios = project.mediaAssets.filter((a) => a.type === "audio");
  const isEmpty = mode === "music" ? !audios.length : !project.mediaAssets.length;
  const visible = filter === "video" ? videos : filter === "image" ? images : filter === "audio" ? audios : [...videos, ...images, ...audios];
  const filterEmpty = !isEmpty && !visible.length;
  const hasVisual = project.tracks.some((t) => t.type === "video" && t.clips.length > 0);
  const needsMainVideo = mode === "media" && !hasVisual;

  const place = (run: () => void) => () => { playbackController.pause(); run(); };
  const actionsFor = (a: MediaAsset): PlaceAction[] => {
    const toVideo = { label: "Add to video", describe: `Add ${a.name} to the main video`, run: place(() => addAssetToTimeline(a.id)) };
    const overlay = (label: string) => ({ label, describe: `Add ${a.name} as an overlay at ${here}`, run: place(() => addOverlayAtPlayhead(a.id)) });
    if (a.type === "audio") return [{ label: "Add music here", describe: `Add ${a.name} as music at ${here}`, run: place(() => addAssetToTimeline(a.id)) }];
    if (!hasVisual) return [toVideo];
    if (a.type === "image") return [overlay("Add overlay here")];
    return [{ ...toVideo, label: "To video" }, overlay("Overlay here")];
  };

  const receive = async (files: FileList | null, main = false) => {
    setDragging(false);
    if (!files?.length) return;
    if (main) await addMainVideo(files);
    else await importFiles(files);
  };

  return (
    <div
      className="space-y-3"
      onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
      onDragLeave={() => setDragging(false)}
      onDrop={(e) => { e.preventDefault(); void receive(e.dataTransfer.files); }}
    >
      <header className="flex items-center gap-2">
        <h2 className="flex shrink-0 items-center gap-1.5 text-[13px] font-semibold text-ink">
          <span className="text-ink-muted"><IconFilm size={15} /></span>
          {mode === "music" ? "Music" : "Media"}
        </h2>
        <div className="flex-1" />
        <Button size="sm" icon={<IconUpload size={14} />} disabled={!!importQueue} onClick={() => fileInputRef.current?.click()}>
          {importQueue ? `Importing ${importQueue.done + 1}/${importQueue.total}` : "Import"}
        </Button>
      </header>

      {!needsMainVideo && (mode !== "media" || !isEmpty) && (
        <p className="text-2xs text-ink-faint">
          {mode === "music" ? `"Add music here" places audio at the playhead (${here}).` : `"To video" continues the main video. "Overlay here" adds a layer at ${here}.`}
        </p>
      )}

      {needsMainVideo && (
        <button
          type="button" disabled={!!importQueue}
          onClick={() => mainVideoInputRef.current?.click()}
          onDragOver={(e) => { e.preventDefault(); e.stopPropagation(); setDragging(true); }}
          onDrop={(e) => { e.preventDefault(); e.stopPropagation(); void receive(e.dataTransfer.files, true); }}
          className={cx("w-full cursor-pointer rounded-xl border border-dashed px-4 py-8 text-center transition-colors disabled:cursor-wait",
            dragging ? "border-primary bg-primary-soft" : "border-primary-line bg-primary-soft/40 hover:bg-primary-soft")}
        >
          <span className="mx-auto mb-2.5 flex h-10 w-10 items-center justify-center rounded-lg bg-primary text-primary-foreground"><IconFilm size={18} /></span>
          <span className="block text-sm font-semibold text-ink">{importQueue ? `Importing ${importQueue.done + 1} of ${importQueue.total}…` : "Add your main video"}</span>
          <span className="mt-1 block text-2xs text-ink-faint">Imports and places it on the timeline · MP4, WebM, MOV</span>
        </button>
      )}

      <input ref={mainVideoInputRef} type="file" accept="video/*,.mp4,.webm,.mov" multiple hidden onChange={async (e) => { await receive(e.target.files, true); e.target.value = ""; }} />
      <input ref={fileInputRef} type="file" accept="video/*,audio/*,image/*,.mp4,.webm,.mov,.jpg,.jpeg,.png,.webp,.gif,.avif" multiple hidden onChange={async (e) => { await receive(e.target.files); e.target.value = ""; }} />

      {mode === "music" && <MusicOnTimeline />}

      {!isEmpty && mode === "media" && (
        <div className="flex justify-end">
          <Segmented
            size="sm" ariaLabel="Filter media by type" value={filter} onChange={setFilter}
            options={([
              ["all", `All — ${project.mediaAssets.length}`, <IconLayers key="a" size={12} />, project.mediaAssets.length],
              ["video", `Video — ${videos.length}`, <IconFilm key="v" size={12} />, videos.length],
              ["image", `Images — ${images.length}`, <IconImage key="i" size={12} />, images.length],
              ["audio", `Audio — ${audios.length}`, <IconMusic key="m" size={12} />, audios.length],
            ] as const).map(([value, title, icon, count]) => ({
              value, title, label: <span className="flex items-center gap-1">{icon}<span className="font-mono text-[9px] leading-none tabular-nums opacity-70">{count}</span></span>,
            }))}
          />
        </div>
      )}

      {isEmpty && needsMainVideo ? null : isEmpty ? (
        <button
          onClick={() => fileInputRef.current?.click()}
          className={cx("w-full cursor-pointer rounded-xl border border-dashed py-10 transition-colors", dragging ? "border-primary bg-primary-soft" : "border-line bg-muted hover:border-line-strong hover:bg-surface-3")}
        >
          <span className={cx("mx-auto mb-2.5 flex h-10 w-10 items-center justify-center rounded-lg border transition-colors", dragging ? "border-primary-line bg-primary text-primary-foreground" : "border-line bg-surface-3 text-ink-muted")}>
            <IconUpload size={18} />
          </span>
          <span className="block text-[13px] font-medium text-ink">
            {importQueue ? `Importing ${importQueue.done + 1} of ${importQueue.total}…` : dragging ? "Drop to import" : mode === "music" ? "Import music" : "Import your footage"}
          </span>
          <span className="mt-1 block text-2xs text-ink-faint">
            {mode === "music" ? "MP3, WAV, M4A — or any file with audio" : "Video · Images · Audio — MP4, WebM, MOV, PNG, JPG"}
          </span>
        </button>
      ) : (
        <div className={cx("grid grid-cols-2 gap-2 transition-shadow", dragging && "rounded-lg ring-1 ring-primary")}>
          {importQueue?.names.map((name) => (
            <div key={`pending-${name}`} className="relative">
              <span className="relative flex h-[72px] w-full items-center justify-center overflow-hidden rounded-lg bg-sunken ring-1 ring-inset ring-line-subtle"><span className="shimmer h-full w-full" /></span>
              <span className="mt-1.5 block truncate text-2xs font-medium text-ink-muted" title={name}>{name}</span>
              <span className="block truncate font-mono text-[10px] text-ink-faint">Importing…</span>
            </div>
          ))}
          {visible.map((asset) => {
            const actions = actionsFor(asset);
            const thumb = filmstrips[asset.id]?.[0];
            const meta = asset.type === "audio"
              ? `${(asset.sizeBytes / 1e6).toFixed(1)} MB`
              : [`${asset.metadata.width}×${asset.metadata.height}`, asset.type === "video" ? (asset.metadata.fps ? `${Math.round(asset.metadata.fps)}fps` : null) : "Still"].filter(Boolean).join(" · ");
            return (
              <div key={asset.id} className="group/card relative">
                <button
                  onClick={actions[0].run}
                  draggable
                  onDragStart={(e) => { e.dataTransfer.setData("text/x-asset-id", asset.id); e.dataTransfer.effectAllowed = "copy"; useEditorStore.getState().setDraggingAsset(asset.id); }}
                  onDragEnd={() => { const st = useEditorStore.getState(); st.setDraggingAsset(null); st.setPhantomLane(null); st.setTimelineDragPreview(null); }}
                  aria-label={actions[0].describe}
                  title={`${actions[0].describe}, or drag onto a timeline lane`}
                  className="block w-full cursor-pointer rounded-lg text-left focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                >
                  <span className="relative flex h-[72px] w-full items-center justify-center overflow-hidden rounded-lg bg-sunken ring-1 ring-inset ring-line-subtle group-hover/card:ring-line-strong">
                    {thumb ? (
                      <img src={thumb} alt="" className={cx("h-full w-full", asset.type === "image" ? "object-contain" : "object-cover")} draggable={false} />
                    ) : asset.type === "image" ? <IconImage size={16} className="text-ink-faint" />
                      : asset.type === "audio" ? <IconMusic size={16} style={{ color: "var(--track-audio)" }} />
                        : <span className="shimmer h-full w-full" />}
                    {asset.metadata.durationUs > 0 && (
                      <span className="absolute bottom-1 right-1 rounded-[4px] bg-black/75 px-1 font-mono text-[9px] tabular-nums text-white/90">
                        {formatTimecode(asset.metadata.durationUs, false)}
                      </span>
                    )}
                  </span>
                  <span className="mt-1.5 block truncate text-2xs font-medium text-ink" title={asset.name}>{asset.name}</span>
                  <span className="block truncate font-mono text-[10px] tabular-nums text-ink-faint">{meta}</span>
                </button>
                <span className="mt-1.5 flex h-11 gap-1 sm:h-7">
                  {actions.map((a, i) => (
                    <button
                      key={a.label} type="button" onClick={a.run} aria-label={a.describe} title={a.describe}
                      className={cx("min-w-0 flex-1 cursor-pointer truncate rounded-md border px-1.5 text-[11px] font-medium transition-colors",
                        i === 0 ? "border-primary-line bg-primary-soft text-primary hover:bg-primary-soft/80" : "border-line bg-surface-2 text-ink-muted hover:bg-surface-3 hover:text-ink")}
                    >{a.label}</button>
                  ))}
                </span>
                <span className="absolute right-1.5 top-1.5 opacity-0 transition-opacity group-hover/card:opacity-100 group-focus-within/card:opacity-100">
                  <IconButton label={`Remove ${asset.name} from project`} icon={<IconTrash size={12} />} size="sm" onClick={() => removeAsset(asset.id)} tooltipSide="left" className="border-0 bg-black/60 text-white hover:bg-black/80 hover:text-danger" />
                </span>
              </div>
            );
          })}
        </div>
      )}

      {filterEmpty && <p className="px-1 text-center text-2xs text-ink-faint">Nothing of this type in the library yet — use Import above.</p>}
    </div>
  );
}

function MusicOnTimeline() {
  const project = useEditorStore((s) => s.project);
  const selectedClipId = useEditorStore((s) => s.selectedClipId);
  const { setSelectedClip, setClipGain, toggleTrackMuted } = useEditorStore.getState();
  const lanes = project.tracks.filter((t) => t.type === "audio" && t.clips.length > 0);
  if (!lanes.length) return null;
  return (
    <section aria-label="Music on the timeline" className="space-y-2 rounded-lg border border-line bg-surface-2 p-3">
      <h3 className="text-2xs font-semibold uppercase tracking-[0.09em] text-ink-muted">On the timeline</h3>
      {lanes.map((lane) => (
        <div key={lane.id} className="space-y-1.5">
          <div className="flex items-center gap-2">
            <span className="min-w-0 flex-1 truncate text-xs font-medium text-ink">{lane.name}</span>
            <button
              type="button" onClick={() => toggleTrackMuted(lane.id)} aria-pressed={!!lane.muted} aria-label={lane.muted ? `Unmute ${lane.name}` : `Mute ${lane.name}`}
              className={cx("flex h-8 items-center gap-1 rounded-md border px-2 text-[11px] font-medium", lane.muted ? "border-danger/40 text-danger" : "border-line text-ink-muted hover:text-ink")}
            >
              {lane.muted ? <IconVolumeMute size={13} /> : <IconVolume size={13} />}{lane.muted ? "Muted" : "Mute"}
            </button>
          </div>
          {[...lane.clips].sort((a, b) => a.startUs - b.startUs).map((clip) => {
            const asset = project.mediaAssets.find((a) => a.id === clip.assetId);
            const gain = clip.gain ?? 1;
            return (
              <div key={clip.id} className={cx("space-y-1 rounded-md px-2 py-1.5", clip.id === selectedClipId ? "bg-primary-soft" : "bg-surface-1")}>
                <button type="button" onClick={() => setSelectedClip(clip.id)} className="flex w-full items-baseline gap-2 text-left" aria-label={`Select ${asset?.name ?? "audio clip"} at ${formatTimecode(clip.startUs, false)}`}>
                  <span className="min-w-0 flex-1 truncate text-2xs text-ink">{asset?.name ?? "Audio"}</span>
                  <span className="font-mono text-[10px] tabular-nums text-ink-faint">{formatTimecode(clip.startUs, false)}</span>
                </button>
                <label className="flex items-center gap-2">
                  <span className="sr-only">Volume of {asset?.name ?? "audio clip"}</span>
                  <input type="range" min={0} max={200} step={5} value={Math.round(gain * 100)} onChange={(e) => setClipGain(clip.id, Number(e.target.value) / 100)} className="h-6 min-w-0 flex-1 accent-[var(--track-audio)]" />
                  <span className="w-10 text-right font-mono text-[10px] tabular-nums text-ink-muted">{gain === 0 ? "off" : `${Math.round(gain * 100)}%`}</span>
                </label>
              </div>
            );
          })}
        </div>
      ))}
    </section>
  );
}
