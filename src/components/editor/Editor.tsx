"use client";

import { useEffect } from "react";
import { useEditorStore, playbackController } from "@/lib/stores/editorStore";
import EditorHeader from "./EditorHeader";
import Sidebar from "./Sidebar";
import VideoPreview from "./preview/VideoPreview";
import Timeline from "./timeline/Timeline";
import { IconAlert, IconInfo } from "@/components/icons";

export default function Editor() {
  const initialize = useEditorStore((s) => s.initialize);
  const browserSupported = useEditorStore((s) => s.browserSupported);
  const toastMessage = useEditorStore((s) => s.toastMessage);

  useEffect(() => {
    void initialize();
  }, [initialize]);

  // Keyboard shortcuts
  useEffect(() => {
    const isTypingTarget = (el: EventTarget | null) =>
      el instanceof HTMLElement &&
      (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable);

    const onKey = (e: KeyboardEvent) => {
      if (isTypingTarget(e.target)) return;
      const store = useEditorStore.getState();

      // L3: bind the shortcuts the header buttons advertise.
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) store.redo();
        else store.undo();
        return;
      }

      switch (e.key) {
        case " ":
          e.preventDefault();
          playbackController.toggle();
          break;
        case "s":
        case "S":
          store.splitSelectedAtPlayhead();
          break;
        case "Delete":
        case "Backspace":
          if (store.selectedClipIds.length > 0) {
            e.preventDefault();
            store.deleteSelectedClips();
          }
          break;
        case "a":
        case "A":
          if (e.metaKey || e.ctrlKey) {
            e.preventDefault();
            const ids = store.project.tracks.flatMap((t) =>
              t.clips.map((c) => c.id),
            );
            store.selectClips(ids);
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
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <div className="h-screen w-screen flex flex-col bg-bg text-ink select-none">
      {!browserSupported && (
        <div className="flex items-center justify-center gap-2 border-b border-warn-line bg-warn-soft px-4 py-2 text-2xs leading-relaxed text-warn">
          <IconAlert size={14} className="shrink-0" />
          <span>
            This browser does not support WebCodecs (VideoDecoder / VideoEncoder).
            Import, preview and export may be unavailable — please use a recent
            version of Chrome, Edge or Safari.
          </span>
        </div>
      )}

      <EditorHeader />

      <div className="flex-1 flex min-h-0">
        <Sidebar />
        <main className="flex-1 flex flex-col min-w-0 min-h-0">
          <VideoPreview />
          <Timeline />
        </main>
      </div>

      {toastMessage && (
        <div
          role="status"
          className="fixed bottom-7 left-1/2 z-50 flex items-center gap-2.5 rounded-lg border border-line bg-surface-3 px-3.5 py-2.5 text-xs font-medium text-ink shadow-e3 backdrop-blur-sm animate-rise"
        >
          <IconInfo size={15} className="text-accent shrink-0" />
          {toastMessage}
        </div>
      )}
    </div>
  );
}
