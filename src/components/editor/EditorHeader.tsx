"use client";

import { useEditorStore } from "@/lib/stores/editorStore";
import ExportDialog from "./export/ExportDialog";
import { useState } from "react";
import type { AspectRatioId } from "@/lib/editor/model/types";

const ASPECTS: Array<{ id: AspectRatioId; label: string }> = [
  { id: "9:16", label: "9:16" },
  { id: "1:1", label: "1:1" },
  { id: "16:9", label: "16:9" },
];

export default function EditorHeader() {
  const project = useEditorStore((s) => s.project);
  const renameProject = useEditorStore((s) => s.renameProject);
  const setAspectRatio = useEditorStore((s) => s.setAspectRatio);
  const undo = useEditorStore((s) => s.undo);
  const redo = useEditorStore((s) => s.redo);
  const canUndo = useEditorStore((s) => s.past.length > 0);
  const canRedo = useEditorStore((s) => s.future.length > 0);
  const [showExport, setShowExport] = useState(false);

  return (
    <header className="h-16 flex items-center gap-3 px-3 sm:px-5 border-b border-[var(--border)] bg-[var(--panel)]/95 backdrop-blur-xl shrink-0 z-20">
      <div className="flex items-center gap-2.5 shrink-0">
        <div className="w-8 h-8 rounded-xl btn-accent flex items-center justify-center shadow-lg shadow-lime-300/5">
          <svg viewBox="0 0 24 24" fill="none" className="w-4 h-4" aria-hidden="true">
            <path d="M7 5.5v13l11-6.5-11-6.5Z" fill="currentColor" />
          </svg>
        </div>
        <div className="hidden sm:block leading-tight">
          <span className="font-semibold tracking-[-0.04em] text-sm">Reelcut</span>
          <span className="block text-[9px] text-[var(--text-faint)] tracking-[0.14em] uppercase mt-0.5">Studio</span>
        </div>
      </div>

      <div className="min-w-0 flex items-center gap-2 border-l border-[var(--border)] pl-3 sm:pl-4">
        <span className="hidden md:inline w-1.5 h-1.5 rounded-full bg-[var(--success)] shadow-[0_0_10px_var(--success)]" aria-hidden="true" />
        <input
          className="min-w-0 bg-transparent hover:bg-[var(--panel-2)] focus:bg-[var(--panel-2)] rounded-lg px-2.5 py-1.5 text-sm font-medium outline-none w-32 sm:w-52 transition-colors"
          value={project.name}
          onChange={(e) => renameProject(e.target.value)}
          aria-label="Project name"
        />
        <span className="hidden lg:inline text-[10px] text-[var(--text-faint)] whitespace-nowrap">Saved locally</span>
      </div>

      <div className="hidden md:flex items-center gap-1 ml-1 p-0.5 rounded-lg bg-black/20 border border-[var(--border)]">
        {ASPECTS.map((a) => (
          <button
            key={a.id}
            onClick={() => setAspectRatio(a.id)}
            className={`px-2.5 py-1 text-xs rounded-md font-medium transition-colors ${
              project.aspectRatio === a.id
                ? "bg-[var(--panel-hover)] text-white shadow-sm"
                : "text-[var(--text-dim)] hover:text-white"
            }`}
          >
            {a.label}
          </button>
        ))}
      </div>

      <div className="flex-1" />

      <div className="hidden sm:flex items-center -space-x-1">
        <button
          onClick={undo}
          disabled={!canUndo}
          title="Undo (⌘Z)"
          aria-label="Undo"
          className="w-8 h-8 rounded-md text-[var(--text-dim)] hover:text-white hover:bg-white/10 disabled:opacity-30 disabled:hover:bg-transparent flex items-center justify-center transition-colors"
        >
          <svg viewBox="0 0 24 24" fill="none" className="w-4 h-4" aria-hidden="true"><path d="M9 8 5 12l4 4M5 12h9a5 5 0 0 1 5 5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>
        </button>
        <button
          onClick={redo}
          disabled={!canRedo}
          title="Redo (⌘⇧Z)"
          aria-label="Redo"
          className="w-8 h-8 rounded-md text-[var(--text-dim)] hover:text-white hover:bg-white/10 disabled:opacity-30 disabled:hover:bg-transparent flex items-center justify-center transition-colors"
        >
          <svg viewBox="0 0 24 24" fill="none" className="w-4 h-4" aria-hidden="true"><path d="m15 8 4 4-4 4M19 12h-9a5 5 0 0 0-5 5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>
        </button>
      </div>

      <button
        onClick={() => setShowExport(true)}
        className="btn-accent px-3.5 sm:px-4 py-2 rounded-lg text-xs sm:text-sm font-bold transition-all"
      >
        <span className="hidden sm:inline">Export video</span><span className="sm:hidden">Export</span>
      </button>

      {showExport && <ExportDialog onClose={() => setShowExport(false)} />}
    </header>
  );
}
