"use client";

import { useState } from "react";
import { useEditorStore, playbackController } from "@/lib/stores/editorStore";
import { Button, SectionLabel, TextArea, cx } from "@/components/ui";
import { IconPlus } from "@/components/icons";
import { formatTimecode } from "@/lib/editor/model/defaults";

export default function TextPanel() {
  const [draft, setDraft] = useState("");
  const project = useEditorStore((s) => s.project);
  const selectedClipId = useEditorStore((s) => s.selectedClipId);
  const setSelectedClip = useEditorStore((s) => s.setSelectedClip);
  const addPlainText = useEditorStore((s) => s.addText);

  function addText(allowDefault = false) {
    const text = draft.trim() || (allowDefault ? "Your text" : "");
    if (!text) return;
    playbackController.pause();
    addPlainText(text);
    setDraft("");
  }

  const textClips = project.tracks
    .filter((track) => track.type === "text" || track.type === "hook" || track.type === "cta")
    .flatMap((track) => track.clips.map((clip) => ({ track, clip })))
    .sort((a, b) => a.clip.startUs - b.clip.startUs);

  return (
    <div className="space-y-4">
      <div className="space-y-2">
        <TextArea
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              addText(false);
            }
          }}
          placeholder="Type text…"
          aria-label="Text"
          rows={2}
          className="text-[13px]"
        />
        <Button
          variant="primary"
          size="sm"
          block
          icon={<IconPlus size={14} />}
          onClick={() => addText(true)}
        >
          Add text
        </Button>
      </div>

      {textClips.length > 0 && (
        <div className="space-y-1.5">
          <SectionLabel
            trailing={
              <span className="font-mono text-[10px] tabular-nums text-ink-faint">
                {textClips.length}
              </span>
            }
          >
            On timeline
          </SectionLabel>

          <div className="space-y-1">
            {textClips.map(({ track, clip }) => {
              const isSelected = clip.id === selectedClipId;
              return (
                <button
                  key={clip.id}
                  type="button"
                  aria-pressed={isSelected}
                  onClick={() => {
                    setSelectedClip(clip.id);
                    const offsetUs =
                      clip.overlay?.animation && clip.overlay.animation !== "none"
                        ? Math.min(350_000, Math.floor(clip.durationUs / 2))
                        : 0;
                    playbackController.seekTo(clip.startUs + offsetUs);
                  }}
                  className={cx(
                    "flex w-full cursor-pointer items-center gap-2 rounded-lg border px-2.5 py-2 text-left transition-colors duration-(--dur-1)",
                    isSelected
                      ? "border-primary-line bg-primary-soft/50"
                      : "border-line-subtle bg-surface-2/70 hover:border-line-strong hover:bg-surface-2",
                  )}
                >
                  <span
                    className="h-2 w-2 shrink-0 rounded-full"
                    style={{ backgroundColor: `var(--track-${track.type})` }}
                  />
                  <span className="min-w-0 flex-1 truncate text-xs font-medium text-ink">
                    {clip.overlay?.text || "Text"}
                  </span>
                  <span className="shrink-0 font-mono text-[10px] tabular-nums text-ink-faint">
                    {formatTimecode(clip.startUs, false)}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
