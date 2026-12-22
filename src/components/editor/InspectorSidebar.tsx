"use client";

import { useEditorStore } from "@/lib/stores/editorStore";
import { findClip } from "@/lib/editor/timeline/TimelineEngine";
import InspectorContent, { ProjectCanvasInspector } from "./InspectorContent";
import { cx } from "@/components/ui";
import { IconSliders } from "@/components/icons";

const KIND_LABELS: Record<string, string> = {
  video: "Clip properties",
  audio: "Audio clip",
  caption: "Caption",
  text: "Text overlay",
  hook: "Headline",
  cta: "Call to action",
};

/**
 * Dedicated desktop right-hand contextual inspector.
 *
 * Always reflects the selected clip (or the project canvas when nothing is
 * selected) without disturbing the left-hand creation tool (INV-UI-001).
 */
export default function InspectorSidebar() {
  const open = useEditorStore((s) => s.inspectorOpen);
  const project = useEditorStore((s) => s.project);
  const selectedClipId = useEditorStore((s) => s.selectedClipId);
  const selectedCount = useEditorStore((s) => s.selectedClipIds.length);
  const setSelectedClip = useEditorStore((s) => s.setSelectedClip);

  const found = selectedClipId ? findClip(project, selectedClipId) : null;
  const title = found ? (KIND_LABELS[found.track.type] ?? "Clip") : "Project";

  return (
    <aside
      aria-label="Inspector"
      aria-hidden={!open}
      inert={!open}
      className={cx(
        "hidden lg:flex h-full min-h-0 shrink-0 flex-col overflow-hidden border-l border-line-subtle bg-surface-1 transition-[width] duration-(--dur-2) ease-out",
        open ? "w-[288px]" : "w-0 border-l-0",
      )}
    >
      <div className="flex h-full w-[288px] flex-col">
        <header className="flex h-11 shrink-0 items-center gap-2 border-b border-line-subtle px-3.5">
          <IconSliders size={14} className="shrink-0 text-ink-faint" />
          <h2 className="min-w-0 flex-1 truncate text-xs font-semibold tracking-[-0.01em] text-ink">
            {title}
            {selectedCount > 1 && (
              <span className="ml-1.5 font-mono text-[10px] font-normal text-ink-faint">
                ({selectedCount} selected)
              </span>
            )}
          </h2>
          {found && (
            <button
              type="button"
              onClick={() => setSelectedClip(null)}
              className="cursor-pointer rounded px-1.5 py-0.5 text-[10px] font-medium text-ink-faint transition-colors hover:bg-surface-2 hover:text-ink"
              title="Deselect clip (Esc)"
            >
              Done
            </button>
          )}
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-3.5">
          {found ? (
            <InspectorContent showCaptionGlobals hideOverlayHeader />
          ) : (
            <ProjectCanvasInspector />
          )}
        </div>
      </div>
    </aside>
  );
}
