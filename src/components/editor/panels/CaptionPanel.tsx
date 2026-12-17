"use client";

import { useEffect, useRef } from "react";
import { useEditorStore, playbackController } from "@/lib/stores/editorStore";
import CaptionStylePicker from "./CaptionStylePicker";
import CaptionInspector, { CaptionGlobalStyleControls } from "./CaptionInspector";
import { Button, Disclosure, SectionLabel, cx } from "@/components/ui";
import { IconCaptions, IconInfo, IconSpark } from "@/components/icons";

/**
 * Captions, as a section of the Text tool.
 * Caption clips carry clip-relative word timings (INV-CAPTION-001) and share
 * one global style, unlike per-clip text overlays.
 */
export default function CaptionSection() {
  const generating = useEditorStore((s) => s.generatingCaptions);
  const generateCaptions = useEditorStore((s) => s.generateCaptions);
  const project = useEditorStore((s) => s.project);
  const selectedClipId = useEditorStore((s) => s.selectedClipId);
  const setSelectedClip = useEditorStore((s) => s.setSelectedClip);
  // Select the active caption's id, not raw playheadUs (INV-UI-004).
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

  const editorRef = useRef<HTMLDivElement>(null);
  const selectedId = selected?.caption ? selected.id : null;
  useEffect(() => {
    if (selectedId) editorRef.current?.scrollIntoView({ block: "nearest" });
  }, [selectedId]);

  return (
    <section aria-label="Captions" className="space-y-3.5 border-t border-line-subtle pt-4">
      <div className="space-y-1">
        <SectionLabel
          trailing={
            captions.length > 0 ? (
              <span className="font-mono text-[10px] tabular-nums text-ink-faint">
                {captions.length} segments
              </span>
            ) : (
              <span className="rounded bg-surface-3 px-1.5 py-0.5 text-[9.5px] font-medium uppercase tracking-wider text-ink-faint">
                Demo
              </span>
            )
          }
        >
          <span className="inline-flex items-center gap-1.5">
            <IconCaptions size={13} /> Captions
          </span>
        </SectionLabel>
        <p className="text-[11px] leading-relaxed text-ink-faint">
          Word-synced subtitles styled globally across your edit.
        </p>
      </div>

      <Button
        block
        size="sm"
        loading={generating}
        icon={<IconSpark size={14} />}
        onClick={() => void generateCaptions("auto")}
      >
        {generating
          ? "Generating demo captions…"
          : captions.length > 0
            ? "Regenerate demo captions"
            : "Generate demo captions"}
      </Button>

      <p className="flex items-start gap-1.5 rounded-lg border border-line-subtle bg-surface-2/60 px-2.5 py-2 text-[10.5px] leading-relaxed text-ink-faint">
        <IconInfo size={12} className="mt-0.5 shrink-0 text-warn" />
        <span>Demo mode generates sample text with simulated timings (no audio upload).</span>
      </p>

      {captions.length > 0 && (
        <Disclosure
          title="Transcript"
          defaultOpen
          badge={
            <span className="font-mono text-[10px] tabular-nums text-ink-faint">
              {captions.length}
            </span>
          }
        >
          <div className="max-h-60 space-y-1 overflow-y-auto pr-0.5">
            {captions
              .slice()
              .sort((a, b) => a.startUs - b.startUs)
              .map((clip) => {
                const isCurrent =
                  selectedClipId === clip.id || (activeCaption?.id === clip.id && !selectedClipId);
                return (
                  <button
                    key={clip.id}
                    type="button"
                    aria-pressed={selectedClipId === clip.id}
                    onClick={() => {
                      setSelectedClip(clip.id);
                      playbackController.seekTo(clip.startUs);
                    }}
                    className={cx(
                      "group relative block w-full cursor-pointer rounded-lg border px-2.5 py-2 text-left transition-colors duration-(--dur-1)",
                      isCurrent
                        ? "border-primary-line bg-primary-soft/60"
                        : "border-transparent bg-surface-1/70 hover:border-line hover:bg-surface-3/60",
                    )}
                  >
                    <span
                      aria-hidden
                      className={cx(
                        "absolute left-0 top-2 bottom-2 w-[2px] rounded-r-full bg-primary transition-opacity",
                        isCurrent ? "opacity-100" : "opacity-0",
                      )}
                    />
                    <span className="block text-xs leading-snug text-ink line-clamp-2">
                      {clip.caption?.text}
                    </span>
                    <span className="mt-1 block font-mono text-[10px] tabular-nums text-ink-faint">
                      {(clip.startUs / 1e6).toFixed(1)}s →{" "}
                      {((clip.startUs + clip.durationUs) / 1e6).toFixed(1)}s
                    </span>
                  </button>
                );
              })}
          </div>
        </Disclosure>
      )}

      {selected?.caption && (
        <div ref={editorRef} className="scroll-mt-4 lg:hidden">
          <CaptionInspector clipId={selected.id} />
        </div>
      )}

      {captions.length > 0 && (
        <div className="space-y-3.5 pt-1" aria-label="All captions">
          <SectionLabel>Caption style</SectionLabel>
          <CaptionStylePicker />
          <CaptionGlobalStyleControls />
        </div>
      )}
    </section>
  );
}
