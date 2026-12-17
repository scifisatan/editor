"use client";

import { useState } from "react";
import { useEditorStore, playbackController } from "@/lib/stores/editorStore";
import type { TextKind } from "@/lib/stores/workspace";
import { Button, Field, PanelHeader, Select, TextArea, TextInput } from "@/components/ui";
import { IconMegaphone, IconSpark, IconType } from "@/components/icons";
import { OverlayCard, SuggestionButton } from "./OverlayEditor";

export type { TextKind };
const GOALS = [["follow", "Follow"], ["purchase", "Purchase"], ["visit_website", "Visit website"], ["download", "Download"], ["comment", "Comment"], ["subscribe", "Subscribe"], ["custom", "Custom"]] as const;

export default function TextPanel({ initialKind = "headline", kind: controlled, onKindChange }: { initialKind?: TextKind; kind?: TextKind; onKindChange?: (k: TextKind) => void }) {
  const [localKind, setLocalKind] = useState<TextKind>(initialKind);
  const kind = controlled ?? localKind;
  const setKind = (next: TextKind) => { setLocalKind(next); onKindChange?.(next); };
  const [draft, setDraft] = useState("");
  const [context, setContext] = useState("");
  const [goal, setGoal] = useState("follow");
  const [customGoal, setCustomGoal] = useState("");
  const [suggestions, setSuggestions] = useState<Record<TextKind, string[]>>({ headline: [], cta: [], text: [] });
  const [loading, setLoading] = useState(false);
  const project = useEditorStore((s) => s.project);
  const { addHook, addCta, addText: addPlainText, generateHooks, generateCTAs } = useEditorStore.getState();

  const submit = () => {
    const text = draft.trim();
    if (!text) return;
    if (kind === "headline") { addHook(text); playbackController.seekTo(0); }
    else if (kind === "cta") addCta(text);
    else addPlainText(text);
    setDraft("");
  };

  return (
    <div className="space-y-6 text-sm">
      <PanelHeader icon={<IconType size={15} />} title="Text" description="Write a headline, a call to action or plain text, or generate captions below." />
      <section className="space-y-3">
        <Field label="Your text"><TextArea value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="What should your viewer see?" rows={3} className="text-sm" /></Field>
        <Field label="Text type">
          <Select value={kind} onChange={(e) => setKind(e.target.value as TextKind)} className="min-h-11 text-sm">
            <option value="headline">Headline</option><option value="cta">CTA</option><option value="text">Text</option>
          </Select>
        </Field>
        <p className="text-xs leading-relaxed text-ink-muted">
          {kind === "headline" ? "Starts at 0 seconds and lasts 3 seconds." : kind === "cta" ? "Lasts 3 seconds, starting near the timeline’s end (at 0 for timelines under 3 seconds)." : "Starts at the playhead and lasts 3 seconds."}
        </p>
        <Button variant="brand" size="lg" block disabled={!draft.trim()} onClick={submit}>
          {kind === "headline" ? "Add headline" : kind === "cta" ? "Add CTA" : "Add text"}
        </Button>
      </section>

      {kind !== "text" && (
        <details className="rounded-lg border border-line p-3">
          <summary className="cursor-pointer py-2 font-medium">Suggestions · demo</summary>
          <div className="mt-3 space-y-3">
            <p className="text-xs leading-relaxed text-ink-muted">Try sample suggestions, then edit them before adding.</p>
            {kind === "headline" ? (
              <Field label="Optional context"><TextArea value={context} onChange={(e) => setContext(e.target.value)} placeholder="What is the video about?" rows={2} /></Field>
            ) : (
              <>
                <Field label="CTA goal">
                  <Select value={goal} onChange={(e) => setGoal(e.target.value)}>{GOALS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select>
                </Field>
                {goal === "custom" && <Field label="Custom goal"><TextInput value={customGoal} onChange={(e) => setCustomGoal(e.target.value)} /></Field>}
              </>
            )}
            <Button
              block loading={loading} icon={<IconSpark size={16} />}
              onClick={async () => {
                setLoading(true);
                try {
                  const res = kind === "headline" ? await generateHooks({ context }) : await generateCTAs(goal, customGoal || undefined);
                  setSuggestions((cur) => ({ ...cur, [kind]: res }));
                } finally { setLoading(false); }
              }}
            >
              {loading ? "Preparing suggestions…" : "Suggest text"}
            </Button>
            {suggestions[kind].map((t, i) => <SuggestionButton key={i} text={t} onClick={() => setDraft(t)} />)}
          </div>
        </details>
      )}

      {project.tracks
        .filter((t) => t.type === "hook" || t.type === "cta" || t.type === "text")
        .flatMap((t) => t.clips.map((clip) => (
          <OverlayCard
            key={clip.id} clip={clip}
            title={t.type === "hook" ? "Headline on timeline" : t.type === "cta" ? "CTA on timeline" : "Text on timeline"}
            icon={t.type === "cta" ? <IconMegaphone size={13} /> : <IconType size={13} />}
            tone={`var(--track-${t.type})`}
            colorMode={t.type === "cta" ? "background" : "text"}
          />
        )))}
    </div>
  );
}
