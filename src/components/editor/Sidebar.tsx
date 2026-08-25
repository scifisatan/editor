"use client";

import { useEditorStore } from "@/lib/stores/editorStore";
import type { ActivePanel } from "@/lib/stores/editorStore";
import MediaPanel from "./panels/MediaPanel";
import CaptionPanel from "./panels/CaptionPanel";

const TABS: Array<{ id: ActivePanel; label: string; icon: "media" | "captions" }> = [
  { id: "media", label: "Media", icon: "media" },
  { id: "captions", label: "Text", icon: "captions" },
];

export default function Sidebar() {
  const activePanel = useEditorStore((s) => s.activePanel);
  const setActivePanel = useEditorStore((s) => s.setActivePanel);

  return (
    <aside className="w-[19.5rem] hidden sm:flex border-r border-[var(--border)] bg-[var(--panel)] shrink-0 min-h-0">
      {/* Tab rail */}
      <nav aria-label="Editor tools" className="w-[76px] border-r border-[var(--border)] flex flex-col pt-4 gap-1.5 px-2 bg-[#0d1317]">
        {TABS.map((tab) => (
          <button
            key={tab.id}
            onClick={() => setActivePanel(tab.id)}
            title={tab.label}
            className={`relative flex flex-col items-center gap-1.5 py-2.5 rounded-xl text-[10px] font-semibold transition-all ${
              activePanel === tab.id
                ? "bg-[var(--accent-soft)] text-[var(--accent)]"
                : "text-[var(--text-dim)] hover:text-white hover:bg-white/5"
            }`}
          >
            {activePanel === tab.id && <span className="absolute left-0 top-2.5 bottom-2.5 w-0.5 rounded-r bg-[var(--accent)]" />}
            <ToolIcon name={tab.icon} />
            {tab.label}
          </button>
        ))}
      </nav>

      {/* Panel body */}
      <div className="flex-1 overflow-y-auto min-h-0 p-4 sm:p-5">
        {activePanel === "media" && <MediaPanel />}
        {activePanel !== "media" && <CaptionPanel />}
      </div>
    </aside>
  );
}

function ToolIcon({ name }: { name: (typeof TABS)[number]["icon"] }) {
  const common = { className: "w-[18px] h-[18px]", viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 1.7, "aria-hidden": true };
  if (name === "media") return <svg {...common}><rect x="3" y="4" width="14" height="16" rx="2" /><path d="m17 9 4-2v10l-4-2M7 8h6M7 12h4" /></svg>;
  if (name === "captions") return <svg {...common}><path d="M5 5.5h14a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H10l-5 3v-13a2 2 0 0 1 2-2Z" /><path d="M8.5 10h7M8.5 13.5h4.5" /></svg>;
  return <svg {...common}><path d="M5 5.5h14a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H10l-5 3v-13a2 2 0 0 1 2-2Z" /><path d="M8.5 10h7M8.5 13.5h4.5" /></svg>;
}
