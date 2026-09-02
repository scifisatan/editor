"use client";

import { useEditorStore, playbackController } from "@/lib/stores/editorStore";
import type { MobileSheetPanel } from "@/lib/stores/editorStore";
import { findClip, projectDurationUs } from "@/lib/editor/timeline/TimelineEngine";
import { cx } from "@/components/ui";
import {
  IconCaptions,
  IconClose,
  IconCopy,
  IconFilm,
  IconMegaphone,
  IconPalette,
  IconPause,
  IconPlay,
  IconRatioPortrait,
  IconScissors,
  IconSpark,
  IconTrash,
  IconVolume,
} from "@/components/icons";

/**
 * MobileDock — Adaptive Touch Action Dock (CapCut / VN style).
 *
 * Automatically transitions between two modes:
 *
 * 1. PROJECT MODE (No clip selected):
 *    - Play/Pause hero button
 *    - Main creator tools: Media, Captions, Hooks, CTA, Filters, Aspect Ratio
 *
 * 2. CLIP MODE (Clip selected):
 *    - Header badge with clip title + duration + Done button
 *    - Context-specific clip actions: Split, Volume, Filters, Text Edit, Timing, Duplicate, Delete
 */

export default function MobileDock() {
  const isPlaying = useEditorStore((s) => s.isPlaying);
  const project = useEditorStore((s) => s.project);
  const selectedClipId = useEditorStore((s) => s.selectedClipId);
  const setSelectedClip = useEditorStore((s) => s.setSelectedClip);
  const mobileSheetPanel = useEditorStore((s) => s.mobileSheetPanel);
  const openMobileSheet = useEditorStore((s) => s.openMobileSheet);
  const closeMobileSheet = useEditorStore((s) => s.closeMobileSheet);
  const splitSelectedAtPlayhead = useEditorStore((s) => s.splitSelectedAtPlayhead);
  const deleteSelectedClips = useEditorStore((s) => s.deleteSelectedClips);
  const duplicateSelectedClips = useEditorStore((s) => s.duplicateSelectedClips);

  const durationUs = projectDurationUs(project);
  const isEmpty = durationUs <= 0;

  const foundClip = selectedClipId ? findClip(project, selectedClipId) : null;
  const isClipSelected = foundClip !== null;

  const togglePanel = (panel: NonNullable<MobileSheetPanel>) => {
    if (mobileSheetPanel === panel) closeMobileSheet();
    else openMobileSheet(panel);
  };

  return (
    <nav
      aria-label="Mobile editor actions"
      className="pb-safe flex shrink-0 flex-col border-t border-line-subtle bg-surface-1 edge-light"
    >
      {isClipSelected ? (
        /* ==================== CLIP CONTEXTUAL MODE ==================== */
        <div className="no-scrollbar flex items-center justify-between gap-1 overflow-x-auto px-2 py-1.5">
          {/* Playback. The preview's transport pill is hidden below the `sm`
              breakpoint, so clip mode carries its own play control — without
              this, selecting a clip removes every discoverable play/pause. */}
          <button
            type="button"
            onClick={() => playbackController.toggle()}
            disabled={isEmpty}
            aria-label={isPlaying ? "Pause" : "Play"}
            className={cx(
              "mr-1 flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center rounded-xl",
              "bg-primary text-primary-foreground transition-colors duration-(--dur-1)",
              "hover:bg-primary-hover active:bg-primary-press",
              "disabled:pointer-events-none disabled:opacity-40",
              !isPlaying && "pl-0.5",
            )}
          >
            {isPlaying ? <IconPause size={18} /> : <IconPlay size={18} />}
          </button>

          {/* Split at playhead */}
          <DockButton
            label="Split"
            icon={<IconScissors size={18} />}
            onClick={splitSelectedAtPlayhead}
          />

            {/* Volume / Gain (for audio and video clips) */}
            {(foundClip.track.type === "audio" || foundClip.track.type === "video") && (
              <DockButton
                label="Volume"
                icon={<IconVolume size={18} />}
                active={mobileSheetPanel === "volume"}
                onClick={() => togglePanel("volume")}
              />
            )}

            {/* Filter Presets (for video clips) */}
            {foundClip.track.type === "video" && (
              <DockButton
                label="Filter"
                icon={<IconPalette size={18} />}
                active={mobileSheetPanel === "filters"}
                onClick={() => togglePanel("filters")}
              />
            )}

            {/* Edit Text / Subtitles / Overlay */}
            {(foundClip.track.type === "caption" ||
              foundClip.track.type === "hook" ||
              foundClip.track.type === "cta") && (
              <DockButton
                label="Edit Text"
                icon={<IconCaptions size={18} />}
                active={mobileSheetPanel === "inspector"}
                onClick={() => togglePanel("inspector")}
              />
            )}

            {/* Timing / Numeric Trim */}
            <DockButton
              label="Timing"
              icon={<IconFilm size={18} />}
              active={mobileSheetPanel === "timing"}
              onClick={() => togglePanel("timing")}
            />

            {/* Duplicate */}
            <DockButton
              label="Duplicate"
              icon={<IconCopy size={18} />}
              onClick={duplicateSelectedClips}
            />

            {/* Delete */}
            <DockButton
              label="Delete"
              icon={<IconTrash size={18} />}
              variant="danger"
              onClick={deleteSelectedClips}
            />

            {/* Deselect */}
            <DockButton
              label="Deselect"
              icon={<IconClose size={18} />}
              onClick={() => setSelectedClip(null)}
            />
          </div>
      ) : (
        /* ==================== PROJECT CREATOR MODE ==================== */
        <div className="flex items-center justify-around px-2 pt-1.5">
          {/* Media library */}
          <DockButton
            label="Media"
            icon={<IconFilm size={18} />}
            active={mobileSheetPanel === "media"}
            onClick={() => togglePanel("media")}
          />

          {/* AI Captions */}
          <DockButton
            label="Captions"
            icon={<IconCaptions size={18} />}
            active={mobileSheetPanel === "captions"}
            onClick={() => togglePanel("captions")}
          />

          {/* Centred Hero Play/Pause Button */}
          <button
            onClick={() => playbackController.toggle()}
            disabled={isEmpty}
            aria-label={isPlaying ? "Pause" : "Play"}
            className={cx(
              "mx-1 flex h-12 w-12 cursor-pointer items-center justify-center rounded-2xl",
              "bg-primary text-primary-foreground shadow-e1",
              "transition-colors duration-(--dur-1)",
              "hover:bg-primary-hover active:bg-primary-press",
              "disabled:pointer-events-none disabled:opacity-40",
              !isPlaying && "pl-0.5",
            )}
          >
            {isPlaying ? <IconPause size={20} /> : <IconPlay size={20} />}
          </button>

          {/* AI Hooks */}
          <DockButton
            label="Hooks"
            icon={<IconSpark size={18} />}
            active={mobileSheetPanel === "hooks"}
            onClick={() => togglePanel("hooks")}
          />

          {/* AI CTA */}
          <DockButton
            label="CTA"
            icon={<IconMegaphone size={18} />}
            active={mobileSheetPanel === "cta"}
            onClick={() => togglePanel("cta")}
          />

          {/* Aspect Ratio */}
          <DockButton
            label="Aspect"
            icon={<IconRatioPortrait size={18} />}
            active={mobileSheetPanel === "aspect"}
            onClick={() => togglePanel("aspect")}
          />
        </div>
      )}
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
