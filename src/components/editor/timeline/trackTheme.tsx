import { useEffect, useRef } from "react";
import type { TrackType } from "@/lib/editor/model/types";
import { IconCaptions, IconFilm, IconMegaphone, IconMusic, IconSpark, IconType } from "@/components/icons";

export interface TrackTheme { label: string; color: string; fill: string; icon: React.ReactNode }

export const COLLAPSED_TRACK_HEIGHT = 14;
export const MAIN_VIDEO_TRACK_HEIGHT = 68;
export const RULER_HEIGHT = 30;
export const GUTTER_WIDTH = 168;

export const TRACK_THEME: Record<TrackType, TrackTheme> = {
  video: { label: "Video", color: "var(--track-video)", fill: "rgba(142, 163, 196, 0.14)", icon: <IconFilm size={13} /> },
  caption: { label: "Captions", color: "var(--track-caption)", fill: "rgba(169, 139, 255, 0.16)", icon: <IconCaptions size={13} /> },
  hook: { label: "Hook", color: "var(--track-hook)", fill: "rgba(255, 176, 32, 0.16)", icon: <IconSpark size={13} /> },
  cta: { label: "CTA", color: "var(--track-cta)", fill: "rgba(255, 92, 138, 0.16)", icon: <IconMegaphone size={13} /> },
  text: { label: "Text", color: "var(--track-text)", fill: "rgba(34, 199, 199, 0.16)", icon: <IconType size={13} /> },
  audio: { label: "Audio", color: "var(--track-audio)", fill: "rgba(55, 211, 153, 0.14)", icon: <IconMusic size={13} /> },
};

export const TRACK_HEIGHTS: Record<TrackType, number> = { video: 56, caption: 36, hook: 32, cta: 32, text: 32, audio: 42 };
export const GROUP_RANK: Record<TrackType, number> = { video: 0, caption: 1, hook: 1, cta: 1, text: 1, audio: 2 };

export const laneHeight = (type: TrackType, opts: { main: boolean; collapsed: boolean }) =>
  opts.collapsed ? COLLAPSED_TRACK_HEIGHT : opts.main && type === "video" ? MAIN_VIDEO_TRACK_HEIGHT : TRACK_HEIGHTS[type];

export const groupOf = (type: TrackType): "media" | "graphics" | "audio" => (type === "video" ? "media" : type === "audio" ? "audio" : "graphics");

export function trackOrdinal(all: { id: string; type: TrackType }[], id: string): number {
  const track = all.find((t) => t.id === id);
  return track ? all.filter((t) => t.type === track.type).findIndex((t) => t.id === id) + 1 : 1;
}

/** Shared batched waveform canvas (single fill pass instead of per-bar draw calls). */
export function WaveformCanvas({ peaks, width, height, color }: { peaks: Float32Array; width: number; height: number; color: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    const ctx = c?.getContext("2d");
    if (!c || !ctx) return;
    c.width = Math.max(1, Math.ceil(width));
    c.height = height;
    ctx.clearRect(0, 0, c.width, height);
    ctx.fillStyle = color;
    ctx.beginPath();
    for (let x = 0; x < width; x += 3) {
      const v = peaks[Math.min(peaks.length - 1, Math.floor((x / width) * peaks.length))] || 0;
      const bh = Math.max(2, v * (height - 6));
      const y = (height - bh) / 2;
      if (typeof ctx.roundRect === "function") ctx.roundRect(x, y, 2, bh, 1);
      else ctx.rect(x, y, 2, bh);
    }
    ctx.fill();
  }, [peaks, width, height, color]);
  return <canvas ref={ref} className="pointer-events-none absolute inset-y-0 left-0" />;
}

/** Shared filmstrip tile strip for video clips (desktop + mobile). */
export function ClipFilmstrip({ thumbs, width, tileWidth = 64, opacity = "opacity-85" }: { thumbs: string[]; width: number; tileWidth?: number; opacity?: string }) {
  return (
    <div className={`pointer-events-none absolute inset-0 top-[2px] flex ${opacity}`}>
      {Array.from({ length: Math.ceil(width / tileWidth) }, (_, i) => (
        <img key={i} src={thumbs[i % thumbs.length]} alt="" className="h-full shrink-0 object-cover" style={{ width: tileWidth }} draggable={false} />
      ))}
    </div>
  );
}
