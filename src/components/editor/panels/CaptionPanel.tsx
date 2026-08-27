"use client";

import { useEditorStore, playbackController } from "@/lib/stores/editorStore";
import CaptionStylePicker from "./CaptionStylePicker";
import CaptionInspector from "./CaptionInspector";
import { Button, EmptyState, Notice, PanelHeader, SectionLabel, cx } from "@/components/ui";
import { IconAlert, IconCaptions, IconSpark } from "@/components/icons";

export default function CaptionPanel() {
  const generating = useEditorStore((s) => s.generatingCaptions);
  const generateCaptions = useEditorStore((s) => s.generateCaptions);
  const captionMockNotice = useEditorStore((s) => s.captionMockNotice);
  const project = useEditorStore((s) => s.project);
  const selectedClipId = useEditorStore((s) => s.selectedClipId);
  const setSelectedClip = useEditorStore((s) => s.setSelectedClip);
  const playheadUs = useEditorStore((s) => s.playheadUs);

  const captions = project.tracks.find((t) => t.type === "caption")?.clips ?? [];
  const activeCaption = captions.find(
    (c) => playheadUs >= c.startUs && playheadUs < c.startUs + c.durationUs,
  );
  const selected = captions.find((c) => c.id === selectedClipId);
  const inspected = selected ?? activeCaption ?? null;

  return (
    <div className="space-y-6">
      <PanelHeader
        icon={<IconCaptions size={15} />}
        title="Captions"
        description="Transcribe the timeline, then restyle every word without touching the render path."
      />

      <Button
        variant="brand"
        size="lg"
        block
        loading={generating}
        icon={<IconSpark size={16} />}
        onClick={() => void generateCaptions("auto")}
      >
        {generating ? "Transcribing…" : "Generate captions"}
      </Button>

      {captionMockNotice && (
        <Notice tone="warn" icon={<IconAlert size={13} />}>
          Mock transcription is active (no <code className="font-mono">OPENAI_API_KEY</code>{" "}
          configured). Segment timings are simulated — edit any caption below to make it
          yours.
        </Notice>
      )}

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
            hint="Generate captions to populate the caption track."
          />
        ) : (
          <div className="max-h-72 space-y-1 overflow-y-auto pr-1">
            {captions
              .slice()
              .sort((a, b) => a.startUs - b.startUs)
              .map((clip) => {
                const isCurrent =
                  selectedClipId === clip.id ||
                  (activeCaption?.id === clip.id && !selectedClipId);
                return (
                  <button
                    key={clip.id}
                    onClick={() => {
                      setSelectedClip(clip.id === selectedClipId ? null : clip.id);
                      playbackController.seekTo(clip.startUs + 100_000);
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
                    <span className="block text-xs leading-snug text-ink line-clamp-2">
                      {clip.caption?.text}
                    </span>
                    <span className="mt-1 block font-mono text-[10px] tabular-nums text-ink-faint">
                      {(clip.startUs / 1e6).toFixed(1)}s → {((clip.startUs + clip.durationUs) / 1e6).toFixed(1)}s
                    </span>
                  </button>
                );
              })}
          </div>
        )}
      </section>

      <CaptionStylePicker />

      {inspected?.caption && <CaptionInspector clipId={inspected.id} />}
    </div>
  );
}
