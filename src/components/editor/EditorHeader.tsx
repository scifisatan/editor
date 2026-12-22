"use client";

import { useEffect, useState } from "react";
import { useEditorStore } from "@/lib/stores/editorStore";
import ExportDialog from "./export/ExportDialog";
import { projectDurationUs } from "@/lib/editor/timeline/TimelineEngine";
import { Button, IconButton, Tooltip, cx } from "@/components/ui";
import {
  IconArrowLeft,
  IconExport,
  IconPanelLeft,
  IconPanelRight,
  IconRatioLandscape,
  IconRatioPortrait,
  IconRatioSquare,
  IconRedo,
  IconUndo,
} from "@/components/icons";

function agoLabel(fromMs: number): string {
  const seconds = Math.round((Date.now() - fromMs) / 1000);
  if (seconds < 45) return "just now";
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  return `${Math.round(minutes / 60)}h ago`;
}

function SaveIndicator() {
  const saveState = useEditorStore((s) => s.saveState);
  const lastSavedAt = useEditorStore((s) => s.lastSavedAt);
  const unstored = useEditorStore((s) => s.project.mediaAssets.filter((a) => s.unstoredAssetIds.includes(a.id)).length);
  const [, setTick] = useState(0);
  useEffect(() => {
    if (saveState !== "saved" || lastSavedAt === null) return;
    const id = setInterval(() => setTick((n) => n + 1), 30_000);
    return () => clearInterval(id);
  }, [saveState, lastSavedAt]);

  if (unstored > 0 && saveState !== "error") {
    return (
      <Tooltip label={`Your browser had no room to store ${unstored === 1 ? "one of your files" : `${unstored} of your files`}. Export before closing this tab, or free up space and press ⌘S.`} side="bottom">
        <span className="mr-1 inline-flex shrink-0 cursor-default items-center gap-1.5 rounded-full border border-danger-line bg-danger-soft px-2 py-0.5 text-[10.5px] font-medium text-danger">
          <span className="h-1.5 w-1.5 rounded-full bg-danger" />
          Media not saved
        </span>
      </Tooltip>
    );
  }

  if (saveState === "idle") return null;

  if (saveState === "error") {
    return (
      <Tooltip label="Your browser refused the write — it may be out of storage" side="bottom">
        <span className="mr-1 inline-flex shrink-0 cursor-default items-center gap-1.5 rounded-full border border-danger-line bg-danger-soft px-2 py-0.5 text-[10.5px] font-medium text-danger">
          <span className="h-1.5 w-1.5 rounded-full bg-danger" />
          Not saved
        </span>
      </Tooltip>
    );
  }

  return (
    <span className="mr-1 hidden shrink-0 items-center gap-1.5 rounded-full border border-line-subtle bg-surface-2/80 px-2 py-0.5 text-[10.5px] text-ink-muted md:inline-flex">
      <span
        className={cx(
          "h-1.5 w-1.5 rounded-full",
          saveState === "saving" ? "animate-pulse bg-warn" : "bg-success",
        )}
      />
      {saveState === "saving"
        ? "Saving…"
        : `Saved ${lastSavedAt ? agoLabel(lastSavedAt) : ""}`}
    </span>
  );
}

/**
 * Single clean studio top bar.
 *
 * One control, one home:
 * - Left panel toggle lives here (no duplicate `×` inside the panel).
 * - Right inspector toggle lives here (no duplicate `×` inside the inspector).
 * - Aspect ratio lives in the Right Inspector on desktop (`lg:`), and appears
 *   in this header ONLY on compact viewports (`lg:hidden`) where the inspector
 *   is not docked.
 */
