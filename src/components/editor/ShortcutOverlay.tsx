"use client";

import { useEffect, useRef } from "react";

const GROUPS: Array<{ title: string; items: Array<[string, string]> }> = [
  {
    title: "Playback",
    items: [
      ["Space", "Play or pause"],
      ["← / →", "Step one frame"],
      ["⇧ ← / →", "Step 30 frames"],
      ["Home / End", "Jump to start or end"],
    ],
  },
  {
    title: "Editing",
    items: [
      ["S", "Split the selected clip at the playhead"],
      ["Delete", "Remove the selected clip"],
      ["⌘ Z", "Undo"],
      ["⌘ ⇧ Z", "Redo"],
    ],
  },
  {
    title: "Interface",
    items: [
      ["?", "Show or hide this list"],
      ["Esc", "Deselect, or close this list"],
    ],
  },
];

export default function ShortcutOverlay({ onClose }: { onClose: () => void }) {
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    closeRef.current?.focus();
  }, []);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Keyboard shortcuts"
      className="fixed inset-0 z-50 bg-black/65 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg rounded-2xl border border-[var(--border)] bg-[var(--panel)] shadow-2xl p-6"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-baseline justify-between mb-5">
          <h2 className="text-base font-semibold tracking-[-0.03em]">
            Keyboard shortcuts
          </h2>
          <button
            ref={closeRef}
            onClick={onClose}
            className="text-[var(--text-dim)] hover:text-white text-sm w-7 h-7 rounded-md hover:bg-white/10"
            aria-label="Close"
          >
            ✕
          </button>
        </div>

        <div className="space-y-5">
          {GROUPS.map((group) => (
            <section key={group.title}>
              <h3 className="eyebrow mb-2">{group.title}</h3>
              <dl className="space-y-1.5">
                {group.items.map(([keys, description]) => (
                  <div key={keys} className="flex items-center gap-3">
                    <dt className="shrink-0 w-24">
                      <kbd className="inline-block rounded-md border border-[var(--border-strong)] bg-[var(--panel-2)] px-2 py-0.5 text-[10px] font-mono text-[var(--text)]">
                        {keys}
                      </kbd>
                    </dt>
                    <dd className="text-xs text-[var(--text-dim)]">{description}</dd>
                  </div>
                ))}
              </dl>
            </section>
          ))}
        </div>
      </div>
    </div>
  );
}
