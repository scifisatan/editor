"use client";

import { useState } from "react";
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
    <header className="relative z-20 flex h-[52px] shrink-0 items-center gap-3 border-b border-line-subtle bg-surface-1 px-3 edge-light">
      {/* Panel toggles live at the header's edges — the same muscle memory as
          VS Code's activity-bar toggles, mirrored for each side. */}
      <span className="hidden sm:flex">
        <IconButton
          label="Toggle media panel  ⌘J"
          icon={<IconPanelLeft size={16} />}
          onClick={toggleMediaPanel}
          aria-pressed={mediaPanelOpen}
          size="sm"
        />
      </span>

      <Logo />

      <span aria-hidden className="mx-1 h-5 w-px bg-line-subtle" />

      {/* The old field was a bare transparent input — nothing said it was
          editable until you happened to hover it. A hairline that resolves on
          hover keeps the chrome quiet but makes the affordance discoverable. */}
      <input
        className={cx(
          "w-24 sm:w-56 rounded-md border border-transparent bg-transparent px-2.5 py-1.5",
          "text-[13px] font-medium tracking-[-0.01em] text-ink outline-none",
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
              <span className="hidden sm:inline font-mono text-[10px] tabular-nums">{a.value}</span>
            </>
          ),
        }))}
      />

      <div className="flex-1" />

      {/* Project duration — the one number worth carrying at the top level,
          and the thing the Export button is about to act on. */}
      {!isEmpty && (
        <span className="hidden sm:inline font-mono text-2xs tabular-nums text-ink-faint">
          {(durationUs / 1e6).toFixed(1)}s
        </span>
      )}

      <div className="flex items-center gap-0.5">
        <IconButton
          label="Undo  ⌘Z"
          icon={<IconUndo size={16} />}
          onClick={undo}
          disabled={!canUndo}
          size="sm"
        />
        <IconButton
          label="Redo  ⇧⌘Z"
          icon={<IconRedo size={16} />}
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

      <span aria-hidden className="mx-1 h-5 w-px bg-line-subtle" />

      <Tooltip
        label={isEmpty ? "Add a clip to the timeline first" : "Render and download"}
        side="bottom"
      >
        <Button
          variant="primary"
          size="sm"
          className="px-3"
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
