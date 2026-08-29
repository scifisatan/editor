"use client";

import { useEditorStore } from "@/lib/stores/editorStore";
import type { InspectorTool } from "@/lib/stores/editorStore";
import { findClip } from "@/lib/editor/timeline/TimelineEngine";
import CaptionPanel from "./panels/CaptionPanel";
import HookPanel from "./panels/HookPanel";
import CTAPanel from "./panels/CTAPanel";
import CaptionInspector from "./panels/CaptionInspector";
import AudioClipInspector from "./panels/AudioClipInspector";
import FilterSection from "./panels/FilterSection";
import { OverlayCard } from "./panels/OverlayEditor";
import { Button, Field, NumberInput, Segmented, cx } from "@/components/ui";
import { IconFilm, IconMegaphone, IconSpark, IconTrash } from "@/components/icons";

const TOOLS: Array<{ value: InspectorTool; label: string }> = [
  { value: "captions", label: "Captions" },
  { value: "hooks", label: "Hooks" },
  { value: "cta", label: "CTA" },
];

/**
 * Right-hand inspector — the single control surface for whatever is selected.
 *
 * Selection drives everything: pick a clip on the timeline (or in the preview)
 * and its controls appear here — overlay text, caption editing, audio gain,
 * or clip timing. With nothing selected it falls back to the generator tools
 * (captions, hooks, CTAs), which act on the project rather than a clip.
 *
 * This replaces the old left rail tabs: editing always happens next to the
 * preview, so the loop of select → tweak never crosses the whole screen.
 */
export default function Inspector() {
  const open = useEditorStore((s) => s.inspectorOpen);
  const tool = useEditorStore((s) => s.inspectorTool);
  const setTool = useEditorStore((s) => s.setInspectorTool);
  const project = useEditorStore((s) => s.project);
  const selectedClipId = useEditorStore((s) => s.selectedClipId);

  const found = selectedClipId ? findClip(project, selectedClipId) : null;

  let content: React.ReactNode;
  if (found) {
    const { clip, track } = found;
    switch (track.type) {
      case "audio":
        content = <AudioClipInspector clipId={clip.id} />;
        break;
      case "caption":
        content = <CaptionInspector clipId={clip.id} />;
        break;
      case "hook":
        content = (
          <OverlayCard
            clip={clip}
            title="Hook on timeline"
            icon={<IconSpark size={13} />}
            tone="var(--track-hook)"
            colorMode="text"
          />
        );
        break;
      case "cta":
        content = (
          <OverlayCard
            clip={clip}
            title="CTA on timeline"
            icon={<IconMegaphone size={13} />}
            tone="var(--track-cta)"
            colorMode="background"
          />
        );
        break;
      default:
        content = <MediaClipInspector clipId={clip.id} />;
    }
  } else {
    content = (
      <div className="space-y-4">
        <Segmented
          size="sm"
          className="w-full"
          ariaLabel="Text and audio tools"
          value={tool}
          onChange={setTool}
          options={TOOLS}
        />
        {tool === "captions" && <CaptionPanel />}
        {tool === "hooks" && <HookPanel />}
        {tool === "cta" && <CTAPanel />}
      </div>
    );
  }

  return (
    <aside
      aria-label="Inspector"
      aria-hidden={!open}
      inert={!open}
      className={cx(
        "relative h-full min-h-0 shrink-0 overflow-hidden border-l border-line-subtle bg-surface-1",
        "transition-[width,border-color] duration-(--dur-2) ease-out",
        open ? "w-[320px]" : "w-0 border-l-0",
      )}
    >
      <div className="h-full w-[320px] overflow-y-auto overflow-x-hidden px-4 py-4">
        {content}
      </div>
    </aside>
  );
}

/**
 * Inspector for a selected video/image clip.
 *
 * Video clips are transformed on the canvas via the gizmo; what still needs a
 * panel is timing (start/duration, shared with every other inspector through
 * `trimClip`) and deletion. The asset name is the title so a bare "Video 2"
 * lane label never forces a trip back to the timeline to identify a clip.
 */
function MediaClipInspector({ clipId }: { clipId: string }) {
  const project = useEditorStore((s) => s.project);
  const trimClip = useEditorStore((s) => s.trimClip);
  const deleteClipById = useEditorStore((s) => s.deleteClipById);

  const found = findClip(project, clipId);
  if (!found || found.track.type !== "video") return null;
  const { clip } = found;
  const asset = project.mediaAssets.find((a) => a.id === clip.assetId);

  return (
    <section className="space-y-3.5 rounded-lg border border-line bg-surface-2 p-3.5">
      <header className="flex items-center gap-2">
        <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-[7px] bg-surface-3 text-track-video">
          <IconFilm size={13} />
        </span>
        <h3
          className="truncate text-2xs font-semibold uppercase tracking-[0.09em] text-ink-muted"
          title={asset?.name}
        >
          {asset?.name ?? "Clip"}
        </h3>
      </header>

      <div className="grid grid-cols-2 gap-2">
        <Field label="Start" hint="s">
          <NumberInput
            min={0}
            step={0.1}
            value={+(clip.startUs / 1e6).toFixed(2)}
            onChange={(e) =>
              trimClip(clip.id, {
                newStartUs: Math.max(0, Number(e.target.value) * 1e6),
                newDurationUs: clip.durationUs,
              })
            }
          />
        </Field>
        <Field label="Duration" hint="s">
          <NumberInput
            min={0.1}
            step={0.1}
            value={+(clip.durationUs / 1e6).toFixed(2)}
            onChange={(e) =>
              trimClip(clip.id, {
                newDurationUs: Math.max(100_000, Number(e.target.value) * 1e6),
              })
            }
          />
        </Field>
      </div>

      {/* Asset-specific look settings live with the rest of the clip's
          controls (top-right inspector), not on the timeline. */}
      <FilterSection clipId={clip.id} />

      <Button
        variant="danger"
        size="sm"
        block
        icon={<IconTrash size={13} />}
        onClick={() => deleteClipById(clip.id)}
      >
        Delete clip
      </Button>
    </section>
  );
}