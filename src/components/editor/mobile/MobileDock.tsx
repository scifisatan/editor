"use client";

import { useEditorStore, playbackController } from "@/lib/stores/editorStore";
import { projectDurationUs } from "@/lib/editor/timeline/TimelineEngine";
import { cx, IconButton } from "@/components/ui";
import {
  IconFilm,
  IconPause,
  IconPlay,
  IconScissors,
  IconSpark,
  IconTrash,
} from "@/components/icons";

/**
 * Mobile bottom action dock — the persistent touch toolbar that replaces
 * keyboard shortcuts, context menus and side-panel toggles on phones.
 *
 * Five buttons in a fixed row: Media · Split · Play/Pause · Delete · Tools.
 * Play/Pause sits in the middle and is slightly larger as the primary action.
 *
 * Each "panel" button highlights when its sheet is active and toggles on
 * re-tap (open → close). Action buttons (split, delete) fire immediately.
 */

type DockPanel = "media" | "inspector";

export default function MobileDock() {
  const isPlaying = useEditorStore((s) => s.isPlaying);
  const project = useEditorStore((s) => s.project);
  const selectedClipIds = useEditorStore((s) => s.selectedClipIds);
  const mobileSheetPanel = useEditorStore((s) => s.mobileSheetPanel);
  const openMobileSheet = useEditorStore((s) => s.openMobileSheet);
  const closeMobileSheet = useEditorStore((s) => s.closeMobileSheet);
  const splitSelectedAtPlayhead = useEditorStore((s) => s.splitSelectedAtPlayhead);
  const deleteSelectedClips = useEditorStore((s) => s.deleteSelectedClips);

  const durationUs = projectDurationUs(project);
  const isEmpty = durationUs <= 0;
  const hasSelection = selectedClipIds.length > 0;

  const togglePanel = (panel: DockPanel) => {
    if (mobileSheetPanel === panel) closeMobileSheet();
    else openMobileSheet(panel);
  };

  return (
    <nav
      aria-label="Editor actions"
      className="pb-safe flex shrink-0 items-center justify-around border-t border-line-subtle bg-surface-1 px-2 pt-1.5 edge-light"
    >
      {/* Media library */}
      <DockButton
        label="Media"
        icon={<IconFilm size={18} />}
        active={mobileSheetPanel === "media"}
        onClick={() => togglePanel("media")}
      />

      {/* Split at playhead */}
      <DockButton
        label="Split"
        icon={<IconScissors size={18} />}
        disabled={!hasSelection}
        onClick={splitSelectedAtPlayhead}
      />

      {/* Play / Pause — centred hero button */}
      <button
        onClick={() => playbackController.toggle()}
        disabled={isEmpty}
        aria-label={isPlaying ? "Pause" : "Play"}
        className={cx(
          "flex h-12 w-12 cursor-pointer items-center justify-center rounded-2xl",
          "bg-primary text-primary-foreground shadow-e1",
          "transition-colors duration-(--dur-1)",
          "hover:bg-primary-hover active:bg-primary-press",
          "disabled:pointer-events-none disabled:opacity-40",
          !isPlaying && "pl-0.5",
        )}
      >
        {isPlaying ? <IconPause size={20} /> : <IconPlay size={20} />}
      </button>

      {/* Delete selected */}
      <DockButton
        label="Delete"
        icon={<IconTrash size={18} />}
        disabled={!hasSelection}
        onClick={deleteSelectedClips}
      />

      {/* Tools / Inspector */}
      <DockButton
        label="Tools"
        icon={<IconSpark size={18} />}
        active={mobileSheetPanel === "inspector" || mobileSheetPanel === "captions" || mobileSheetPanel === "hooks" || mobileSheetPanel === "cta"}
        onClick={() => togglePanel("inspector")}
      />
    </nav>
  );
}

/** Individual dock button — 44×44 minimum touch target. */
function DockButton({
  label,
  icon,
  active,
  disabled,
  onClick,
}: {
  label: string;
  icon: React.ReactNode;
  active?: boolean;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      aria-label={label}
      aria-pressed={active}
      disabled={disabled}
      onClick={onClick}
      className={cx(
        "flex h-11 w-11 cursor-pointer flex-col items-center justify-center rounded-xl",
        "transition-colors duration-(--dur-1)",
        "disabled:pointer-events-none disabled:opacity-30",
        active
          ? "bg-primary-soft text-primary"
          : "text-ink-muted hover:text-ink active:bg-surface-3",
      )}
    >
      {icon}
      <span className="mt-0.5 text-[9px] font-medium leading-none">{label}</span>
    </button>
  );
}
