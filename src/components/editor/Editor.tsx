"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useEditorStore, playbackController } from "@/lib/stores/editorStore";
import { useMediaQuery } from "@/lib/useMediaQuery";
import EditorHeader from "./EditorHeader";
import ProjectsHome from "./projects/ProjectsHome";
import Sidebar from "./Sidebar";
import InspectorSidebar from "./InspectorSidebar";
import { ToolNavigation } from "./Workspace";
import VideoPreview from "./preview/VideoPreview";
import Timeline from "./timeline/Timeline";
import MobileScrubber from "./mobile/MobileScrubber";
import MobileDock from "./mobile/MobileDock";
import { chordKeepsPlainShortcut, fieldOwnsKey } from "./keyboardFocus";
import { TooltipProvider } from "@/components/ui";
import { projectDurationUs } from "@/lib/editor/timeline/TimelineEngine";
import { IconAlert, IconInfo } from "@/components/icons";

/* ------------------------------------------------------------- split sizing */

/** The preview must never collapse to a sliver, and the timeline must always
 *  show its ruler plus at least one lane. Both ends are enforced on every
 *  drag frame and again on window resize. */
const MIN_TIMELINE = 132;
const MIN_PREVIEW = 220;
const DEFAULT_TIMELINE = 220;
/** The separator row between the middle panels and the timeline (h-1.5). */
const HANDLE_H = 6;
const STORAGE_KEY = "reelcut:timeline-height";

function clampTimeline(height: number, available: number): number {
  const max = Math.max(MIN_TIMELINE, available - MIN_PREVIEW);
  return Math.round(Math.min(max, Math.max(MIN_TIMELINE, height)));
}

/**
 * Vertical space shared by the preview row and the timeline: everything
 * between the header's bottom edge and the viewport bottom, minus the handle.
 *
 * `offsetTop` of the middle row IS the header height, and it stays fixed
 * during a drag (the header never changes height), so this can be sampled at
 * any point — before, during or after a resize — without snapshotting.
 */
function timelineAvailable(el: HTMLElement | null): number {
  return window.innerHeight - (el?.offsetTop ?? 0) - HANDLE_H;
}

/**
 * Drag-to-resize split between the preview stage and the full-width timeline.
 *
 * A video editor's timeline is the primary work surface — how many lanes you
 * can see at once decides whether multi-track editing is practical. A fixed
 * height forces one answer on everybody, so this lets the ratio be the user's
 * decision and remembers it.
 */
