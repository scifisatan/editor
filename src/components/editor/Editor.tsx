"use client";

import { useEffect } from "react";
import { useEditorStore, playbackController } from "@/lib/stores/editorStore";
import EditorHeader from "./EditorHeader";
import Sidebar from "./Sidebar";
import VideoPreview from "./preview/VideoPreview";
import Timeline from "./timeline/Timeline";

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
          if (store.selectedClipId) {
            e.preventDefault();
            store.deleteClipById(store.selectedClipId);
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
    <div className="h-screen w-screen flex flex-col bg-[var(--bg)] text-white select-none">
      {!browserSupported && (
        <div className="bg-[#3b2a10] text-[#ffd60a] text-xs px-4 py-2 text-center">
          This browser does not support WebCodecs (VideoDecoder / VideoEncoder).
          Import, preview and export may be unavailable — please use a recent
          version of Chrome, Edge or Safari.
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
        <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-50 bg-[#1C1C1F] border border-[var(--border)] rounded-lg px-4 py-2.5 text-sm shadow-xl">
          {toastMessage}
        </div>
      )}
    </div>
  );
}
