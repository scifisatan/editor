"use client";

import { useEffect, useRef } from "react";
import { useEditorStore, playbackController } from "@/lib/stores/editorStore";
import type { CaptionStyle } from "@/lib/editor/model/types";
import { drawCaption } from "@/lib/render/TextRenderer";
import CaptionInspector, { CaptionGlobalStyleControls } from "./CaptionInspector";
import { Button, Notice, SectionLabel, cx } from "@/components/ui";
import { IconAlert, IconCaptions, IconCheck, IconSpark } from "@/components/icons";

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
    ctx.fillStyle = "#050609";
    ctx.fillRect(0, 0, BOX_W, BOX_H);
    ctx.save();
    ctx.translate(0, -(FRAME_H / 2 - BOX_H / 2));
    drawCaption(ctx, BOX_W, FRAME_H, sampleText ?? "THIS IS A CAPTION", undefined, style, { localTimeUs: 10_000_000, positionY: 0.5 });
    ctx.restore();
  }, [style, sampleText]);

  return (
    <button
      onClick={onSelect} role="radio" aria-checked={active} aria-label={style.name}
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
  const selected = captions.find((c) => c.id === selectedClipId);
  const editorRef = useRef<HTMLDivElement>(null);
  const selectedId = selected?.caption ? selected.id : null;
  useEffect(() => { if (selectedId) editorRef.current?.scrollIntoView({ block: "nearest" }); }, [selectedId]);

  return (
    <section aria-label="Captions" className="space-y-4 border-t border-line pt-5">
      <div>
        <SectionLabel trailing={captions.length > 0 ? <span className="font-mono text-2xs text-ink-faint tabular-nums">{captions.length} segments</span> : undefined}>
          <span className="inline-flex items-center gap-1.5"><IconCaptions size={13} /> Captions</span>
        </SectionLabel>
        <p className="text-xs leading-relaxed text-ink-muted">Timed to speech with word highlights. One style applies to every caption.</p>
      </div>

      <Button block loading={generating} icon={<IconSpark size={16} />} onClick={() => void generateCaptions("auto")}>
        {generating ? "Preparing demo captions…" : captions.length > 0 ? "Regenerate demo captions" : "Generate demo captions"}
      </Button>

      <Notice tone="warn" icon={<IconAlert size={13} />}>Demo transcription uses sample text and simulated timings. It does not transcribe your audio.</Notice>

      {captions.length > 0 && (
        <details className="rounded-lg border border-line p-3">
          <summary className="cursor-pointer py-1 text-sm font-medium">Transcript</summary>
          <div className="mt-2 max-h-72 space-y-1 overflow-y-auto pr-1">
            {[...captions].sort((a, b) => a.startUs - b.startUs).map((clip) => {
              const isCurrent = selectedClipId === clip.id || (activeCaptionId === clip.id && !selectedClipId);
              return (
                <button
                  key={clip.id} aria-pressed={selectedClipId === clip.id}
                  onClick={() => { setSelectedClip(clip.id); playbackController.seekTo(clip.startUs); }}
                  className={cx("relative block w-full rounded-md border px-3 py-2 text-left transition-colors", isCurrent ? "border-primary-line bg-primary-soft" : "border-transparent bg-surface-2 hover:border-line-strong")}
                >
                  <span aria-hidden className={cx("absolute left-0 top-2 bottom-2 w-[2px] rounded-r-full bg-primary", isCurrent ? "opacity-100" : "opacity-0")} />
                  <span className="block text-sm leading-snug text-ink line-clamp-2">{clip.caption?.text}</span>
                  <span className="mt-1 block font-mono text-xs tabular-nums text-ink-faint">{(clip.startUs / 1e6).toFixed(1)}s → {((clip.startUs + clip.durationUs) / 1e6).toFixed(1)}s</span>
                </button>
              );
            })}
          </div>
        </details>
      )}

      {selected?.caption && <div ref={editorRef} className="scroll-mt-4"><CaptionInspector clipId={selected.id} /></div>}

      {captions.length > 0 && (
        <div className="space-y-4" aria-label="All captions">
          <div>
            <SectionLabel>All captions</SectionLabel>
            <p className="text-xs leading-relaxed text-ink-muted">These style settings apply to every caption in your video.</p>
          </div>
          <section>
            <SectionLabel>Caption style</SectionLabel>
            <div role="radiogroup" aria-label="Caption style" className="grid grid-cols-2 gap-2">
              {project.captionStyles.map((style) => (
                <StyleCard key={style.id} style={style} active={project.captionStyleId === style.id} onSelect={() => setCaptionStyle(style.id)} sampleText={selectedClipId ? undefined : "This is a caption"} />
              ))}
            </div>
          </section>
          <CaptionGlobalStyleControls />
        </div>
      )}
    </section>
  );
}
