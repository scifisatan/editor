"use client";

import { useEditorStore, playbackController } from "@/lib/stores/editorStore";
import CaptionStylePicker from "./CaptionStylePicker";
import CaptionInspector, { CaptionGlobalStyleControls } from "./CaptionInspector";
import { Button, EmptyState, Notice, PanelHeader, SectionLabel, cx } from "@/components/ui";
import { IconAlert, IconCaptions, IconSpark } from "@/components/icons";

export default function CaptionPanel() {
  const generating = useEditorStore((s) => s.generatingCaptions);
  const generateCaptions = useEditorStore((s) => s.generateCaptions);
  const project = useEditorStore((s) => s.project);
  const selectedClipId = useEditorStore((s) => s.selectedClipId);
  const setSelectedClip = useEditorStore((s) => s.setSelectedClip);
  const playheadUs = useEditorStore((s) => s.playheadUs);

  const captions = project.tracks.find((t) => t.type === "caption")?.clips ?? [];
  const activeCaption = captions.find(
    (c) => playheadUs >= c.startUs && playheadUs < c.startUs + c.durationUs,
  );
  const selected = captions.find((c) => c.id === selectedClipId);

  return (
    <div className="space-y-6">
      <PanelHeader
        icon={<IconCaptions size={15} />}
        title="Captions"
        description="Review the transcript, select a segment to edit, and style all captions together."
      />

      <Button
        variant="brand"
        size="lg"
        block
        loading={generating}
        icon={<IconSpark size={16} />}
        onClick={() => void generateCaptions("auto")}
      >
        {generating ? "Preparing demo captions…" : "Generate demo captions"}
      </Button>

      <Notice tone="warn" icon={<IconAlert size={13} />}>
        Demo transcription uses sample text and simulated timings. It does not transcribe your
        audio.
      </Notice>

      <section>
        <SectionLabel
          trailing={
            captions.length > 0 ? (
              <span className="font-mono text-2xs text-ink-faint tabular-nums">
                {captions.length} segments
              </span>
            ) : undefined
          }
        >
          Transcript
        </SectionLabel>

        {captions.length === 0 ? (
          <EmptyState
            icon={<IconCaptions size={22} />}
            title="No transcript yet"
            hint="Generate demo captions to try editing sample text."
          />
        ) : (
          <div className="max-h-72 space-y-1 overflow-y-auto pr-1">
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
        )}
      </section>

      {selected?.caption && <CaptionInspector clipId={selected.id} />}

      <section className="space-y-4 border-t border-line pt-4" aria-label="All captions">
        <div>
          <SectionLabel>All captions</SectionLabel>
          <p className="text-xs leading-relaxed text-ink-muted">
            These style settings apply to every caption in your video.
          </p>
        </div>
        <CaptionStylePicker />
        <CaptionGlobalStyleControls />
      </section>
    </div>
  );
}