export default function EditorHeader() {
  const project = useEditorStore((s) => s.project);
  const renameProject = useEditorStore((s) => s.renameProject);
  const aspectSheetOpen = useEditorStore((s) => s.mobileSheetPanel === "aspect");
  const openMobileSheet = useEditorStore((s) => s.openMobileSheet);
  const closeMobileSheet = useEditorStore((s) => s.closeMobileSheet);
  const returnToProjects = useEditorStore((s) => s.returnToProjects);
  const undo = useEditorStore((s) => s.undo);
  const redo = useEditorStore((s) => s.redo);
  const canUndo = useEditorStore((s) => s.past.length > 0);
  const canRedo = useEditorStore((s) => s.future.length > 0);
  const workspaceOpen = useEditorStore((s) => s.workspaceOpen);
  const toggleWorkspace = useEditorStore((s) => s.toggleWorkspace);
  const inspectorOpen = useEditorStore((s) => s.inspectorOpen);
  const toggleInspector = useEditorStore((s) => s.toggleInspector);
  const [showExport, setShowExport] = useState(false);

  const durationUs = projectDurationUs(project);
  const isEmpty = durationUs <= 0;

  return (
    <header className="relative z-20 flex h-12 shrink-0 items-center gap-1.5 sm:gap-2.5 border-b border-line-subtle bg-surface-1 px-2 sm:px-3 edge-light">
      {/* Back to Projects Home */}
      <Tooltip label="Back to Projects" side="bottom">
        <button
          type="button"
          onClick={() => void returnToProjects()}
          aria-label="Back to Projects"
          className="flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-lg border border-line-subtle bg-surface-2/80 px-2 sm:px-2.5 text-xs font-medium text-ink-muted transition-colors duration-(--dur-1) hover:border-line-strong hover:bg-surface-3 hover:text-ink"
        >
          <IconArrowLeft size={14} />
          <span className="hidden sm:inline">Projects</span>
        </button>
      </Tooltip>

      <span aria-hidden className="hidden sm:block h-4 w-px bg-line-subtle" />

      {/* Left panel toggle (desktop) */}
      <span className="hidden sm:flex">
        <IconButton
          label={workspaceOpen ? "Hide media panel  ⌘B" : "Show media panel  ⌘B"}
          icon={<IconPanelLeft size={16} />}
          onClick={toggleWorkspace}
          active={workspaceOpen}
          size="sm"
        />
      </span>

      {/* Project title input */}
      <input
        className={cx(
          "min-w-0 flex-1 sm:flex-initial sm:w-56 max-w-[160px] sm:max-w-none truncate rounded-md border border-transparent bg-transparent px-2 py-1",
          "text-xs sm:text-[13px] font-semibold tracking-[-0.015em] text-ink outline-none",
          "transition-colors duration-(--dur-1)",
          "hover:border-line hover:bg-surface-2",
          "focus:border-ring focus:bg-surface-2",
        )}
        value={project.name}
        onChange={(e) => renameProject(e.target.value)}
        aria-label="Project name"
        placeholder="Untitled edit"
        spellCheck={false}
      />

      {/* Compact aspect ratio trigger — ONLY shown below `lg:` where the
          Right Inspector (which owns Canvas Format on desktop) is not docked. */}
      <button
        type="button"
        onClick={() => (aspectSheetOpen ? closeMobileSheet() : openMobileSheet("aspect"))}
        aria-label={`Aspect ratio: ${project.aspectRatio}. Change aspect ratio.`}
        aria-haspopup="dialog"
        aria-expanded={aspectSheetOpen}
        className="flex lg:hidden h-7 shrink-0 cursor-pointer items-center gap-1 rounded-md border border-line bg-surface-2 px-2 text-2xs font-medium text-ink transition-colors hover:bg-surface-3 active:bg-surface-4"
      >
        {project.aspectRatio === "9:16" ? (
          <IconRatioPortrait size={12} />
        ) : project.aspectRatio === "1:1" ? (
          <IconRatioSquare size={12} />
        ) : (
          <IconRatioLandscape size={12} />
        )}
        <span className="font-mono text-[10px] tabular-nums">{project.aspectRatio}</span>
      </button>

      <div className="flex-1" />

      {/* Save status */}
      <SaveIndicator />

      {/* Undo / Redo */}
      <div className="flex items-center gap-0.5 shrink-0">
        <IconButton
          label="Undo  ⌘Z"
          icon={<IconUndo size={15} />}
          onClick={undo}
          disabled={!canUndo}
          size="sm"
        />
        <IconButton
          label="Redo  ⇧⌘Z"
          icon={<IconRedo size={15} />}
          onClick={redo}
          disabled={!canRedo}
          size="sm"
        />
      </div>

      {/* Right inspector toggle (wide desktop) */}
      <span className="hidden lg:flex">
        <IconButton
          label={inspectorOpen ? "Hide inspector  ⌘I" : "Show inspector  ⌘I"}
          icon={<IconPanelRight size={16} />}
          onClick={toggleInspector}
          active={inspectorOpen}
          size="sm"
        />
      </span>

      <span aria-hidden className="hidden sm:block h-4 w-px bg-line-subtle" />

      {/* Export CTA */}
      <Tooltip
        label={isEmpty ? "Add a clip to the timeline first" : "Render and download"}
        side="bottom"
      >
        <Button
          variant="primary"
          size="sm"
          className="shrink-0 px-2.5 sm:px-3.5 h-7 sm:h-7.5 font-semibold shadow-e1"
          icon={<IconExport size={13} />}
          disabled={isEmpty}
          aria-label="Export"
          onClick={() => setShowExport(true)}
        >
          <span className="hidden sm:inline">Export</span>
        </Button>
      </Tooltip>

      <ExportDialog open={showExport} onOpenChange={setShowExport} />
    </header>
  );
}
