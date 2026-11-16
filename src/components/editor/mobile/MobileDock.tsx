"use client";

import { useEditorStore } from "@/lib/stores/editorStore";
import type { MobileSheetRequest } from "@/lib/stores/editorStore";
import { findClip } from "@/lib/editor/timeline/TimelineEngine";
import { cx } from "@/components/ui";
import {
  IconCaptions,
  IconClose,
  IconCopy,
  IconFilm,
  IconPalette,
  IconScissors,
  IconTrash,
  IconVolume,
} from "@/components/icons";

/**
 * MobileDock — the clip action strip. Renders only while a clip is selected.
 *
 * It used to have a second "project mode" with its own Media / Captions /
 * Text / CTA / Aspect buttons. Once the shared tool row (ToolNavigation)
 * reached mobile, that mode duplicated every tool in a second bar with
 * different labels and different highlight rules, and cost ~60px of preview.
 * Tools now live only in the tool row, Play lives in the scrubber toolbar, and
 * aspect ratio lives in the header. Do not reintroduce tool buttons here.
 */
export default function MobileDock() {
  const project = useEditorStore((s) => s.project);
  const selectedClipId = useEditorStore((s) => s.selectedClipId);
  const setSelectedClip = useEditorStore((s) => s.setSelectedClip);
  const mobileSheetPanel = useEditorStore((s) => s.mobileSheetPanel);
  const openMobileSheet = useEditorStore((s) => s.openMobileSheet);
  const closeMobileSheet = useEditorStore((s) => s.closeMobileSheet);
  const splitSelectedAtPlayhead = useEditorStore((s) => s.splitSelectedAtPlayhead);
  const deleteSelectedClips = useEditorStore((s) => s.deleteSelectedClips);
  const duplicateSelectedClips = useEditorStore((s) => s.duplicateSelectedClips);

  const foundClip = selectedClipId ? findClip(project, selectedClipId) : null;
  if (!foundClip) return null;

  const togglePanel = (panel: MobileSheetRequest) => {
    const open = panel === "inspector" ? mobileSheetPanel === "workspace" : mobileSheetPanel === panel;
    if (open) closeMobileSheet();
    else openMobileSheet(panel);
  };

  const type = foundClip.track.type;

  return (
    <nav
      aria-label="Clip actions"
      className="no-scrollbar flex shrink-0 items-center justify-between gap-1 overflow-x-auto border-t border-line-subtle bg-surface-1 px-2 py-1.5 edge-light"
    >
      <DockButton label="Split" icon={<IconScissors size={18} />} onClick={splitSelectedAtPlayhead} />

      {(type === "audio" || type === "video") && (
        <DockButton
          label="Volume"
          icon={<IconVolume size={18} />}
          active={mobileSheetPanel === "volume"}
          onClick={() => togglePanel("volume")}
        />
      )}

      {type === "video" && (
        <DockButton
          label="Filter"
          icon={<IconPalette size={18} />}
          active={mobileSheetPanel === "filters"}
          onClick={() => togglePanel("filters")}
        />
      )}

      {(type === "caption" || type === "hook" || type === "cta" || type === "text") && (
        <DockButton
          label="Edit Text"
          icon={<IconCaptions size={18} />}
          active={mobileSheetPanel === "workspace"}
          onClick={() => togglePanel("inspector")}
        />
      )}

      <DockButton
        label="Timing"
        icon={<IconFilm size={18} />}
        active={mobileSheetPanel === "timing"}
        onClick={() => togglePanel("timing")}
      />

      <DockButton label="Duplicate" icon={<IconCopy size={18} />} onClick={duplicateSelectedClips} />

      <DockButton
        label="Delete"
        icon={<IconTrash size={18} />}
        variant="danger"
        onClick={deleteSelectedClips}
      />

      <DockButton label="Deselect" icon={<IconClose size={18} />} onClick={() => setSelectedClip(null)} />
    </nav>
  );
}

/** Individual dock button — 44×44 minimum touch target. */
function DockButton({
  label,
  icon,
  active,
  disabled,
  variant,
  onClick,
}: {
  label: string;
  icon: React.ReactNode;
  active?: boolean;
  disabled?: boolean;
  variant?: "danger";
  onClick: () => void;
}) {
  return (
    <button
      aria-label={label}
      aria-pressed={active}
      disabled={disabled}
      onClick={onClick}
      className={cx(
        "flex h-11 w-11 shrink-0 cursor-pointer flex-col items-center justify-center rounded-xl",
        "transition-colors duration-(--dur-1)",
        "disabled:pointer-events-none disabled:opacity-30",
        variant === "danger"
          ? "text-danger hover:bg-danger-soft active:bg-danger-soft/80"
          : active
            ? "bg-primary-soft text-primary font-semibold"
            : "text-ink-muted hover:text-ink active:bg-surface-3",
      )}
    >
      {icon}
      <span className="mt-0.5 text-[9px] font-medium leading-none">{label}</span>
    </button>
  );
}
