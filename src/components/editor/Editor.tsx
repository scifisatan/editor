"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useEditorStore, playbackController } from "@/lib/stores/editorStore";
import { useMediaQuery } from "@/lib/useMediaQuery";
import EditorHeader from "./EditorHeader";
import Sidebar from "./Sidebar";
import { ToolNavigation } from "./Workspace";
import VideoPreview from "./preview/VideoPreview";
import Timeline from "./timeline/Timeline";
import MobileScrubber from "./mobile/MobileScrubber";
import MobileDock from "./mobile/MobileDock";
import { fieldOwnsKey } from "./keyboardFocus";
import { TooltipProvider, cx } from "@/components/ui";
import { projectDurationUs } from "@/lib/editor/timeline/TimelineEngine";
import { IconAlert, IconInfo } from "@/components/icons";

const MIN_TIMELINE = 132;
const MIN_PREVIEW = 220;
const DEFAULT_TIMELINE = 220;
const HANDLE_H = 6;
const STORAGE_KEY = "reelcut:timeline-height";
const KEYBOARD_OWNING_LAYERS = ["dialog-popup", "alert-dialog-popup", "popover-popup", "context-menu-popup", "menu-popup", "select-popup"].map((s) => `[data-slot="${s}"]`).join(", ");

const clampTimeline = (h: number, avail: number) => Math.round(Math.min(Math.max(MIN_TIMELINE, avail - MIN_PREVIEW), Math.max(MIN_TIMELINE, h)));
const availH = (el: HTMLElement | null) => window.innerHeight - (el?.offsetTop ?? 0) - HANDLE_H;

function useTimelineSplit() {
  const areaRef = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState(DEFAULT_TIMELINE);
  const [dragging, setDragging] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [maxHeight, setMaxHeight] = useState(DEFAULT_TIMELINE);

  useEffect(() => {
    const stored = Number(window.localStorage.getItem(STORAGE_KEY));
    if (Number.isFinite(stored) && stored > 0) setHeight(clampTimeline(stored, availH(areaRef.current)));
  }, []);

  useEffect(() => {
    const el = areaRef.current;
    if (!el) return;
    const obs = new ResizeObserver(() => {
      const a = availH(el);
      setHeight((h) => clampTimeline(h, a));
      setMaxHeight(clampTimeline(Infinity, a));
    });
    obs.observe(el);
    return () => obs.disconnect();
  }, []);

  const onPointerDown = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    const el = areaRef.current;
    if (!el) return;
    e.preventDefault();
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    setDragging(true);
    setExpanded(false);
    const move = (ev: PointerEvent) => setHeight(clampTimeline(window.innerHeight - ev.clientY - HANDLE_H, availH(el)));
    const up = () => {
      setDragging(false);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      setHeight((h) => { window.localStorage.setItem(STORAGE_KEY, String(h)); return h; });
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  }, []);

  const onKeyDown = useCallback((e: React.KeyboardEvent<HTMLDivElement>) => {
    const el = areaRef.current;
    if (!el || (e.key !== "ArrowUp" && e.key !== "ArrowDown")) return;
    e.preventDefault();
    setExpanded(false);
    const delta = (e.shiftKey ? 48 : 12) * (e.key === "ArrowUp" ? 1 : -1);
    setHeight((h) => clampTimeline(h + delta, availH(el)));
  }, []);

  const toggleExpanded = useCallback(() => {
    setMaxHeight(clampTimeline(Infinity, availH(areaRef.current)));
    setExpanded((x) => !x);
  }, []);

  return [areaRef, { height: expanded ? Math.max(height, maxHeight) : height, dragging, expanded, toggleExpanded, onPointerDown, onKeyDown }] as const;
}

