"use client";

import { useEditorStore } from "@/lib/stores/editorStore";
import MediaPanel from "./panels/MediaPanel";

/**
 * Left media sidebar — the only fixed panel in the shell.
 *
 * Everything you import lives here; captions/hooks/CTA generation moved to the
 * right-hand inspector, so there are no tabs to switch anymore. The panel
 * behaves like a VS Code side panel: ⌘J (Ctrl+J) slides it away and the
 * preview grows to claim the space.
 *
 * The inner column keeps its full width during the collapse transition so the
 * content never reflows mid-animation; the outer aside just animates its
 * width. `inert` keeps the (still-mounted) controls out of the tab order and
 * out of screen readers while the panel is closed.
 */
const WIDTH = 336;

export default function Sidebar() {
  const open = useEditorStore((s) => s.mediaPanelOpen);

  return (
    <aside
      aria-label="Media library"
      aria-hidden={!open}
      inert={!open}
      className={[
        "relative h-full min-h-0 shrink-0 overflow-hidden border-r border-line-subtle bg-surface-1",
        "transition-[width,border-color] duration-(--dur-2) ease-out",
        open ? "w-[336px]" : "w-0 border-r-0",
      ].join(" ")}
    >
      <div
        className="h-full overflow-y-auto overflow-x-hidden px-4 py-4"
        style={{ width: WIDTH }}
      >
        <MediaPanel />
      </div>
    </aside>
  );
}
