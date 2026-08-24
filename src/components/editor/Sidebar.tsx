"use client";

import { useEditorStore } from "@/lib/stores/editorStore";
import type { ActivePanel } from "@/lib/stores/editorStore";
import MediaPanel from "./panels/MediaPanel";
import CaptionPanel from "./panels/CaptionPanel";
import HookPanel from "./panels/HookPanel";
import CTAPanel from "./panels/CTAPanel";
import { cx, Tooltip } from "@/components/ui";
import {
  IconCaptions,
  IconFilm,
  IconMegaphone,
  IconSpark,
} from "@/components/icons";

const TABS: Array<{ id: ActivePanel; label: string; icon: React.ReactNode; hint: string }> = [
  { id: "media", label: "Media", icon: <IconFilm size={19} />, hint: "Import and manage source clips" },
  { id: "captions", label: "Captions", icon: <IconCaptions size={19} />, hint: "Transcribe and style subtitles" },
  { id: "hooks", label: "Hooks", icon: <IconSpark size={19} />, hint: "Generate opening hooks" },
  { id: "cta", label: "CTA", icon: <IconMegaphone size={19} />, hint: "Add a closing call-to-action" },
];

export default function Sidebar() {
  const activePanel = useEditorStore((s) => s.activePanel);
  const setActivePanel = useEditorStore((s) => s.setActivePanel);

  return (
    <aside className="flex w-[352px] shrink-0 min-h-0 border-r border-line-subtle bg-surface-1">
      {/* Icon rail */}
      <nav
        aria-label="Editor panels"
        className="flex w-16 shrink-0 flex-col gap-1 border-r border-line-subtle px-2 py-3"
      >
        {TABS.map((tab) => {
          const active = activePanel === tab.id;
          return (
            <Tooltip key={tab.id} label={tab.hint} side="right" className="w-full">
              <button
                onClick={() => setActivePanel(tab.id)}
                aria-current={active ? "page" : undefined}
                className={cx(
                  "group flex w-full flex-col items-center gap-1.5 rounded-md py-2.5",
                  "text-[10px] font-medium tracking-[0.01em] transition-colors duration-150",
                  active
                    ? "bg-surface-3 text-ink"
                    : "text-ink-faint hover:bg-white/[0.04] hover:text-ink-muted",
                )}
              >
                <span className={active ? "text-accent" : undefined}>{tab.icon}</span>
                {tab.label}
              </button>
            </Tooltip>
          );
        })}
      </nav>

      {/* Panel body */}
      <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden px-4 py-4">
        {activePanel === "media" && <MediaPanel />}
        {activePanel === "captions" && <CaptionPanel />}
        {activePanel === "hooks" && <HookPanel />}
        {activePanel === "cta" && <CTAPanel />}
      </div>
    </aside>
  );
}
