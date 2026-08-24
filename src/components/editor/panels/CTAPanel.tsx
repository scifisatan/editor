"use client";

import { useState } from "react";
import { useEditorStore } from "@/lib/stores/editorStore";
import { OverlayCard, SuggestionButton } from "./OverlayEditor";
import {
  Button,
  ChoiceCard,
  PanelHeader,
  SectionLabel,
  TextInput,
} from "@/components/ui";
import { IconMegaphone, IconSpark } from "@/components/icons";

const GOALS = [
  { id: "follow", label: "Follow" },
  { id: "purchase", label: "Purchase" },
  { id: "visit_website", label: "Visit website" },
  { id: "download", label: "Download" },
  { id: "comment", label: "Comment" },
  { id: "subscribe", label: "Subscribe" },
  { id: "custom", label: "Custom" },
] as const;

export default function CTAPanel() {
  const [goal, setGoal] = useState<string>("follow");
  const [customGoal, setCustomGoal] = useState("");
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);

  const generateCTAs = useEditorStore((s) => s.generateCTAs);
  const addCta = useEditorStore((s) => s.addCta);
  const project = useEditorStore((s) => s.project);

  const ctaClips = project.tracks.find((t) => t.type === "cta")?.clips ?? [];

  return (
    <div className="space-y-6">
      <PanelHeader
        icon={<IconMegaphone size={15} />}
        title="Call to action"
        description="End on one clear ask. The CTA is placed near the end of the timeline."
      />

      <section>
        <SectionLabel>Goal</SectionLabel>
        <div className="grid grid-cols-2 gap-1.5">
          {GOALS.map((g) => (
            <ChoiceCard key={g.id} selected={goal === g.id} onClick={() => setGoal(g.id)}>
              {g.label}
            </ChoiceCard>
          ))}
        </div>
        {goal === "custom" && (
          <TextInput
            value={customGoal}
            onChange={(e) => setCustomGoal(e.target.value)}
            placeholder="Describe your goal…"
            className="mt-2 py-2"
            aria-label="Custom CTA goal"
          />
        )}
      </section>

      <Button
        variant="brand"
        size="lg"
        block
        loading={loading}
        icon={<IconSpark size={16} />}
        onClick={async () => {
          setLoading(true);
          try {
            setSuggestions(await generateCTAs(goal, customGoal || undefined));
          } finally {
            setLoading(false);
          }
        }}
      >
        {loading ? "Writing CTAs…" : "Generate CTA"}
      </Button>

      {suggestions.length > 0 && (
        <section>
          <SectionLabel
            trailing={
              <span className="font-mono text-2xs text-ink-faint tabular-nums">
                {suggestions.length}
              </span>
            }
          >
            Suggestions
          </SectionLabel>
          <div className="space-y-1.5">
            {suggestions.map((s, i) => (
              <SuggestionButton key={i} text={s} onClick={() => addCta(s)} />
            ))}
          </div>
        </section>
      )}

      {ctaClips.map((clip) => (
        <OverlayCard
          key={clip.id}
          clip={clip}
          title="CTA on timeline"
          icon={<IconMegaphone size={13} />}
          tone="var(--track-cta)"
          colorMode="background"
        />
      ))}
    </div>
  );
}
