"use client";

import { useEffect, useRef } from "react";
import { useEditorStore, playbackController } from "@/lib/stores/editorStore";
import type { CaptionStyle } from "@/lib/editor/model/types";
import { drawCaption } from "@/lib/render/TextRenderer";
import CaptionInspector, { CaptionGlobalStyleControls } from "./CaptionInspector";
import { Button, Disclosure, SectionLabel, cx } from "@/components/ui";
import { IconCaptions, IconCheck, IconInfo, IconSpark } from "@/components/icons";

const BOX_W = 168;
const BOX_H = 68;
const FRAME_H = Math.round(BOX_W * (16 / 9));

function StyleCard({ style, active, onSelect, sampleText }: { style: CaptionStyle; active: boolean; onSelect: () => void; sampleText?: string }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    const dpr = Math.min(3, window.devicePixelRatio || 1);
    canvas.width = Math.round(BOX_W * dpr);
    canvas.height = Math.round(BOX_H * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = "#050506";
    ctx.fillRect(0, 0, BOX_W, BOX_H);
    ctx.save();
    ctx.translate(0, -(FRAME_H / 2 - BOX_H / 2));
    drawCaption(ctx, BOX_W, FRAME_H, sampleText ?? "THIS IS A CAPTION", undefined, style, { localTimeUs: 10_000_000, positionY: 0.5 });
    ctx.restore();
  }, [style, sampleText]);

  return (
    <button
      type="button"
      onClick={onSelect}
      role="radio"
      aria-checked={active}
      aria-label={style.name}
      className={cx("group relative cursor-pointer overflow-hidden rounded-lg border transition-colors", active ? "border-primary shadow-glow" : "border-line hover:border-line-strong")}
    >
      <canvas ref={canvasRef} className="block w-full" style={{ height: BOX_H }} aria-hidden />
      <span className="flex items-center justify-between gap-1 border-t border-line-subtle bg-surface-2 px-2 py-1 text-[10px] font-medium text-ink-muted group-hover:text-ink">
        {style.name}
        {active && <span className="flex h-3.5 w-3.5 items-center justify-center rounded-full bg-primary text-primary-foreground"><IconCheck size={9} strokeWidth={3} /></span>}
      </span>
    </button>
  );
}

export default function CaptionSection() {
  const generating = useEditorStore((s) => s.generatingCaptions);
  const project = useEditorStore((s) => s.project);
  const selectedClipId = useEditorStore((s) => s.selectedClipId);
  const { generateCaptions, setSelectedClip, setCaptionStyle } = useEditorStore.getState();
  const activeCaptionId = useEditorStore((s) =>
    s.project.tracks.find((tr) => tr.type === "caption")?.clips.find((c) => s.playheadUs >= c.startUs && s.playheadUs < c.startUs + c.durationUs)?.id ?? null,
  );

  const captions = project.tracks.find((t) => t.type === "caption")?.clips ?? [];
  const activeCaption = captions.find((c) => c.id === activeCaptionId);
  const selected = captions.find((c) => c.id === selectedClipId);

  const editorRef = useRef<HTMLDivElement>(null);
  const selectedId = selected?.caption ? selected.id : null;
  useEffect(() => {
    if (selectedId) editorRef.current?.scrollIntoView({ block: "nearest" });
  }, [selectedId]);

  const sampleText = selected?.caption?.text ?? captions[0]?.caption?.text;

  return (
    <section aria-label="Captions" className="space-y-3.5 border-t border-line-subtle pt-4">
      <div className="space-y-1">
        <SectionLabel
          trailing={
            captions.length > 0 ? (
              <span className="font-mono text-[10px] tabular-nums text-ink-faint">{captions.length} segments</span>
            ) : (
              <span className="rounded bg-surface-3 px-1.5 py-0.5 text-[9.5px] font-medium uppercase tracking-wider text-ink-faint">Demo</span>
            )
          }
        >
          <span className="inline-flex items-center gap-1.5"><IconCaptions size={13} /> Captions</span>
        </SectionLabel>
        <p className="text-[11px] leading-relaxed text-ink-faint">
          Word-synced subtitles styled globally across your edit.
        </p>
      </div>

      <Button block size="sm" loading={generating} icon={<IconSpark size={14} />} onClick={() => void generateCaptions("auto")}>
        {generating ? "Generating demo captions…" : captions.length > 0 ? "Regenerate demo captions" : "Generate demo captions"}
      </Button>

      <p className="flex items-start gap-1.5 rounded-lg border border-line-subtle bg-surface-2/60 px-2.5 py-2 text-[10.5px] leading-relaxed text-ink-faint">
        <IconInfo size={12} className="mt-0.5 shrink-0 text-warn" />
        <span>Demo mode generates sample text with simulated timings (no audio upload).</span>
      </p>

      {captions.length > 0 && (
        <Disclosure
          title="Transcript"
          defaultOpen
          badge={<span className="font-mono text-[10px] tabular-nums text-ink-faint">{captions.length}</span>}
        >
          <div className="max-h-60 space-y-1 overflow-y-auto pr-0.5">
            {captions.slice().sort((a, b) => a.startUs - b.startUs).map((clip) => {
              const isCurrent = selectedClipId === clip.id || (activeCaption?.id === clip.id && !selectedClipId);
              return (
                <button
                  key={clip.id}
                  type="button"
                  aria-pressed={selectedClipId === clip.id}
                  onClick={() => { setSelectedClip(clip.id); playbackController.seekTo(clip.startUs); }}
                  className={cx(
                    "group relative block w-full cursor-pointer rounded-lg border px-2.5 py-2 text-left transition-colors duration-(--dur-1)",
                    isCurrent ? "border-primary-line bg-primary-soft/60" : "border-transparent bg-surface-1/70 hover:border-line hover:bg-surface-3/60",
                  )}
                >
                  <span aria-hidden className={cx("absolute left-0 top-2 bottom-2 w-[2px] rounded-r-full bg-primary transition-opacity", isCurrent ? "opacity-100" : "opacity-0")} />
                  <span className="block text-xs leading-snug text-ink line-clamp-2">{clip.caption?.text}</span>
                  <span className="mt-1 block font-mono text-[10px] tabular-nums text-ink-faint">
                    {(clip.startUs / 1e6).toFixed(1)}s → {((clip.startUs + clip.durationUs) / 1e6).toFixed(1)}s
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
          <div role="radiogroup" aria-label="Caption style presets" className="grid grid-cols-2 gap-2">
            {project.captionStyles.map((style) => (
              <StyleCard
                key={style.id}
                style={style}
                active={style.id === project.captionStyleId}
                sampleText={sampleText}
                onSelect={() => setCaptionStyle(style.id)}
              />
            ))}
          </div>
          <CaptionGlobalStyleControls />
        </div>
      )}
    </section>
  );
}
