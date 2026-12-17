"use client";

import { useEditorStore } from "@/lib/stores/editorStore";
import { findClip } from "@/lib/editor/timeline/TimelineEngine";
import type { AspectRatioId } from "@/lib/editor/model/types";
import FilterSection from "../panels/FilterSection";
import { ClipTimingFields, ClipVolumeControl } from "../InspectorContent";
import { Button, cx } from "@/components/ui";
import { IconRatioLandscape, IconRatioPortrait, IconRatioSquare, IconTrash } from "@/components/icons";

const ASPECTS: Array<{ value: AspectRatioId; title: string; subtitle: string; icon: React.ReactNode }> = [
  { value: "9:16", title: "Vertical 9:16", subtitle: "TikTok, Reels, Shorts", icon: <IconRatioPortrait size={24} /> },
  { value: "1:1", title: "Square 1:1", subtitle: "Instagram posts, Carousel", icon: <IconRatioSquare size={24} /> },
  { value: "16:9", title: "Landscape 16:9", subtitle: "YouTube, Desktop, TV", icon: <IconRatioLandscape size={24} /> },
];

export function MobileFilterPanel() {
  const project = useEditorStore((s) => s.project);
  const id = useEditorStore((s) => s.selectedClipId);
  const found = id ? findClip(project, id) : null;
  if (!found || found.track.type !== "video" || !found.clip.assetId) {
    return <div className="py-6 text-center text-xs text-ink-muted">Select a video clip to apply filters.</div>;
  }
  return <div className="py-1"><FilterSection clipId={found.clip.id} /></div>;
}

export function MobileVolumePanel() {
  const project = useEditorStore((s) => s.project);
  const id = useEditorStore((s) => s.selectedClipId);
  const found = id ? findClip(project, id) : null;
  if (!found) return <div className="py-6 text-center text-xs text-ink-muted">Select an audio or video clip to adjust volume.</div>;
  return <div className="rounded-xl border border-line bg-surface-2 p-4"><ClipVolumeControl clipId={found.clip.id} gain={found.clip.gain} showReset /></div>;
}

export function MobileTimingPanel() {
  const project = useEditorStore((s) => s.project);
  const id = useEditorStore((s) => s.selectedClipId);
  const deleteClipById = useEditorStore((s) => s.deleteClipById);
  const found = id ? findClip(project, id) : null;
  if (!found) return <div className="py-6 text-center text-xs text-ink-muted">Select a clip to edit timing.</div>;
  return (
    <div className="space-y-4 py-1">
      <ClipTimingFields clip={found.clip} fps={project.canvas.fps} />
      <Button variant="danger" size="md" block icon={<IconTrash size={14} />} onClick={() => deleteClipById(found.clip.id)}>Delete clip</Button>
    </div>
  );
}

export function MobileAspectPanel() {
  const aspectRatio = useEditorStore((s) => s.project.aspectRatio);
  const setAspectRatio = useEditorStore((s) => s.setAspectRatio);
  const closeMobileSheet = useEditorStore((s) => s.closeMobileSheet);
  return (
    <div className="space-y-2 py-1">
      {ASPECTS.map((a) => {
        const active = aspectRatio === a.value;
        return (
          <button
            key={a.value}
            onClick={() => { setAspectRatio(a.value); closeMobileSheet(); }}
            className={cx("flex w-full cursor-pointer items-center gap-3.5 rounded-xl border p-3 text-left transition-all",
              active ? "border-primary bg-primary/15 ring-1 ring-primary" : "border-line bg-surface-2 hover:bg-surface-3")}
          >
            <div className={cx("flex h-10 w-10 shrink-0 items-center justify-center rounded-lg", active ? "bg-primary text-white" : "bg-surface-3 text-ink-muted")}>{a.icon}</div>
            <div className="flex-1"><p className="text-xs font-semibold text-ink">{a.title}</p><p className="text-2xs text-ink-faint">{a.subtitle}</p></div>
            {active && <span className="rounded-full bg-primary px-2 py-0.5 text-[10px] font-semibold text-white">Active</span>}
          </button>
        );
      })}
    </div>
  );
}
