import { useEditorStore } from "@/lib/stores/editorStore";
import { selectionWorkspace } from "@/lib/stores/workspace";
import type { WorkspaceTool } from "@/lib/stores/workspace";
import { findClip } from "@/lib/editor/timeline/TimelineEngine";
import { IconFilm, IconType, IconMusic } from "@/components/icons";
import { Button, cx } from "@/components/ui";
import MediaPanel from "./panels/MediaPanel";
import TextPanel from "./panels/TextPanel";
import CaptionSection from "./panels/CaptionPanel";
import InspectorContent from "./InspectorContent";
import { MobileAspectPanel, MobileFilterPanel, MobileTimingPanel, MobileVolumePanel } from "./mobile/MobilePanels";

export const WORKSPACE_TOOLS = [
  { value: "media", label: "Media", Icon: IconFilm },
  { value: "text", label: "Text", Icon: IconType },
  { value: "music", label: "Music", Icon: IconMusic },
] as const;

/**
 * The one tool row. On mobile it is also the ONLY navigation row: the dock
 * below the scrubber carries clip actions only, never a second set of tools.
 */
export function ToolNavigation({ mobile = false }: { mobile?: boolean }) {
  const active = useEditorStore((s) => s.activeTool);
  const workspaceOpen = useEditorStore((s) => s.workspaceOpen);
  const setTool = useEditorStore((s) => s.setActiveTool);
  const setWorkspaceOpen = useEditorStore((s) => s.setWorkspaceOpen);
  const sheet = useEditorStore((s) => s.mobileSheetPanel);
  const openSheet = useEditorStore((s) => s.openMobileSheet);
  const closeSheet = useEditorStore((s) => s.closeMobileSheet);

  return (
    <nav
      aria-label="Editor tools"
      className={cx(
        "flex shrink-0 gap-1 bg-surface-1",
        mobile
          ? "pb-safe justify-around border-t border-line-subtle p-1"
          : "w-[62px] flex-col items-center overflow-y-auto border-r border-line-subtle px-1.5 py-2.5",
      )}
    >
      {WORKSPACE_TOOLS.map(({ value, label, Icon }) => {
        // On mobile `activeTool` outlives the sheet; on desktop lit means the
        // tool is active AND its drawer is open.
        const on = mobile
          ? sheet === "workspace" && active === value
          : workspaceOpen && active === value;
        return (
          <button
            key={value}
            type="button"
            aria-pressed={on}
            onClick={() => {
              if (mobile) {
                if (on) closeSheet();
                else openSheet(value);
              } else if (on) {
                setWorkspaceOpen(false);
              } else {
                setTool(value);
              }
            }}
            className={cx(
              "group relative flex min-h-11 w-full cursor-pointer flex-col items-center justify-center gap-1 rounded-lg px-1 py-2 text-[11px] font-medium transition-colors duration-(--dur-1) focus-visible:outline-2 focus-visible:outline-primary",
              on
                ? "bg-primary-soft text-primary"
                : "text-ink-muted hover:bg-surface-2 hover:text-ink",
            )}
          >
            {!mobile && on && (
              <span
                aria-hidden
                className="absolute left-0 top-2.5 bottom-2.5 w-[2.5px] rounded-r-full bg-primary"
              />
            )}
            <Icon size={18} />
            <span className="leading-none">{label}</span>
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
    text: (
      <div className="space-y-6">
        <TextPanel kind={textKind} onKindChange={setTextKind} />
        <CaptionSection />
      </div>
    ),
    music: <MediaPanel mode="music" />,
  };

  return (
    <div className="flex h-full min-h-0 flex-col text-sm">
      {/* On wide desktop (`lg:`), the dedicated right-hand InspectorSidebar owns
          clip inspection so the left drawer stays calm and focused on creation.
          Below `lg:`, keep the inline selection shortcut & inspector reachable. */}
      {selected && (
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-line-subtle bg-surface-2/60 px-3.5 py-2.5 text-xs lg:hidden">
          <p className="min-w-0 truncate text-ink-muted">
            <span className="text-ink-faint">Selected: </span>
            <span className="font-medium text-ink">
              {selected.clip.overlay?.text ??
                selected.clip.caption?.text ??
                project.mediaAssets.find((a) => a.id === selected.clip.assetId)?.name ??
                selected.track.name}
            </span>
          </p>
          {target && (target !== active || utility) && (
            <Button
              size="sm"
              className="shrink-0"
              onClick={() => (mobile ? openSheet(target) : setTool(target))}
            >
              Edit {WORKSPACE_TOOLS.find((t) => t.value === target)?.label}
            </Button>
          )}
        </div>
      )}

      {WORKSPACE_TOOLS.map(({ value }) => (
        <div
          key={value}
          hidden={!!utility || value !== active}
          inert={!!utility || value !== active}
          className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-3.5"
        >
          {target === value && ["media", "music"].includes(value) && (
            <div className="mb-4 lg:hidden">
              <InspectorContent />
            </div>
          )}
          {content[value]}
        </div>
      ))}

      {utility && (
        <div className="min-h-0 flex-1 overflow-y-auto p-3.5">
          {utility === "filters" && <MobileFilterPanel />}
          {utility === "volume" && <MobileVolumePanel />}
          {utility === "timing" && <MobileTimingPanel />}
          {utility === "aspect" && <MobileAspectPanel />}
        </div>
      )}
    </div>
  );
}
