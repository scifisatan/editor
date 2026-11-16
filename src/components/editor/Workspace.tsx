import { useEditorStore } from "@/lib/stores/editorStore";
import { selectionWorkspace } from "@/lib/stores/workspace";
import type { WorkspaceTool } from "@/lib/stores/workspace";
import { findClip } from "@/lib/editor/timeline/TimelineEngine";
import { IconFilm, IconType, IconCaptions, IconLayers, IconMusic } from "@/components/icons";
import { Button, cx } from "@/components/ui";
import MediaPanel from "./panels/MediaPanel";
import TextPanel from "./panels/TextPanel";
import CaptionPanel from "./panels/CaptionPanel";
import InspectorContent from "./InspectorContent";
import { MobileAspectPanel, MobileFilterPanel, MobileTimingPanel, MobileVolumePanel } from "./mobile/MobilePanels";

export const WORKSPACE_TOOLS = [
  { value: "media", label: "Media", Icon: IconFilm },
  { value: "text", label: "Text", Icon: IconType },
  { value: "captions", label: "Captions", Icon: IconCaptions },
  { value: "overlays", label: "Overlays", Icon: IconLayers },
  { value: "music", label: "Music", Icon: IconMusic },
] as const;

/**
 * The one tool row. On mobile it is also the ONLY navigation row: the dock
 * below the scrubber carries clip actions only, never a second set of tools.
 */
export function ToolNavigation({ mobile = false }: { mobile?: boolean }) {
  const active = useEditorStore((s) => s.activeTool);
  const setTool = useEditorStore((s) => s.setActiveTool);
  const sheet = useEditorStore((s) => s.mobileSheetPanel);
  const openSheet = useEditorStore((s) => s.openMobileSheet);
  const closeSheet = useEditorStore((s) => s.closeMobileSheet);
  return (
    <nav aria-label="Editor tools" className={cx("flex shrink-0 gap-1 bg-surface-1 p-1", mobile ? "pb-safe justify-around border-t border-line-subtle" : "w-20 flex-col border-r border-line-subtle py-3")}>
      {WORKSPACE_TOOLS.map(({ value, label, Icon }) => {
        // On mobile `activeTool` outlives the sheet, so highlighting it alone
        // lit up a tool whose panel was closed. Lit means "open right now".
        const on = mobile ? sheet === "workspace" && active === value : active === value;
        return (
          <button key={value} aria-pressed={on} onClick={() => mobile ? (on ? closeSheet() : openSheet(value)) : setTool(value)}
            className={cx("flex min-h-11 min-w-11 flex-col items-center justify-center gap-1 rounded-lg px-1 py-2 text-xs focus-visible:outline-2 focus-visible:outline-primary", on ? "bg-primary-soft text-primary" : "text-ink-muted hover:bg-surface-2 hover:text-ink")}>
            <Icon size={18} />{label}
          </button>
        );
      })}
    </nav>
  );
}

/** Mounted once across layout changes; hidden panels retain drafts and scroll. */
export default function Workspace({ mobile }: { mobile: boolean }) {
  const active = useEditorStore((s) => s.activeTool);
  const textKind = useEditorStore((s) => s.textKind);
  const setTextKind = useEditorStore((s) => s.setTextKind);
  const sheet = useEditorStore((s) => s.mobileSheetPanel);
  const project = useEditorStore((s) => s.project);
  const selectedId = useEditorStore((s) => s.selectedClipId);
  const setTool = useEditorStore((s) => s.setActiveTool);
  const openSheet = useEditorStore((s) => s.openMobileSheet);
  const target = selectionWorkspace(project, selectedId);
  const selected = selectedId ? findClip(project, selectedId) : null;
  const utility = mobile && sheet !== null && sheet !== "workspace" ? sheet : null;
  const content: Record<WorkspaceTool, React.ReactNode> = {
    media: <MediaPanel />,
    text: <TextPanel kind={textKind} onKindChange={setTextKind} />,
    captions: <CaptionPanel />,
    overlays: <MediaPanel mode="overlays" />,
    music: <MediaPanel mode="music" />,
  };
  return (
    <div className="flex h-full min-h-0 flex-col text-sm">
      {selected && (
        <div className="shrink-0 border-b border-line-subtle p-3 text-xs">
          <p className="truncate text-ink-muted">Selected: {selected.clip.overlay?.text ?? selected.clip.caption?.text ?? project.mediaAssets.find((a) => a.id === selected.clip.assetId)?.name ?? selected.track.name}</p>
          {target && (target !== active || utility) && (
            <Button size="sm" onClick={() => mobile ? openSheet(target) : setTool(target)}>
              Edit {WORKSPACE_TOOLS.find((t) => t.value === target)?.label}
            </Button>
          )}
        </div>
      )}
      {WORKSPACE_TOOLS.map(({ value }) => (
        <div key={value} hidden={!!utility || value !== active} inert={!!utility || value !== active} className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-4">
          {target === value && ["media", "overlays", "music"].includes(value) && <div className="mb-4"><InspectorContent /></div>}
          {content[value]}
        </div>
      ))}
      {utility && <div className="min-h-0 flex-1 overflow-y-auto p-4">
        {utility === "filters" && <MobileFilterPanel />}
        {utility === "volume" && <MobileVolumePanel />}
        {utility === "timing" && <MobileTimingPanel />}
        {utility === "aspect" && <MobileAspectPanel />}
      </div>}
    </div>
  );
}