export default function Editor() {
  const initialize = useEditorStore((s) => s.initialize);
  const browserSupported = useEditorStore((s) => s.browserSupported);
  const toasts = useEditorStore((s) => s.toasts);
  const dismissToast = useEditorStore((s) => s.dismissToast);
  const [splitAreaRef, split] = useTimelineSplit();
  const isMobile = useMediaQuery("(max-width: 640px)");

  useEffect(() => { void initialize(); }, [initialize]);

  useEffect(() => {
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      const { saveState, isExporting } = useEditorStore.getState();
      if (saveState === "saving" || saveState === "error" || isExporting) { e.preventDefault(); e.returnValue = ""; }
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (fieldOwnsKey(e.target instanceof HTMLElement ? e.target : null, e)) return;
      if (document.querySelector(KEYBOARD_OWNING_LAYERS) || (useEditorStore.getState().mobileSheetPanel !== null && window.matchMedia("(max-width: 640px)").matches)) return;
      const store = useEditorStore.getState();
      const k = e.key.toLowerCase();

      if (e.metaKey || e.ctrlKey) {
        const mod: Record<string, () => void> = {
          z: () => (e.shiftKey ? store.redo() : store.undo()),
          c: () => store.copySelectedClips(),
          x: () => store.cutSelectedClips(),
          v: () => store.pasteClips(),
          d: () => store.duplicateSelectedClips(),
          j: () => store.toggleWorkspace(),
          b: () => store.toggleWorkspace(),
          a: () => store.selectClips(store.project.tracks.flatMap((t) => t.clips.map((c) => c.id))),
        };
        if (mod[k]) { e.preventDefault(); mod[k](); }
        return;
      }

      if (e.key === " " || k === "k") { e.preventDefault(); playbackController.toggle(); }
      else if (k === "j") { e.preventDefault(); playbackController.seekTo(Math.max(0, store.playheadUs - 1_000_000)); }
      else if (k === "l") { e.preventDefault(); playbackController.seekTo(store.playheadUs + 1_000_000); }
      else if (k === "s") store.splitSelectedAtPlayhead();
      else if (k === "q") store.trimSelectionToSide("left");
      else if (k === "w") store.trimSelectionToSide("right");
      else if (k === "n") store.toggleSnapping();
      else if ((e.key === "Delete" || e.key === "Backspace") && store.selectedClipIds.length) { e.preventDefault(); store.deleteSelectedClips(); }
      else if (e.key === "Escape" && store.selectedClipIds.length) store.setSelectedClip(null);
      else if (e.key === "ArrowLeft") { e.preventDefault(); playbackController.stepFrames(e.shiftKey ? -30 : -1); }
      else if (e.key === "ArrowRight") { e.preventDefault(); playbackController.stepFrames(e.shiftKey ? 30 : 1); }
      else if (e.key === "Home") playbackController.seekTo(0);
      else if (e.key === "End") { e.preventDefault(); playbackController.seekTo(projectDurationUs(store.project)); }
      else if (e.key === "-" || e.key === "_") { e.preventDefault(); store.setZoom(store.zoom / 1.4); }
      else if (e.key === "=" || e.key === "+") { e.preventDefault(); store.setZoom(store.zoom * 1.4); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <TooltipProvider delay={400} closeDelay={80}>
      <div className="flex h-[100svh] w-screen flex-col overflow-hidden bg-bg text-ink">
        {!browserSupported && (
          <div role="alert" className="flex items-center justify-center gap-2 border-b border-warn-line bg-warn-soft px-4 py-2 text-2xs leading-relaxed text-warn">
            <IconAlert size={14} className="shrink-0" />
            <span>This browser does not support WebCodecs (VideoDecoder / VideoEncoder). Import, preview and export may be unavailable — please use a recent version of Chrome, Edge or Safari.</span>
          </div>
        )}
        <EditorHeader />
        <div ref={splitAreaRef} className="flex min-h-0 flex-1">
          <Sidebar mobile={isMobile} />
          <main className="flex min-h-0 min-w-0 flex-1 flex-col"><VideoPreview /></main>
        </div>
        {isMobile ? (
          <>
            <div className="shrink-0 border-t border-line-subtle bg-surface-1 px-2 py-1"><MobileScrubber /></div>
            <MobileDock />
            <ToolNavigation mobile />
          </>
        ) : (
          <>
            <div
              role="separator" aria-orientation="horizontal" aria-label="Resize timeline" tabIndex={0}
              onPointerDown={split.onPointerDown} onKeyDown={split.onKeyDown}
              className={cx("group relative z-20 h-1.5 shrink-0 cursor-row-resize border-t border-line-subtle bg-surface-1 transition-colors", split.dragging ? "bg-primary/40" : "hover:bg-primary/25")}
            >
              <span aria-hidden className={cx("pointer-events-none absolute left-1/2 top-1/2 h-0.5 w-8 -translate-x-1/2 -translate-y-1/2 rounded-full bg-line-strong opacity-0 transition-opacity group-hover:opacity-100", split.dragging && "opacity-100")} />
            </div>
            <Timeline height={split.height} expanded={split.expanded} onToggleExpand={split.toggleExpanded} />
          </>
        )}
        {toasts.length > 0 && (
          <div role="status" aria-live="polite" className="pointer-events-none fixed inset-x-0 bottom-[calc(env(safe-area-inset-bottom)+4.75rem)] z-50 flex flex-col items-center gap-1.5 px-3 sm:bottom-7">
            {toasts.map((toast) => (
              <div key={toast.id} className="pointer-events-auto flex max-w-full items-center gap-2.5 rounded-xl border border-line bg-popover py-2.5 pl-3.5 pr-2 text-xs font-medium text-ink shadow-e3 backdrop-blur-sm animate-rise">
                <IconInfo size={15} className="shrink-0 text-primary" />
                <span className="min-w-0 truncate">{toast.message}</span>
                {toast.action ? (
                  <button type="button" onClick={() => { toast.action!.run(); dismissToast(toast.id); }} className="ml-1 shrink-0 cursor-pointer rounded-lg px-2.5 py-1 text-xs font-semibold text-primary hover:bg-primary-soft">{toast.action.label}</button>
                ) : <span className="w-1" />}
              </div>
            ))}
          </div>
        )}
      </div>
    </TooltipProvider>
  );
}
