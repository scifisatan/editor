"use client";

import { useEffect, useRef } from "react";
import { useEditorStore, playbackController } from "@/lib/stores/editorStore";
import CaptionStylePicker from "./CaptionStylePicker";
import CaptionInspector, { CaptionGlobalStyleControls } from "./CaptionInspector";
import { Button, Notice, SectionLabel, cx } from "@/components/ui";
import { IconAlert, IconCaptions, IconSpark } from "@/components/icons";

/**
 * Captions, as a section of the Text tool. Not a tool of its own: captions
 * are text on the video, so they live where the rest of the text does.
 * The data stays separate — caption clips carry clip-relative word timings
 * (INV-CAPTION-001) and share one style, unlike per-clip text overlays.
 */
export default function CaptionSection() {
  const generating = useEditorStore((s) => s.generatingCaptions);
  const generateCaptions = useEditorStore((s) => s.generateCaptions);
  const project = useEditorStore((s) => s.project);
  const selectedClipId = useEditorStore((s) => s.selectedClipId);
  const setSelectedClip = useEditorStore((s) => s.setSelectedClip);
  // Select the active caption's id, not the playhead: the panel then
  // re-renders when the caption under the playhead changes, not every frame.
  const activeCaptionId = useEditorStore((s) => {
    const t = s.playheadUs;
    return (
      s.project.tracks
        .find((tr) => tr.type === "caption")
        ?.clips.find((c) => t >= c.startUs && t < c.startUs + c.durationUs)?.id ?? null
    );
  });

  const captions = project.tracks.find((t) => t.type === "caption")?.clips ?? [];
  const activeCaption = captions.find((c) => c.id === activeCaptionId);
  const selected = captions.find((c) => c.id === selectedClipId);

  // Selecting a caption on the timeline opens the Text tool, where this
  // section sits below the text entry. Bring the segment editor into view
  // rather than leaving it below the fold.
  const editorRef = useRef<HTMLDivElement>(null);
  const selectedId = selected?.caption ? selected.id : null;
  useEffect(() => {
    if (selectedId) editorRef.current?.scrollIntoView({ block: "nearest" });
  }, [selectedId]);

  return (
    <section aria-label="Captions" className="space-y-4 border-t border-line pt-5">
      <div>
        <SectionLabel
          trailing={
            captions.length > 0 ? (
              <span className="font-mono text-2xs text-ink-faint tabular-nums">
                {captions.length} segments
              </span>
            ) : undefined
          }
        >
          <span className="inline-flex items-center gap-1.5">
            <IconCaptions size={13} /> Captions
          </span>
        </SectionLabel>
        <p className="text-xs leading-relaxed text-ink-muted">
          Timed to speech with word highlights. One style applies to every caption.
        </p>
      </div>

      <Button
        block
        loading={generating}
        icon={<IconSpark size={16} />}
        onClick={() => void generateCaptions("auto")}
      >
        {generating
          ? "Preparing demo captions…"
          : captions.length > 0
            ? "Regenerate demo captions"
            : "Generate demo captions"}
      </Button>

      <Notice tone="warn" icon={<IconAlert size={13} />}>
        Demo transcription uses sample text and simulated timings. It does not transcribe your
        audio.
      </Notice>

      {captions.length > 0 && (
        <details className="rounded-lg border border-line p-3">
          <summary className="cursor-pointer py-1 text-sm font-medium">Transcript</summary>
          <div className="mt-2 max-h-72 space-y-1 overflow-y-auto pr-1">
            {captions
              .slice()
              .sort((a, b) => a.startUs - b.startUs)
              .map((clip) => {
                const isCurrent =
                  selectedClipId === clip.id || (activeCaption?.id === clip.id && !selectedClipId);
                return (
                  <button
                    key={clip.id}
                    aria-pressed={selectedClipId === clip.id}
                    onClick={() => {
                      setSelectedClip(clip.id);
                      playbackController.seekTo(clip.startUs);
                    }}
                    className={cx(
                      "group relative block w-full rounded-md border px-3 py-2 text-left transition-colors duration-150",
                      isCurrent
                        ? "border-primary-line bg-primary-soft"
                        : "border-transparent bg-surface-2 hover:border-line-strong",
                    )}
                  >
                    <span
                      aria-hidden
                      className={cx(
                        "absolute left-0 top-2 bottom-2 w-[2px] rounded-r-full bg-primary transition-opacity",
                        isCurrent ? "opacity-100" : "opacity-0",
                      )}
                    />
                    <span className="block text-sm leading-snug text-ink line-clamp-2">
                      {clip.caption?.text}
                    </span>
                    <span className="mt-1 block font-mono text-xs tabular-nums text-ink-faint">
                      {(clip.startUs / 1e6).toFixed(1)}s →{" "}
                      {((clip.startUs + clip.durationUs) / 1e6).toFixed(1)}s
                    </span>
                  </button>
                );
              })}
          </div>
        </details>
      )}

      {selected?.caption && (
        <div ref={editorRef} className="scroll-mt-4">
          <CaptionInspector clipId={selected.id} />
        </div>
      )}

      {captions.length > 0 && (
        <div className="space-y-4" aria-label="All captions">
          <div>
            <SectionLabel>All captions</SectionLabel>
            <p className="text-xs leading-relaxed text-ink-muted">
              These style settings apply to every caption in your video.
            </p>
          </div>
          <CaptionStylePicker />
          <CaptionGlobalStyleControls />
        </div>
      )}
    </section>
  );
}
