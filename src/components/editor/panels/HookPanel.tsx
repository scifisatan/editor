"use client";

import { useState } from "react";
import { useEditorStore, playbackController } from "@/lib/stores/editorStore";
import { OverlayCard, SuggestionButton } from "./OverlayEditor";
import { Button, PanelHeader, SectionLabel, TextArea } from "@/components/ui";
import { IconSpark } from "@/components/icons";

export default function HookPanel() {
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [context, setContext] = useState("");

  const generateHooks = useEditorStore((s) => s.generateHooks);
  const addHook = useEditorStore((s) => s.addHook);
  const project = useEditorStore((s) => s.project);

  const hookClips = project.tracks.find((t) => t.type === "hook")?.clips ?? [];

  return (
    <div className="space-y-6">
      <PanelHeader
        icon={<IconSpark size={15} />}
        title="Hooks"
        description="Attention-grabbing openers generated from your transcript, placed across the first three seconds."
      />

      <TextArea
        value={context}
        onChange={(e) => setContext(e.target.value)}
        placeholder="Optional context — what's the video about? Product name?"
        rows={2}
        aria-label="Hook context"
      />

      <Button
        variant="brand"
        size="lg"
        block
        loading={loading}
        icon={<IconSpark size={16} />}
        onClick={async () => {
          setLoading(true);
          try {
            setSuggestions(await generateHooks({ context }));
          } finally {
            setLoading(false);
          }
        }}
      >
        {loading ? "Writing hooks…" : "Generate hooks"}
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
              <SuggestionButton
                key={i}
                text={s}
                onClick={() => {
                  addHook(s);
                  playbackController.seekTo(0);
                }}
              />
            ))}
          </div>
        </section>
      )}

      {hookClips.map((clip) => (
        <OverlayCard
          key={clip.id}
          clip={clip}
          title="Hook on timeline"
          icon={<IconSpark size={13} />}
          tone="var(--track-hook)"
          colorMode="text"
        />
      ))}
    </div>
  );
}
