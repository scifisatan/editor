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
    <header className="h-14 flex items-center gap-4 px-4 border-b border-[var(--border)] bg-[var(--panel)] shrink-0 z-20">
      <div className="flex items-center gap-2.5">
        <div className="w-7 h-7 rounded-lg btn-accent flex items-center justify-center text-[13px] font-black">
          ▶
        </div>
        <span className="font-bold tracking-tight text-sm">Reelcut</span>
      </div>

      <input
        className="bg-transparent hover:bg-[var(--panel-2)] focus:bg-[var(--panel-2)] rounded-md px-2.5 py-1.5 text-sm font-medium outline-none w-56 transition-colors"
        value={project.name}
        onChange={(e) => renameProject(e.target.value)}
        aria-label="Project name"
      />

      <div className="flex items-center gap-1 ml-2 p-0.5 rounded-lg bg-[var(--panel-2)] border border-[var(--border)]">
        {ASPECTS.map((a) => (
          <button
            key={a.id}
            onClick={() => setAspectRatio(a.id)}
            className={`px-2.5 py-1 text-xs rounded-md font-medium transition-colors ${
              project.aspectRatio === a.id
                ? "bg-white/10 text-white"
                : "text-[var(--text-dim)] hover:text-white"
            }`}
          >
            {a.label}
          </button>
        ))}
      </div>

      <div className="flex-1" />

      <button
        onClick={undo}
        disabled={!canUndo}
        title="Undo (⌘Z)"
        className="w-8 h-8 rounded-md text-[var(--text-dim)] hover:text-white hover:bg-white/10 disabled:opacity-30 disabled:hover:bg-transparent flex items-center justify-center transition-colors"
      >
        ↩
      </button>
      <button
        onClick={redo}
        disabled={!canRedo}
        title="Redo (⌘⇧Z)"
        className="w-8 h-8 -ml-3 rounded-md text-[var(--text-dim)] hover:text-white hover:bg-white/10 disabled:opacity-30 disabled:hover:bg-transparent flex items-center justify-center transition-colors"
      >
        ↪
      </button>

      <button
        onClick={() => setShowExport(true)}
        className="btn-accent px-4 py-1.5 rounded-lg text-sm font-semibold transition-all"
      >
        Export
      </button>

      {showExport && <ExportDialog onClose={() => setShowExport(false)} />}
    </header>
  );
}
