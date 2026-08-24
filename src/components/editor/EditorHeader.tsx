"use client";

import { useState } from "react";
import { useEditorStore } from "@/lib/stores/editorStore";
import ExportDialog from "./export/ExportDialog";
import type { AspectRatioId } from "@/lib/editor/model/types";
import { Logo } from "@/components/brand/Logo";
import { Button, IconButton, Segmented, Tooltip } from "@/components/ui";
import {
  IconExport,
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
  const [showExport, setShowExport] = useState(false);

  return (
    <header className="relative z-20 flex h-[52px] shrink-0 items-center gap-3 border-b border-line-subtle bg-surface-1 px-3 edge-light">
      <Logo />

      <div className="mx-1 h-5 w-px bg-line-subtle" />

      <input
        className="w-56 rounded-sm bg-transparent px-2.5 py-1.5 text-[13px] font-medium tracking-[-0.01em] text-ink outline-hidden transition-colors hover:bg-surface-2 focus:bg-surface-2 focus:ring-1 focus:ring-accent-line"
        value={project.name}
        onChange={(e) => renameProject(e.target.value)}
        aria-label="Project name"
        spellCheck={false}
      />

      <Segmented
        size="sm"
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

      <div className="flex-1" />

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
      </div>

      <div className="mx-1 h-5 w-px bg-line-subtle" />

      <Tooltip label="Render and download" side="bottom">
        <Button
          variant="primary"
          size="sm"
          className="px-3"
          icon={<IconExport size={14} />}
          onClick={() => setShowExport(true)}
        >
          Export
        </Button>
      </Tooltip>

      {showExport && <ExportDialog onClose={() => setShowExport(false)} />}
    </header>
  );
}
