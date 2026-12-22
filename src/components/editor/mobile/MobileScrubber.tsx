"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useEditorStore, playbackController } from "@/lib/stores/editorStore";
import type { TimelineClip as ClipModel } from "@/lib/editor/model/types";
import { projectDurationUs } from "@/lib/editor/timeline/TimelineEngine";
import { findClosestFreeStartUs, resolveTrim } from "@/lib/editor/timeline/TimelineOperations";
import { collectSnapPoints, resolveClipSnap, snapThresholdUs } from "@/lib/editor/timeline/TimelineSnapping";
import { anchoredScrollLeft, timeAtViewportPx } from "@/lib/editor/timeline/TimelineViewport";
import { ClipFilmstrip, GROUP_RANK, TRACK_THEME, WaveformCanvas, groupOf } from "../timeline/trackTheme";
import { cx } from "@/components/ui";
import { IconFilm, IconLock, IconMagnet, IconPause, IconPlay, IconVolumeMute } from "@/components/icons";

const LANE_H = { media: 46, graphics: 28, audio: 32 } as const;
const LIFT_DELAY_MS = 320;

interface MoveDrag { clipId: string; trackId: string; startX: number; origStartUs: number; durationUs: number; previewStartUs: number }
interface TrimPreview { clipId: string; startUs: number; durationUs: number }

function PlayheadNeedle({ pxPerSec, children }: { pxPerSec: number; children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const place = (us: number) => { if (ref.current) ref.current.style.transform = `translateX(${(us / 1e6) * pxPerSec}px) translateX(-50%)`; };
    place(useEditorStore.getState().playheadUs);
    return useEditorStore.subscribe((s, p) => { if (s.playheadUs !== p.playheadUs) place(s.playheadUs); });
  }, [pxPerSec]);
  return <div ref={ref} className="pointer-events-none absolute left-0 top-0 bottom-0 z-40 flex w-5 justify-center will-change-transform">{children}</div>;
}

const PlayheadReadout = () => <span className="font-semibold text-ink">{useEditorStore((s) => (s.playheadUs / 1e6).toFixed(2))}s</span>;

