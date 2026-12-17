"use client";

import { useEffect, useState } from "react";
import { useEditorStore } from "@/lib/stores/editorStore";
import ExportDialog from "./export/ExportDialog";
import type { AspectRatioId } from "@/lib/editor/model/types";
import { projectDurationUs } from "@/lib/editor/timeline/TimelineEngine";
import { Logo } from "@/components/brand/Logo";
import { Button, IconButton, Segmented, Tooltip } from "@/components/ui";
import { IconExport, IconPanelLeft, IconRatioLandscape, IconRatioPortrait, IconRatioSquare, IconRedo, IconUndo } from "@/components/icons";

const ASPECTS: Array<{ value: AspectRatioId; icon: React.ReactNode; title: string }> = [
  { value: "9:16", icon: <IconRatioPortrait size={14} />, title: "Vertical 9:16" },
  { value: "1:1", icon: <IconRatioSquare size={14} />, title: "Square 1:1" },
  { value: "16:9", icon: <IconRatioLandscape size={14} />, title: "Landscape 16:9" },
];

function agoLabel(fromMs: number): string {
  const s = Math.round((Date.now() - fromMs) / 1000);
  if (s < 45) return "just now";
  const m = Math.round(s / 60);
  return m < 60 ? `${m}m ago` : `${Math.round(m / 60)}h ago`;
}

function SaveIndicator() {
  const saveState = useEditorStore((s) => s.saveState);
  const lastSavedAt = useEditorStore((s) => s.lastSavedAt);
  const [, setTick] = useState(0);
  useEffect(() => {
    if (saveState !== "saved" || lastSavedAt === null) return;
    const id = setInterval(() => setTick((n) => n + 1), 30_000);
    return () => clearInterval(id);
  }, [saveState, lastSavedAt]);

  if (saveState === "idle") return null;
  if (saveState === "error") {
    return (
      <Tooltip label="Your browser refused the write — it may be out of storage" side="bottom">
        <span className="mr-1 shrink-0 cursor-default text-2xs font-medium text-danger">Not saved</span>
      </Tooltip>
    );
  }
  return <span className="mr-1 hidden shrink-0 text-2xs text-ink-faint sm:inline">{saveState === "saving" ? "Saving…" : `Saved ${lastSavedAt ? agoLabel(lastSavedAt) : ""}`}</span>;
}

export default function EditorHeader() {
  const project = useEditorStore((s) => s.project);
  const aspectSheetOpen = useEditorStore((s) => s.mobileSheetPanel === "aspect");
  const canUndo = useEditorStore((s) => s.past.length > 0);
  const canRedo = useEditorStore((s) => s.future.length > 0);
  const workspaceOpen = useEditorStore((s) => s.workspaceOpen);
  const { renameProject, setAspectRatio, openMobileSheet, closeMobileSheet, undo, redo, toggleWorkspace } = useEditorStore.getState();
  const [showExport, setShowExport] = useState(false);

  const durationUs = projectDurationUs(project);
  const isEmpty = durationUs <= 0;
  const aspectIcon = project.aspectRatio === "9:16" ? <IconRatioPortrait size={12} /> : project.aspectRatio === "1:1" ? <IconRatioSquare size={12} /> : <IconRatioLandscape size={12} />;

  return (
    <header className="relative z-20 flex h-[50px] sm:h-[52px] shrink-0 items-center gap-1.5 sm:gap-3 border-b border-line-subtle bg-surface-1 px-2 sm:px-3 edge-light">
      <span className="hidden sm:flex">
        <IconButton label="Toggle working panel  ⌘J / ⌘B" icon={<IconPanelLeft size={16} />} onClick={toggleWorkspace} aria-pressed={workspaceOpen} size="sm" />
      </span>
      <span className="flex shrink-0 items-center gap-2"><Logo size={26} /></span>
      <span aria-hidden className="hidden sm:block mx-0.5 h-4 w-px bg-line-subtle" />

      <input
        className="min-w-0 flex-1 sm:flex-initial sm:w-48 max-w-[130px] sm:max-w-none truncate rounded-md border border-transparent bg-transparent px-2 py-1 text-xs sm:text-[13px] font-medium tracking-[-0.01em] text-ink outline-none transition-colors hover:border-line hover:bg-surface-2 focus:border-ring focus:bg-surface-2"
        value={project.name} onChange={(e) => renameProject(e.target.value)} aria-label="Project name" placeholder="Untitled project" spellCheck={false}
      />

      <button
        onClick={() => (aspectSheetOpen ? closeMobileSheet() : openMobileSheet("aspect"))}
        aria-label={`Aspect ratio: ${project.aspectRatio}. Change aspect ratio.`}
        aria-haspopup="dialog" aria-expanded={aspectSheetOpen}
        className="flex sm:hidden h-7 shrink-0 items-center gap-1 rounded-md border border-line bg-surface-2 px-1.5 text-2xs font-medium text-ink hover:bg-surface-3"
      >
        {aspectIcon}<span className="font-mono text-[10px] tabular-nums">{project.aspectRatio}</span>
      </button>

      <div className="hidden sm:block">
        <Segmented
          size="sm" ariaLabel="Canvas aspect ratio" value={project.aspectRatio} onChange={setAspectRatio}
          options={ASPECTS.map((a) => ({ value: a.value, title: a.title, label: <>{a.icon}<span className="font-mono text-[10px] tabular-nums">{a.value}</span></> }))}
        />
      </div>

      <div className="flex-1" />
      <SaveIndicator />
      {!isEmpty && <span className="hidden sm:inline font-mono text-2xs tabular-nums text-ink-faint mr-1">{(durationUs / 1e6).toFixed(1)}s</span>}

      <div className="flex shrink-0 items-center gap-0.5">
        <IconButton label="Undo  ⌘Z" icon={<IconUndo size={15} />} onClick={undo} disabled={!canUndo} size="sm" />
        <IconButton label="Redo  ⇧⌘Z" icon={<IconRedo size={15} />} onClick={redo} disabled={!canRedo} size="sm" />
      </div>
      <span aria-hidden className="hidden sm:block mx-0.5 h-4 w-px bg-line-subtle" />

      <Tooltip label={isEmpty ? "Add a clip to the timeline first" : "Render and download"} side="bottom">
        <Button variant="primary" size="sm" className="shrink-0 px-2 sm:px-3 h-7 sm:h-8" icon={<IconExport size={14} />} disabled={isEmpty} onClick={() => setShowExport(true)}>
          <span className="hidden sm:inline">Export</span>
        </Button>
      </Tooltip>

      <ExportDialog open={showExport} onOpenChange={setShowExport} />
    </header>
  );
}
