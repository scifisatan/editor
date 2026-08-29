"use client";

import { useEditorStore } from "@/lib/stores/editorStore";
import InspectorContent from "./InspectorContent";
import { cx } from "@/components/ui";

/**
 * Right-hand inspector — the single control surface for whatever is selected.
 *
 * Selection drives everything: pick a clip on the timeline (or in the preview)
 * and its controls appear here — overlay text, caption editing, audio gain,
 * or clip timing. With nothing selected it falls back to the generator tools
 * (captions, hooks, CTAs), which act on the project rather than a clip.
 *
 * The inner content logic is shared with the mobile bottom sheet via
 * InspectorContent so both surfaces stay in sync.
 */
export default function Inspector() {
  const open = useEditorStore((s) => s.inspectorOpen);

  return (
    <aside
      aria-label="Inspector"
      aria-hidden={!open}
      inert={!open}
      className={cx(
        "relative h-full min-h-0 shrink-0 overflow-hidden border-l border-line-subtle bg-surface-1",
        "transition-[width,border-color] duration-(--dur-2) ease-out",
        open ? "w-[320px]" : "w-0 border-l-0",
      )}
    >
      <div className="h-full w-[320px] overflow-y-auto overflow-x-hidden px-4 py-4">
        <InspectorContent />
      </div>
    </aside>
  );
}