export default function MobileScrubber() {
  const project = useEditorStore((s) => s.project);
  const isPlaying = useEditorStore((s) => s.isPlaying);
  const selectedClipId = useEditorStore((s) => s.selectedClipId);
  const filmstrips = useEditorStore((s) => s.filmstrips);
  const waveforms = useEditorStore((s) => s.waveforms);
  const snapEnabled = useEditorStore((s) => s.snapEnabled);
  const { setSelectedClip, trimClip, toggleSnapping, openMobileSheet } = useEditorStore.getState();

  const scrollRef = useRef<HTMLDivElement>(null);
  const laneRef = useRef<HTMLDivElement>(null);
  const isScrubbing = useRef(false);
  const laneDown = useRef<{ x: number; y: number } | null>(null);
  const clipDown = useRef<{ id: string; x: number; y: number } | null>(null);
  const liftTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const trimPreviewRef = useRef<TrimPreview | null>(null);
  const moveDragRef = useRef<MoveDrag | null>(null);

  const [trimPreview, setTrimPreviewState] = useState<TrimPreview | null>(null);
  const [moveDrag, setMoveDragState] = useState<MoveDrag | null>(null);
  const [viewportW, setViewportW] = useState(0);
  const [pinchPxPerSec, setPinchPxPerSec] = useState<number | null>(null);
  const setTrimPreview = (p: TrimPreview | null) => { trimPreviewRef.current = p; setTrimPreviewState(p); };
  const setMoveDrag = (v: MoveDrag | null) => { moveDragRef.current = v; setMoveDragState(v); };
  const cancelLift = () => { if (liftTimer.current) { clearTimeout(liftTimer.current); liftTimer.current = null; } };

  const durationUs = projectDurationUs(project);
  const durationSec = durationUs / 1e6;

  useEffect(() => {
    const measure = () => setViewportW(window.innerWidth);
    measure(); window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, []);

  const pxPerSec = pinchPxPerSec ?? (viewportW && durationSec > 0 ? Math.max(48, Math.min(140, (viewportW - 32) / Math.max(durationSec, 0.5))) : 60);

  const { rowOfTrack, yOf, totalH } = useMemo(() => {
    const active = project.tracks.filter((t) => t.clips.length > 0);
    const sorted = [...(active.length ? active : project.tracks.slice(0, 1))].sort((a, b) => GROUP_RANK[a.type] - GROUP_RANK[b.type]);
    const rowOfTrack = new Map<string, { row: number; h: number }>();
    const yOf: number[] = [];
    let y = 18;
    sorted.forEach((t, i) => {
      const h = LANE_H[groupOf(t.type)];
      rowOfTrack.set(t.id, { row: i, h });
      yOf[i] = y; y += h + 4;
    });
    return { rowOfTrack, yOf, totalH: Math.max(y + 6, 70) };
  }, [project.tracks]);

  useEffect(() => useEditorStore.subscribe((s, p) => {
    const el = scrollRef.current;
    if (!s.isPlaying || s.playheadUs === p.playheadUs || !el || isScrubbing.current || trimPreviewRef.current) return;
    const x = (s.playheadUs / 1e6) * pxPerSec;
    if (x < el.scrollLeft + 24 || x > el.scrollLeft + el.clientWidth * 0.62) el.scrollLeft = Math.max(0, x - el.clientWidth * 0.45);
  }), [pxPerSec]);

  const pinchAnchor = useRef<number | null>(null);
  const prevPx = useRef(pxPerSec);
  useLayoutEffect(() => {
    const el = scrollRef.current, from = prevPx.current;
    prevPx.current = pxPerSec;
    if (!el || from === pxPerSec) return;
    const anchor = pinchAnchor.current ?? timeAtViewportPx(el.clientWidth / 2, { scrollLeft: el.scrollLeft, pxPerUs: from / 1e6 });
    el.scrollLeft = anchoredScrollLeft(anchor, { scrollLeft: el.scrollLeft, fromPxPerUs: from / 1e6, toPxPerUs: pxPerSec / 1e6 });
  }, [pxPerSec]);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const spread = (t: TouchList) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
    let startSpread = 0, startPx = 0;
    const onStart = (e: TouchEvent) => {
      if (e.touches.length !== 2) return;
      startSpread = spread(e.touches); startPx = pxPerSec;
      const midX = (e.touches[0].clientX + e.touches[1].clientX) / 2 - el.getBoundingClientRect().left;
      pinchAnchor.current = timeAtViewportPx(midX, { scrollLeft: el.scrollLeft, pxPerUs: pxPerSec / 1e6 });
    };
    const onMove = (e: TouchEvent) => {
      // `touch-action` is read when the finger lands, before the hold has
      // lifted the clip, so the strip would claim this drag as a scroll and
      // cancel the move.
      if (moveDragRef.current) { if (e.cancelable) e.preventDefault(); return; }
      if (e.touches.length !== 2 || startSpread <= 0) return;
      e.preventDefault();
      setPinchPxPerSec(Math.min(600, Math.max(24, (startPx * spread(e.touches)) / startSpread)));
    };
    const onEnd = (e: TouchEvent) => { if (e.touches.length < 2) { startSpread = 0; pinchAnchor.current = null; } };
    el.addEventListener("touchstart", onStart, { passive: true });
    el.addEventListener("touchmove", onMove, { passive: false });
    el.addEventListener("touchend", onEnd); el.addEventListener("touchcancel", onEnd);
    return () => { el.removeEventListener("touchstart", onStart); el.removeEventListener("touchmove", onMove); el.removeEventListener("touchend", onEnd); el.removeEventListener("touchcancel", onEnd); };
  }, [pxPerSec]);

  useEffect(() => {
    if (!moveDrag) return;
    const onMove = (ev: PointerEvent) => {
      const cur = moveDragRef.current;
      if (!cur) return;
      const st = useEditorStore.getState();
      const track = st.project.tracks.find((t) => t.id === cur.trackId);
      if (!track) return;
      let next = Math.max(0, cur.origStartUs + ((ev.clientX - cur.startX) / pxPerSec) * 1e6);
      if (st.snapEnabled) {
        const pts = collectSnapPoints(st.project, { playheadUs: st.playheadUs, excludeClipIds: [cur.clipId] });
        next = resolveClipSnap(next, cur.durationUs, pts, snapThresholdUs(pxPerSec / 1e6)).us;
      }
      setMoveDrag({ ...cur, previewStartUs: findClosestFreeStartUs(track.clips, next, cur.durationUs, cur.clipId) });
    };
    const onUp = (ev: PointerEvent) => {
      const cur = moveDragRef.current; setMoveDrag(null);
      if (ev.type !== "pointercancel" && cur && cur.previewStartUs !== cur.origStartUs) useEditorStore.getState().moveClip(cur.clipId, cur.previewStartUs);
    };
    window.addEventListener("pointermove", onMove); window.addEventListener("pointerup", onUp); window.addEventListener("pointercancel", onUp);
    return () => { window.removeEventListener("pointermove", onMove); window.removeEventListener("pointerup", onUp); window.removeEventListener("pointercancel", onUp); };
  }, [moveDrag, pxPerSec]);

  const scrubToX = (clientX: number) => {
    const lane = laneRef.current, sc = scrollRef.current;
    if (!lane || !sc || durationUs <= 0) return;
    playbackController.seekTo(Math.max(0, Math.min(durationUs, ((clientX - lane.getBoundingClientRect().left) / pxPerSec) * 1e6)));
    const sr = sc.getBoundingClientRect();
    if (clientX > sr.right - 40) sc.scrollLeft += 10;
    else if (clientX < sr.left + 40) sc.scrollLeft = Math.max(0, sc.scrollLeft - 10);
  };

  const endRulerScrub = () => {
    if (!isScrubbing.current) return;
    isScrubbing.current = false;
    playbackController.endScrub();
  };
  const rulerHandlers = {
    onPointerDown: (e: React.PointerEvent) => { if (durationUs <= 0) return; e.stopPropagation(); (e.target as HTMLElement).setPointerCapture?.(e.pointerId); isScrubbing.current = true; playbackController.beginScrub(); scrubToX(e.clientX); },
    onPointerMove: (e: React.PointerEvent) => { if (isScrubbing.current) scrubToX(e.clientX); },
    onPointerUp: endRulerScrub,
    onPointerCancel: endRulerScrub,
  };

  const beginTrim = (e: React.PointerEvent, clip: ClipModel, laneClips: ClipModel[], side: "start" | "end") => {
    e.stopPropagation(); e.preventDefault();
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    const sx = e.clientX, oStart = clip.startUs, oDur = clip.durationUs;
    setTrimPreview(null);
    const onMove = (ev: PointerEvent) => {
      const d = ((ev.clientX - sx) / pxPerSec) * 1e6;
      if (side === "start") {
        const r = resolveTrim(laneClips, clip, { newStartUs: oStart + d });
        setTrimPreview({ clipId: clip.id, ...r });
        playbackController.seekTo(r.startUs);
      } else {
        const nd = resolveTrim(laneClips, clip, { newDurationUs: oDur + d }).durationUs;
        setTrimPreview({ clipId: clip.id, startUs: oStart, durationUs: nd });
        // One µs inside, so the preview shows the clip's last frame and not the gap after it.
        playbackController.seekTo(oStart + nd - 1);
      }
    };
    const onUp = (ev: PointerEvent) => {
      window.removeEventListener("pointermove", onMove); window.removeEventListener("pointerup", onUp); window.removeEventListener("pointercancel", onUp);
      const p = trimPreviewRef.current; setTrimPreview(null);
      if (ev.type !== "pointercancel" && p?.clipId === clip.id) trimClip(clip.id, side === "start" ? { newStartUs: p.startUs, newDurationUs: p.durationUs } : { newDurationUs: p.durationUs });
    };
    window.addEventListener("pointermove", onMove); window.addEventListener("pointerup", onUp); window.addEventListener("pointercancel", onUp);
  };

  const contentWidth = Math.max(durationSec * pxPerSec + 100, (viewportW || 320) + 60);
  const seconds = Math.floor(durationSec);

  return (
    <div className="relative isolate flex select-none flex-col">
      <div className="relative flex h-11 shrink-0 items-center justify-between px-1 pb-1 text-2xs">
        <button
          type="button" onClick={() => playbackController.toggle()} disabled={durationUs <= 0} aria-label={isPlaying ? "Pause" : "Play"}
          className={cx("absolute left-1/2 top-0 flex h-10 w-10 -translate-x-1/2 cursor-pointer items-center justify-center rounded-xl bg-primary text-primary-foreground shadow-e1 transition-colors hover:bg-primary-hover disabled:pointer-events-none disabled:opacity-40", !isPlaying && "pl-0.5")}
        >
          {isPlaying ? <IconPause size={18} /> : <IconPlay size={18} />}
        </button>
        <div className="flex items-center gap-1.5">
          <button onClick={toggleSnapping} aria-label="Toggle timeline snapping" className={cx("flex h-5 items-center gap-1 rounded border px-1.5 text-[10px] font-medium", snapEnabled ? "border-primary/40 bg-primary/20 text-primary" : "border-line-subtle bg-surface-2 text-ink-faint")}>
            <IconMagnet size={11} /><span>Snap {snapEnabled ? "On" : "Off"}</span>
          </button>
          {pinchPxPerSec !== null && <button onClick={() => setPinchPxPerSec(null)} aria-label="Fit timeline to project" className="flex h-5 items-center rounded border border-line-subtle bg-surface-2 px-1.5 text-[10px] font-medium text-ink-faint">Fit</button>}
        </div>
        <span className="font-mono text-[10px] tabular-nums text-ink-muted"><PlayheadReadout /><span className="text-ink-faint"> / {(durationUs / 1e6).toFixed(1)}s</span></span>
      </div>

      <div ref={scrollRef} className="no-scrollbar overflow-x-auto overflow-y-auto rounded-lg border border-line-subtle bg-surface-2/60 p-0.5" style={{ height: Math.min(185, Math.max(80, totalH)), maxHeight: 185, overscrollBehaviorX: "contain" }}>
        <div
          ref={laneRef} style={{ width: contentWidth, height: totalH }} className="relative select-none"
          onPointerDown={(e) => { laneDown.current = { x: e.clientX, y: e.clientY }; }}
          onPointerUp={(e) => {
            const s = laneDown.current; laneDown.current = null;
            if (!s || Math.hypot(e.clientX - s.x, e.clientY - s.y) >= 6) return;
            if (durationUs <= 0) { openMobileSheet("media"); return; }
            if (laneRef.current) playbackController.seekTo(Math.max(0, Math.min(durationUs, ((e.clientX - laneRef.current.getBoundingClientRect().left) / pxPerSec) * 1e6)));
            if (!(e.target as HTMLElement)?.closest("[data-clip-id]")) setSelectedClip(null);
          }}
        >
          <div className="absolute inset-x-0 top-0 z-20 h-4 cursor-ew-resize select-none" style={{ touchAction: "none" }} {...rulerHandlers}>
            {Array.from({ length: seconds + 1 }, (_, i) => (
              <span key={i} aria-hidden className="pointer-events-none absolute top-0 bottom-0">
                <span className="absolute top-0 w-px bg-line-subtle/80" style={{ left: i * pxPerSec, height: totalH }} />
                {pxPerSec >= 36 && (i % 2 === 0 || pxPerSec > 60) && <span className="absolute top-0 -translate-x-1/2 font-mono text-[8px] tabular-nums text-ink-faint" style={{ left: i * pxPerSec + 1 }}>{i}s</span>}
              </span>
            ))}
          </div>

          {project.tracks.flatMap((t) => t.clips.map((c) => {
            const info = rowOfTrack.get(t.id);
            if (!info) return null;
            const theme = TRACK_THEME[t.type];
            const selected = c.id === selectedClipId;
            const thumbs = c.assetId ? filmstrips[c.assetId] : undefined;
            const label = c.caption?.text ?? c.overlay?.text ?? project.mediaAssets.find((a) => a.id === c.assetId)?.name ?? theme.label;
            const preview = c.id === trimPreview?.clipId ? trimPreview : null;
            const lifted = moveDrag?.clipId === c.id ? moveDrag : null;
            const clipW = Math.max(12, ((preview?.durationUs ?? c.durationUs) / 1e6) * pxPerSec - 2);

            return (
              <div
                key={c.id} data-clip-id={c.id} role="button" tabIndex={0}
                onPointerDown={(e) => {
                  clipDown.current = { id: c.id, x: e.clientX, y: e.clientY };
                  if (!t.locked) {
                    cancelLift();
                    const sx = e.clientX;
                    liftTimer.current = setTimeout(() => {
                      liftTimer.current = null; navigator.vibrate?.(12); setSelectedClip(c.id);
                      setMoveDrag({ clipId: c.id, trackId: t.id, startX: sx, origStartUs: c.startUs, durationUs: c.durationUs, previewStartUs: c.startUs });
                    }, LIFT_DELAY_MS);
                  }
                }}
                onPointerMove={(e) => { if (clipDown.current && !moveDragRef.current && Math.hypot(e.clientX - clipDown.current.x, e.clientY - clipDown.current.y) > 10) cancelLift(); }}
                onPointerUp={(e) => {
                  cancelLift();
                  const s = clipDown.current; clipDown.current = null;
                  if (s?.id === c.id && !moveDragRef.current && Math.hypot(e.clientX - s.x, e.clientY - s.y) < 6) { e.stopPropagation(); setSelectedClip(c.id); }
                }}
                onPointerCancel={cancelLift}
                onClick={(e) => { e.stopPropagation(); setSelectedClip(c.id); }}
                className={cx("absolute cursor-pointer overflow-hidden rounded-[5px] text-left transition-shadow", selected ? "z-30 ring-2 ring-primary shadow-lg" : "ring-1 ring-white/10", lifted && "z-40 scale-[1.03] opacity-80 shadow-2xl")}
                style={{ left: ((lifted?.previewStartUs ?? preview?.startUs ?? c.startUs) / 1e6) * pxPerSec, width: clipW, top: yOf[info.row] ?? 18, height: info.h, background: theme.fill, touchAction: lifted ? "none" : undefined }}
              >
                <span aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-[2px]" style={{ background: theme.color }} />
                {t.type === "video" && thumbs?.length ? <ClipFilmstrip thumbs={thumbs} width={clipW} tileWidth={48} opacity="opacity-75" /> : null}
                {t.type === "audio" && c.assetId && waveforms[c.assetId] && <WaveformCanvas peaks={waveforms[c.assetId]} width={clipW} height={info.h - 4} color="rgba(55, 211, 153, 0.45)" />}
                <span className="pointer-events-none absolute inset-x-1.5 bottom-1 truncate font-mono text-[9px] font-medium text-white [text-shadow:0_1px_3px_rgba(0,0,0,0.9)]">{label}</span>
                {t.locked && <span className="pointer-events-none absolute left-1 top-1 flex h-3.5 w-3.5 items-center justify-center rounded-full bg-black/60 text-ink-muted"><IconLock size={9} /></span>}
                {t.type === "audio" && c.gain === 0 && <span className="pointer-events-none absolute right-1 top-1 flex h-3.5 w-3.5 items-center justify-center rounded-full bg-black/60 text-danger"><IconVolumeMute size={9} /></span>}
                {selected && !t.locked && (["start", "end"] as const).map((side) => (
                  <div key={side} onPointerDown={(e) => beginTrim(e, c, t.clips, side)} style={{ touchAction: "none" }} className={cx("absolute inset-y-0 z-40 flex w-4 cursor-ew-resize items-center justify-center bg-primary shadow-sm", side === "start" ? "left-0 rounded-l-[4px]" : "right-0 rounded-r-[4px]")}>
                    <span className="h-3 w-0.5 rounded-full bg-white" />
                  </div>
                ))}
              </div>
            );
          }))}

          {durationUs <= 0 && (
            <div onClick={() => openMobileSheet("media")} className="absolute inset-0 flex cursor-pointer items-center justify-center p-2">
              <div className="flex items-center gap-2 rounded-lg border border-dashed border-line-strong/60 bg-surface-2/90 px-3.5 py-2 text-2xs font-medium text-ink-muted">
                <IconFilm size={15} className="text-primary" /><span>Tap to add media</span>
              </div>
            </div>
          )}

          <PlayheadNeedle pxPerSec={pxPerSec}>
            <span aria-hidden className="pointer-events-none absolute top-0 bottom-0 w-0.5 rounded-full bg-primary shadow-[0_0_8px_var(--cobalt)]" />
            <span aria-hidden className="pointer-events-auto absolute -top-1 h-4 w-4 cursor-ew-resize rounded-full border-2 border-white bg-primary shadow-md" style={{ touchAction: "none" }} {...rulerHandlers} />
          </PlayheadNeedle>
        </div>
      </div>
    </div>
  );
}
