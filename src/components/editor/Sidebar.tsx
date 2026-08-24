"use client";

import { useEditorStore } from "@/lib/stores/editorStore";
import type { ActivePanel } from "@/lib/stores/editorStore";
import MediaPanel from "./panels/MediaPanel";
import CaptionPanel from "./panels/CaptionPanel";
import HookPanel from "./panels/HookPanel";
import CTAPanel from "./panels/CTAPanel";

const TABS: Array<{ id: ActivePanel; label: string; icon: string }> = [
  { id: "media", label: "Media", icon: "🎬" },
  { id: "captions", label: "Captions", icon: "💬" },
  { id: "hooks", label: "Hooks", icon: "🪝" },
  { id: "cta", label: "CTA", icon: "🎯" },
];

export default function Sidebar() {
  const activePanel = useEditorStore((s) => s.activePanel);
  const setActivePanel = useEditorStore((s) => s.setActivePanel);

  return (
    <aside className="w-80 flex border-r border-[var(--border)] bg-[var(--panel)] shrink-0 min-h-0">
      {/* Tab rail */}
      <nav className="w-[68px] border-r border-[var(--border)] flex flex-col pt-3 gap-1 px-2">
        {TABS.map((tab) => (
          <button
            key={tab.id}
            onClick={() => setActivePanel(tab.id)}
            className={`flex flex-col items-center gap-1 py-2.5 rounded-lg text-[10px] font-medium transition-colors ${
              activePanel === tab.id
                ? "bg-white/10 text-white"
                : "text-[var(--text-dim)] hover:text-white hover:bg-white/5"
            }`}
          >
            <span className="text-base leading-none">{tab.icon}</span>
            {tab.label}
          </button>
        ))}
      </nav>

      {/* Panel body */}
      <div className="flex-1 overflow-y-auto min-h-0 p-4">
        {activePanel === "media" && <MediaPanel />}
        {activePanel === "captions" && <CaptionPanel />}
        {activePanel === "hooks" && <HookPanel />}
        {activePanel === "cta" && <CTAPanel />}
      </div>
    </aside>
  );
}
