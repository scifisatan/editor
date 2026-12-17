"use client";

import { useEditorStore, type MobileSheetRequest } from "@/lib/stores/editorStore";
import { findClip } from "@/lib/editor/timeline/TimelineEngine";
import { cx } from "@/components/ui";
import { IconCaptions, IconClose, IconCopy, IconFilm, IconPalette, IconScissors, IconTrash, IconVolume } from "@/components/icons";

export default function MobileDock() {
  const project = useEditorStore((s) => s.project);
  const selectedClipId = useEditorStore((s) => s.selectedClipId);
  const sheet = useEditorStore((s) => s.mobileSheetPanel);
  const { setSelectedClip, openMobileSheet, closeMobileSheet, splitSelectedAtPlayhead, deleteSelectedClips, duplicateSelectedClips } = useEditorStore.getState();

  const found = selectedClipId ? findClip(project, selectedClipId) : null;
  if (!found) return null;
  const type = found.track.type;
  const toggle = (p: MobileSheetRequest) => ((p === "inspector" ? sheet === "workspace" : sheet === p) ? closeMobileSheet() : openMobileSheet(p));

  const items: Array<{ label: string; icon: React.ReactNode; active?: boolean; danger?: boolean; onClick: () => void }> = [
    { label: "Split", icon: <IconScissors size={18} />, onClick: splitSelectedAtPlayhead },
    ...((type === "audio" || type === "video") ? [{ label: "Volume", icon: <IconVolume size={18} />, active: sheet === "volume", onClick: () => toggle("volume") }] : []),
    ...(type === "video" ? [{ label: "Filter", icon: <IconPalette size={18} />, active: sheet === "filters", onClick: () => toggle("filters") }] : []),
    ...(["caption", "hook", "cta", "text"].includes(type) ? [{ label: "Edit Text", icon: <IconCaptions size={18} />, active: sheet === "workspace", onClick: () => toggle("inspector") }] : []),
    { label: "Timing", icon: <IconFilm size={18} />, active: sheet === "timing", onClick: () => toggle("timing") },
    { label: "Duplicate", icon: <IconCopy size={18} />, onClick: duplicateSelectedClips },
    { label: "Delete", icon: <IconTrash size={18} />, danger: true, onClick: deleteSelectedClips },
    { label: "Deselect", icon: <IconClose size={18} />, onClick: () => setSelectedClip(null) },
  ];

  return (
    <nav aria-label="Clip actions" className="no-scrollbar flex shrink-0 items-center justify-between gap-1 overflow-x-auto border-t border-line-subtle bg-surface-1 px-2 py-1.5 edge-light">
      {items.map((item) => (
        <button
          key={item.label}
          aria-label={item.label}
          aria-pressed={item.active}
          onClick={item.onClick}
          className={cx(
            "flex h-11 w-11 shrink-0 cursor-pointer flex-col items-center justify-center rounded-xl transition-colors duration-(--dur-1)",
            item.danger ? "text-danger hover:bg-danger-soft" : item.active ? "bg-primary-soft text-primary font-semibold" : "text-ink-muted hover:text-ink active:bg-surface-3",
          )}
        >
          {item.icon}
          <span className="mt-0.5 text-[9px] font-medium leading-none">{item.label}</span>
        </button>
      ))}
    </nav>
  );
}