function useTimelineSplit() {
  // Points at the middle row (library · preview · inspector). The timeline
  // lives below it, so its height is measured against the viewport bottom.
  const areaRef = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState(DEFAULT_TIMELINE);
  const [dragging, setDragging] = useState(false);
  // Expand is a temporary view, not a new preference: it borrows every pixel
  // the preview can spare and gives them back on collapse, leaving the saved
  // height untouched. Zoom and selection live in the store and are unaffected.
  const [expanded, setExpanded] = useState(false);
  const [maxHeight, setMaxHeight] = useState(DEFAULT_TIMELINE);

  // Restore after mount — reading localStorage during render would desync
  // the server-rendered markup.
  useEffect(() => {
    const stored = Number(window.localStorage.getItem(STORAGE_KEY));
    if (Number.isFinite(stored) && stored > 0) {
      setHeight(clampTimeline(stored, timelineAvailable(areaRef.current)));
    }
  }, []);

  // Keep the split legal when the window itself changes size.
  useEffect(() => {
    const el = areaRef.current;
    if (!el) return;
    const observer = new ResizeObserver(() => {
      setHeight((h) => clampTimeline(h, timelineAvailable(el)));
      setMaxHeight(clampTimeline(Infinity, timelineAvailable(el)));
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const onPointerDown = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    const el = areaRef.current;
    if (!el) return;
    e.preventDefault();
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    setDragging(true);
    // Grabbing the handle means "I'll size it myself": leave expand mode.
    setExpanded(false);

    const move = (ev: PointerEvent) => {
      // Pointer height above the viewport bottom, minus the handle, is the
      // timeline height; `el`'s offsetTop is stable so `available` is too.
      const h = window.innerHeight - ev.clientY - HANDLE_H;
      setHeight(clampTimeline(h, timelineAvailable(el)));
    };
    const up = () => {
      setDragging(false);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      setHeight((h) => {
        window.localStorage.setItem(STORAGE_KEY, String(h));
        return h;
      });
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  }, []);

  // Keyboard resizing — the handle is a real separator, so arrow keys move it.
  const onKeyDown = useCallback((e: React.KeyboardEvent<HTMLDivElement>) => {
    const el = areaRef.current;
    if (!el) return;
    const step = e.shiftKey ? 48 : 12;
    if (e.key === "ArrowUp" || e.key === "ArrowDown") setExpanded(false);
    if (e.key === "ArrowUp") {
      e.preventDefault();
      setHeight((h) => clampTimeline(h + step, timelineAvailable(el)));
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      setHeight((h) => clampTimeline(h - step, timelineAvailable(el)));
    }
  }, []);

  // Returned as a tuple rather than one object: bundling the ref alongside the
  // plain values makes every `split.height` read look like a ref access to the
  // react-hooks lint rule.
  const toggleExpanded = useCallback(() => {
    setMaxHeight(clampTimeline(Infinity, timelineAvailable(areaRef.current)));
    setExpanded((x) => !x);
  }, []);

  return [
    areaRef,
    {
      height: expanded ? Math.max(height, maxHeight) : height,
      dragging,
      expanded,
      toggleExpanded,
      onPointerDown,
      onKeyDown,
    },
  ] as const;
}

/* -------------------------------------------------------------------- shell */

export default function Editor() {
  const initialize = useEditorStore((s) => s.initialize);
  const view = useEditorStore((s) => s.view);
  const browserSupported = useEditorStore((s) => s.browserSupported);
  const toasts = useEditorStore((s) => s.toasts);
  const dismissToast = useEditorStore((s) => s.dismissToast);
  const [splitAreaRef, split] = useTimelineSplit();

  // Shared workspace instances survive the responsive switch at 640px,
  // consistent with the dialog's
  // `bottomStickOnMobile` and the header's Tailwind `sm:` responsive rules.
  const isMobile = useMediaQuery("(max-width: 640px)");

  useEffect(() => {
    void initialize();
  }, [initialize]);

  /**
   * Refuse to close on unsaved work.
   *
   * Autosave debounces 900ms, so closing the tab within that window of the
   * last edit lost it with no warning at all. The export dialog already
   * refuses every dismissal route mid-render for exactly this reason; the same
   * care simply never reached the tab.
   */
  useEffect(() => {
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      const { saveState, isExporting, unstoredAssetIds, project } = useEditorStore.getState();
      const mediaAtRisk = project.mediaAssets.some((a) => unstoredAssetIds.includes(a.id));
      if (saveState === "saving" || saveState === "error" || isExporting || mediaAtRisk) {
        e.preventDefault();
        e.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, []);

  // A file dropped where nothing accepts it makes the browser OPEN it, which
  // replaces the editor. Drop zones handle their own events first. → INV-UI-006
  useEffect(() => {
    const refuse = (e: DragEvent) => {
      if (e.defaultPrevented || !e.dataTransfer?.types.includes("Files")) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "none";
    };
    window.addEventListener("dragover", refuse);
    window.addEventListener("drop", refuse);
    return () => {
      window.removeEventListener("dragover", refuse);
      window.removeEventListener("drop", refuse);
    };
  }, []);

  // Keyboard shortcuts
  useEffect(() => {
    // See keyboardFocus.ts: text fields own every key, sliders and buttons
    // only their own — so ⌘Z still works right after a volume drag.
    const focusOwns = (e: KeyboardEvent) =>
      fieldOwnsKey(e.target instanceof HTMLElement ? e.target : null, e);

    /**
     * An open overlay owns the keyboard while it is up.
     *
     * These handlers live on `window`, so without this check every bare-letter
     * shortcut still reached the timeline behind an open layer: reading the
     * export dialog and pressing W silently trimmed away half a clip. Escape
     * and Tab are untouched — Base UI handles those on the layer itself.
     *
     * The list is an allowlist rather than a `[data-slot$="-popup"]` suffix
     * match, and has to stay one: `tooltip-popup` and `toast-popup` also end
     * in `-popup`, so a suffix match would disable every shortcut for as long
     * as a tooltip was showing — i.e. whenever the pointer rested on a button.
     * Only layers that actually take focus belong here.
     */
    const KEYBOARD_OWNING_LAYERS = [
      "dialog-popup",
      "alert-dialog-popup",
      "popover-popup",
      "context-menu-popup",
      "menu-popup",
      "select-popup",
    ]
      .map((slot) => `[data-slot="${slot}"]`)
      .join(", ");

    const modalIsOpen = () =>
      document.querySelector(KEYBOARD_OWNING_LAYERS) !== null ||
      useEditorStore.getState().mobileSheetPanel !== null && window.matchMedia("(max-width: 640px)").matches;

    const onKey = (e: KeyboardEvent) => {
      const store = useEditorStore.getState();
      if (store.view !== "editor") return;
      if (focusOwns(e)) return;
      if (modalIsOpen()) return;

      // Modifier-led commands resolve first: `e.key` for ⌘C is still "c", so
      // letting them fall through to the plain-key switch below would fire
      // both the command and the bare-letter shortcut.
      if (e.metaKey || e.ctrlKey) {
        switch (e.key.toLowerCase()) {
          case "z":
            e.preventDefault();
            if (e.shiftKey) store.redo();
            else store.undo();
            return;
          case "c":
            e.preventDefault();
            store.copySelectedClips();
            return;
          case "x":
            e.preventDefault();
            store.cutSelectedClips();
            return;
          case "v":
            e.preventDefault();
            store.pasteClips();
            return;
          case "d":
            e.preventDefault();
            store.duplicateSelectedClips();
            return;
          // Both existing panel shortcuts toggle the single working panel.
          case "j":
            e.preventDefault();
            store.toggleWorkspace();
            return;
          case "b":
            e.preventDefault();
            store.toggleWorkspace();
            return;
          case "i":
            e.preventDefault();
            store.toggleInspector();
            return;
          case "a":
            e.preventDefault();
            store.selectClips(store.project.tracks.flatMap((t) => t.clips.map((c) => c.id)));
            return;
          // Autosave already covers this; the chord exists because hands press
          // it anyway, and the browser's "Save page" dialog is never wanted.
          case "s":
            e.preventDefault();
            void store.saveNow();
            return;
        }
        // Any other chord belongs to the browser, not to the bare-letter
        // shortcuts below.
        if (!chordKeepsPlainShortcut(e.key)) return;
      }

      switch (e.key) {
        // K joins Space: the JKL cluster is the transport every NLE ships,
        // and it keeps the editing hand on the home row.
        case " ":
        case "k":
        case "K":
          e.preventDefault();
          playbackController.toggle();
          break;
        case "j":
        case "J":
          e.preventDefault();
          playbackController.seekTo(
            Math.max(0, store.playheadUs - 1_000_000),
          );
          break;
        case "l":
        case "L":
          e.preventDefault();
          playbackController.seekTo(store.playheadUs + 1_000_000);
          break;
        case "s":
        case "S":
          store.splitSelectedAtPlayhead();
          break;
        // Q/W are split-and-discard-one-side — the fastest way to top and
        // tail a clip without producing a fragment you then have to delete.
        case "q":
        case "Q":
          store.trimSelectionToSide("left");
          break;
        case "w":
        case "W":
          store.trimSelectionToSide("right");
          break;
        case "n":
        case "N":
          store.toggleSnapping();
          break;
        case "Delete":
        case "Backspace":
          if (store.selectedClipIds.length > 0) {
            e.preventDefault();
            store.deleteSelectedClips();
          }
          break;
        case "Escape":
          if (store.selectedClipIds.length > 0) {
            store.setSelectedClip(null);
          }
          break;
        case "ArrowLeft":
          e.preventDefault();
          playbackController.stepFrames(e.shiftKey ? -30 : -1);
          break;
        case "ArrowRight":
          e.preventDefault();
          playbackController.stepFrames(e.shiftKey ? 30 : 1);
          break;
        case "Home":
          playbackController.seekTo(0);
          break;
        case "End":
          e.preventDefault();
          playbackController.seekTo(projectDurationUs(store.project));
          break;
        // Zoom shares the bracket keys with most NLEs.
        case "-":
        case "_":
          e.preventDefault();
          store.setZoom(store.zoom / 1.4);
          break;
        case "=":
        case "+":
          e.preventDefault();
          store.setZoom(store.zoom * 1.4);
          break;
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    // A single shared provider means every tooltip in the editor uses one
    // delay budget: the first costs 400ms, neighbours open instantly while the
    // group stays "warm". Per-tooltip timers made scanning a toolbar feel slow.
    <TooltipProvider delay={400} closeDelay={80}>
      {view === "home" ? (
        <ProjectsHome />
      ) : (
        <div className="flex h-[100svh] w-screen flex-col overflow-hidden bg-bg text-ink">
          {!browserSupported && (
            <div
              role="alert"
              className="flex items-center justify-center gap-2 border-b border-warn-line bg-warn-soft px-4 py-2 text-2xs leading-relaxed text-warn"
            >
              <IconAlert size={14} className="shrink-0" />
              <span>
                This browser does not support WebCodecs (VideoDecoder / VideoEncoder).
                Import, preview and export may be unavailable — please use a recent
                version of Chrome, Edge or Safari.
              </span>
            </div>
          )}

          <EditorHeader />

          <div ref={splitAreaRef} className="flex min-h-0 flex-1">
            <Sidebar mobile={isMobile} />
            <main className="flex min-h-0 min-w-0 flex-1 flex-col">
              <VideoPreview />
            </main>
            {!isMobile && <InspectorSidebar />}
          </div>
          {isMobile ? (
            <>
              <div className="shrink-0 border-t border-line-subtle bg-surface-1 px-2 py-1">
                <MobileScrubber />
              </div>
              {/* Clip actions (only while selected) sit next to the timeline
                  they act on; the tool row is the single, always-present nav. */}
              <MobileDock />
              <ToolNavigation mobile />
            </>
          ) : (
            <>
              {/* Split handle. `separator` with aria-orientation is the role a
                  screen reader announces as a resizable divider. */}
              <div
                role="separator"
                aria-orientation="horizontal"
                aria-label="Resize timeline"
                tabIndex={0}
                onPointerDown={split.onPointerDown}
                onKeyDown={split.onKeyDown}
                className={[
                  "group relative z-20 h-1.5 shrink-0 cursor-row-resize",
                  "border-t border-line-subtle bg-surface-1",
                  "transition-colors duration-(--dur-1)",
                  split.dragging ? "bg-primary/40" : "hover:bg-primary/25",
                ].join(" ")}
              >
                {/* Grip: a hint, not chrome — it only resolves on hover. */}
                <span
                  aria-hidden
                  className={[
                    "pointer-events-none absolute left-1/2 top-1/2 h-0.5 w-8 -translate-x-1/2 -translate-y-1/2 rounded-full",
                    "bg-line-strong opacity-0 transition-opacity duration-(--dur-1) group-hover:opacity-100",
                    split.dragging && "opacity-100",
                  ]
                    .filter(Boolean)
                    .join(" ")}
                />
              </div>

              {/* Full-width precision timeline */}
              <Timeline
                height={split.height}
                expanded={split.expanded}
                onToggleExpand={split.toggleExpanded}
              />
            </>
          )}
        </div>
      )}

      {/* Toast stack — shared across Home and Editor views */}
      {toasts.length > 0 && (
        <div
          role="status"
          aria-live="polite"
          className="pointer-events-none fixed inset-x-0 bottom-[calc(env(safe-area-inset-bottom)+4.75rem)] z-50 flex flex-col items-center gap-1.5 px-3 sm:bottom-7"
        >
          {toasts.map((toast) => (
            <div
              key={toast.id}
              className="pointer-events-auto flex max-w-full items-center gap-2.5 rounded-xl border border-line bg-popover py-2.5 pl-3.5 pr-2 text-xs font-medium text-ink shadow-e3 backdrop-blur-sm animate-rise"
            >
              <IconInfo size={15} className="shrink-0 text-primary" />
              <span className="line-clamp-3 min-w-0 break-words">{toast.message}</span>
              {toast.action ? (
                <button
                  type="button"
                  onClick={() => {
                    toast.action!.run();
                    dismissToast(toast.id);
                  }}
                  className="ml-1 shrink-0 cursor-pointer rounded-lg px-2.5 py-1 text-xs font-semibold text-primary transition-colors duration-(--dur-1) hover:bg-primary-soft active:bg-primary-soft/80"
                >
                  {toast.action.label}
                </button>
              ) : (
                <span className="w-1" />
              )}
            </div>
          ))}
        </div>
      )}
    </TooltipProvider>
  );
}

