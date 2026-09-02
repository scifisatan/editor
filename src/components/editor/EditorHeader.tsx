"use client";

import { useEffect, useState } from "react";
import { useEditorStore } from "@/lib/stores/editorStore";
import ExportDialog from "./export/ExportDialog";
import type { AspectRatioId } from "@/lib/editor/model/types";
import { projectDurationUs } from "@/lib/editor/timeline/TimelineEngine";
import { Logo } from "@/components/brand/Logo";
import { Button, IconButton, Segmented, Tooltip, cx } from "@/components/ui";
import {
  IconExport,
  IconPanelLeft,
  IconPanelRight,
  IconRatioLandscape,
  IconRatioPortrait,
  IconRatioSquare,
  IconRedo,
  IconUndo,
} from "@/components/icons";

const ASPECTS: Array<{ value: AspectRatioId; icon: React.ReactNode; title: string }> = [
  { value: "9:16", icon: <IconRatioPortrait size={14} />, title: "Vertical 9:16" },
  { value: "1:1", icon: <IconRatioSquare size={14} />, title: "Square 1:1" },
  { value: "16:9", icon: <IconRatioLandscape size={14} />, title: "Landscape 16:9" },
];

/** Relative time, coarse on purpose — "2 minutes ago" is the useful precision. */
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
  // The label is relative, so it goes stale sitting still. Ticking only while
  // something has been saved keeps an idle editor from re-rendering forever.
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
        <span className="mr-1 shrink-0 cursor-default text-2xs font-medium text-danger">
          Not saved
        </span>
      </Tooltip>
    );
  }

  return (
    <span className="mr-1 hidden shrink-0 text-2xs text-ink-faint sm:inline">
      {saveState === "saving"
        ? "Saving…"
        : `Saved ${lastSavedAt ? agoLabel(lastSavedAt) : ""}`}
    </span>
  );
}

export default function EditorHeader() {
  const project = useEditorStore((s) => s.project);
  const renameProject = useEditorStore((s) => s.renameProject);
  const setAspectRatio = useEditorStore((s) => s.setAspectRatio);
  const undo = useEditorStore((s) => s.undo);
  const redo = useEditorStore((s) => s.redo);
  const canUndo = useEditorStore((s) => s.past.length > 0);
  const canRedo = useEditorStore((s) => s.future.length > 0);
  const mediaPanelOpen = useEditorStore((s) => s.mediaPanelOpen);
  const inspectorOpen = useEditorStore((s) => s.inspectorOpen);
  const toggleMediaPanel = useEditorStore((s) => s.toggleMediaPanel);
  const toggleInspector = useEditorStore((s) => s.toggleInspector);
  const [showExport, setShowExport] = useState(false);

  const durationUs = projectDurationUs(project);
  const isEmpty = durationUs <= 0;

  return (
    <header className="relative z-20 flex h-[50px] sm:h-[52px] shrink-0 items-center gap-1.5 sm:gap-3 border-b border-line-subtle bg-surface-1 px-2 sm:px-3 edge-light">
      {/* Panel toggle for desktop only */}
      <span className="hidden sm:flex">
        <IconButton
          label="Toggle media panel  ⌘J"
          icon={<IconPanelLeft size={16} />}
          onClick={toggleMediaPanel}
          aria-pressed={mediaPanelOpen}
          size="sm"
        />
      </span>

      {/* Logo: Mark-only on mobile, full wordmark on desktop */}
      <span className="flex items-center gap-2 shrink-0">
        <Logo size={26} />
      </span>

      <span aria-hidden className="hidden sm:block mx-0.5 h-4 w-px bg-line-subtle" />

      {/* Project title input — flexible width on mobile */}
      <input
        className={cx(
          "min-w-0 flex-1 sm:flex-initial sm:w-48 max-w-[130px] sm:max-w-none truncate rounded-md border border-transparent bg-transparent px-2 py-1",
          "text-xs sm:text-[13px] font-medium tracking-[-0.01em] text-ink outline-none",
          "transition-colors duration-(--dur-1)",
          "hover:border-line hover:bg-surface-2",
          "focus:border-ring focus:bg-surface-2",
        )}
        value={project.name}
        onChange={(e) => renameProject(e.target.value)}
        aria-label="Project name"
        placeholder="Untitled project"
        spellCheck={false}
      />

      {/* Mobile aspect ratio button — cycles 9:16 -> 1:1 -> 16:9 on tap */}
      <button
        onClick={() => {
          const next =
            project.aspectRatio === "9:16"
              ? "1:1"
              : project.aspectRatio === "1:1"
                ? "16:9"
                : "9:16";
          setAspectRatio(next);
        }}
        aria-label={`Aspect ratio: ${project.aspectRatio}. Tap to switch.`}
        className="flex sm:hidden h-7 shrink-0 items-center gap-1 rounded-md border border-line bg-surface-2 px-1.5 text-2xs font-medium text-ink transition-colors hover:bg-surface-3 active:bg-surface-4"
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

      {/* Desktop segmented control */}
      <div className="hidden sm:block">
        <Segmented
          size="sm"
          ariaLabel="Canvas aspect ratio"
          value={project.aspectRatio}
          onChange={setAspectRatio}
          options={ASPECTS.map((a) => ({
            value: a.value,
            title: a.title,
            label: (
              <>
                {a.icon}
                <span className="font-mono text-[10px] tabular-nums">{a.value}</span>
              </>
            ),
          }))}
        />
      </div>

      <div className="flex-1" />

      {/* Save state. One of the few places a text label earns its pixels: an
          icon cannot say "3 minutes ago", and for an editor with no account
          and no cloud, "is my work safe?" is the only trust question there is. */}
      <SaveIndicator />

      {/* Project duration readout */}
      {!isEmpty && (
        <span className="hidden sm:inline font-mono text-2xs tabular-nums text-ink-faint mr-1">
          {(durationUs / 1e6).toFixed(1)}s
        </span>
      )}

      {/* Undo / Redo buttons */}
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
        <span className="hidden sm:flex">
          <IconButton
            label="Toggle inspector  ⌘B"
            icon={<IconPanelRight size={16} />}
            onClick={toggleInspector}
            aria-pressed={inspectorOpen}
            size="sm"
          />
        </span>
      </div>

      <span aria-hidden className="hidden sm:block mx-0.5 h-4 w-px bg-line-subtle" />

      {/* Export button — compact on mobile, full button on desktop */}
      <Tooltip
        label={isEmpty ? "Add a clip to the timeline first" : "Render and download"}
        side="bottom"
      >
        <Button
          variant="primary"
          size="sm"
          className="shrink-0 px-2 sm:px-3 h-7 sm:h-8"
          icon={<IconExport size={14} />}
          disabled={isEmpty}
          onClick={() => setShowExport(true)}
        >
          <span className="hidden sm:inline">Export</span>
        </Button>
      </Tooltip>

      <ExportDialog open={showExport} onOpenChange={setShowExport} />
    </header>
  );
}
