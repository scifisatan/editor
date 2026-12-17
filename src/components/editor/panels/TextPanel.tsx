"use client";

import { useState } from "react";
import { useEditorStore, playbackController } from "@/lib/stores/editorStore";
import {
  Button,
  Disclosure,
  Field,
  SectionLabel,
  Segmented,
  Select,
  TextArea,
  TextInput,
  cx,
} from "@/components/ui";
import { IconMegaphone, IconSpark, IconType } from "@/components/icons";
import { OverlayCard, SuggestionButton } from "./OverlayEditor";
import { formatTimecode } from "@/lib/editor/model/defaults";

import type { TextKind } from "@/lib/stores/workspace";

export type { TextKind };
const GOALS = [
  ["follow", "Follow"],
  ["purchase", "Purchase"],
  ["visit_website", "Visit website"],
  ["download", "Download"],
  ["comment", "Comment"],
  ["subscribe", "Subscribe"],
  ["custom", "Custom"],
];

export default function TextPanel({
  initialKind = "headline",
  kind: controlledKind,
  onKindChange,
}: {
  initialKind?: TextKind;
  kind?: TextKind;
  onKindChange?: (kind: TextKind) => void;
}) {
  const [localKind, setLocalKind] = useState<TextKind>(initialKind);
  const kind = controlledKind ?? localKind;
  function setKind(nextKind: TextKind) {
    setLocalKind(nextKind);
    onKindChange?.(nextKind);
  }
  const [draft, setDraft] = useState("");
  const [context, setContext] = useState("");
  const [goal, setGoal] = useState("follow");
  const [customGoal, setCustomGoal] = useState("");
  const [suggestions, setSuggestions] = useState<Record<TextKind, string[]>>({
    headline: [],
    cta: [],
    text: [],
  });
  const [loading, setLoading] = useState(false);
  const project = useEditorStore((s) => s.project);
  const selectedClipId = useEditorStore((s) => s.selectedClipId);
  const setSelectedClip = useEditorStore((s) => s.setSelectedClip);
  const addHook = useEditorStore((s) => s.addHook);
  const addCta = useEditorStore((s) => s.addCta);
  const addPlainText = useEditorStore((s) => s.addText);
  const generateHooks = useEditorStore((s) => s.generateHooks);
  const generateCTAs = useEditorStore((s) => s.generateCTAs);

  function addText() {
    const text = draft.trim();
    if (!text) return;
    if (kind === "headline") {
      addHook(text);
      playbackController.seekTo(0);
    } else if (kind === "cta") {
      addCta(text);
    } else {
      addPlainText(text);
    }
    setDraft("");
  }

  const textClips = project.tracks
    .filter((track) => track.type === "hook" || track.type === "cta" || track.type === "text")
    .flatMap((track) => track.clips.map((clip) => ({ track, clip })));

  return (
    <div className="space-y-4">
      {/* Composer card */}
      <section className="space-y-3 rounded-xl border border-line-subtle bg-surface-2/75 p-3.5">
        <Segmented
          size="sm"
          ariaLabel="Text type"
          value={kind}
          onChange={setKind}
          className="w-full"
          options={[
            { value: "headline", label: "Headline" },
            { value: "cta", label: "CTA" },
            { value: "text", label: "Plain text" },
          ]}
        />

        <Field label="Text content">
          <TextArea
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                e.preventDefault();
                addText();
              }
            }}
            placeholder={
              kind === "headline"
                ? "Write an opening hook…"
                : kind === "cta"
                  ? "Follow for part 2…"
                  : "Add an on-screen label…"
            }
            rows={2}
            className="text-[13px]"
          />
        </Field>

        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] text-ink-faint">
            {kind === "headline"
              ? "Lands at 0:00 · 3s"
              : kind === "cta"
                ? "Lands near end · 3s"
                : "Lands at playhead · 3s"}
          </span>
          <Button
            variant="primary"
            size="sm"
            disabled={!draft.trim()}
            onClick={addText}
          >
            {kind === "headline" ? "Add headline" : kind === "cta" ? "Add CTA" : "Add text"}
          </Button>
        </div>
      </section>

      {/* Sample suggestions (collapsed by default in clean Disclosure) */}
      {kind !== "text" && (
        <Disclosure
          title="Idea starters"
          badge={
            <span className="rounded bg-surface-3 px-1.5 py-0.5 text-[9.5px] font-medium uppercase tracking-wider text-ink-faint">
              Demo
            </span>
          }
        >
          <div className="space-y-3">
            {kind === "headline" ? (
              <Field label="Video topic (optional)">
                <TextArea
                  value={context}
                  onChange={(e) => setContext(e.target.value)}
                  placeholder="What is the video about?"
                  rows={2}
                />
              </Field>
            ) : (
              <>
                <Field label="CTA goal">
                  <Select value={goal} onChange={(e) => setGoal(e.target.value)}>
                    {GOALS.map(([value, label]) => (
                      <option key={value} value={value}>
                        {label}
                      </option>
                    ))}
                  </Select>
                </Field>
                {goal === "custom" && (
                  <Field label="Custom goal">
                    <TextInput value={customGoal} onChange={(e) => setCustomGoal(e.target.value)} />
                  </Field>
                )}
              </>
            )}
            <Button
              size="sm"
              block
              loading={loading}
              icon={<IconSpark size={14} />}
              onClick={async () => {
                setLoading(true);
                try {
                  const result =
                    kind === "headline"
                      ? await generateHooks({ context })
                      : await generateCTAs(goal, customGoal || undefined);
                  setSuggestions((current) => ({ ...current, [kind]: result }));
                } finally {
                  setLoading(false);
                }
              }}
            >
              {loading ? "Generating…" : "Suggest ideas"}
            </Button>
            {suggestions[kind].length > 0 && (
              <div className="space-y-1.5">
                {suggestions[kind].map((text, index) => (
                  <SuggestionButton key={index} text={text} onClick={() => setDraft(text)} />
                ))}
              </div>
            )}
          </div>
        </Disclosure>
      )}

      {/* Active text overlays on the timeline:
          - Desktop (`lg:`): compact selectable rows that focus the Right
            Inspector (never duplicating the full editor form side-by-side).
          - Mobile/tablet (`lg:hidden`): full inline OverlayCard editors. */}
      {textClips.length > 0 && (
        <div className="space-y-2">
          <SectionLabel
            trailing={
              <span className="font-mono text-[10px] tabular-nums text-ink-faint">
                {textClips.length}
              </span>
            }
          >
            On timeline
          </SectionLabel>

          <div className="hidden space-y-1.5 lg:block">
            {textClips.map(({ track, clip }) => {
              const isSelected = clip.id === selectedClipId;
              const label =
                track.type === "hook"
                  ? "Headline"
                  : track.type === "cta"
                    ? "CTA"
                    : "Text";
              return (
                <button
                  key={clip.id}
                  type="button"
                  aria-pressed={isSelected}
                  onClick={() => {
                    setSelectedClip(clip.id);
                    playbackController.seekTo(clip.startUs);
                  }}
                  className={cx(
                    "flex w-full cursor-pointer items-center gap-2.5 rounded-lg border px-2.5 py-2 text-left transition-colors duration-(--dur-1)",
                    isSelected
                      ? "border-primary-line bg-primary-soft/50"
                      : "border-line-subtle bg-surface-2/70 hover:border-line-strong hover:bg-surface-2",
                  )}
                >
                  <span
                    className="h-2 w-2 shrink-0 rounded-full"
                    style={{ backgroundColor: `var(--track-${track.type})` }}
                  />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-xs font-medium text-ink">
                      {clip.overlay?.text || label}
                    </p>
                    <p className="font-mono text-[10px] tabular-nums text-ink-faint">
                      {label} · {formatTimecode(clip.startUs, false)} →{" "}
                      {formatTimecode(clip.startUs + clip.durationUs, false)}
                    </p>
                  </div>
                </button>
              );
            })}
          </div>

          <div className="space-y-2.5 lg:hidden">
            {textClips.map(({ track, clip }) => (
              <OverlayCard
                key={clip.id}
                clip={clip}
                title={
                  track.type === "hook"
                    ? "Headline"
                    : track.type === "cta"
                      ? "Call to action"
                      : "Text"
                }
                icon={track.type === "cta" ? <IconMegaphone size={13} /> : <IconType size={13} />}
                tone={`var(--track-${track.type})`}
                colorMode={track.type === "cta" ? "background" : "text"}
              />
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
