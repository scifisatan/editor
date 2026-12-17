import { useCallback } from "react";
import { useEditorStore } from "@/lib/stores/editorStore";
import MobileSheet from "./mobile/MobileSheet";
import Workspace, { WORKSPACE_TOOLS } from "./Workspace";
import { cx } from "@/components/ui";

/**
 * Left creation shelf (desktop) and bottom sheet (mobile).
 *
 * Desktop uses flush underline tabs (`Media · Text · Music`) with no duplicate
 * close button — the header's Panel-Left toggle is the single collapse control.
 */
export default function Sidebar({ mobile }: { mobile: boolean }) {
  const open = useEditorStore((s) => s.workspaceOpen);
  const tool = useEditorStore((s) => s.activeTool);
  const setTool = useEditorStore((s) => s.setActiveTool);
  const sheet = useEditorStore((s) => s.mobileSheetPanel);
  const closeSheet = useEditorStore((s) => s.closeMobileSheet);
  const setOpen = useEditorStore((s) => s.setWorkspaceOpen);
  const projectId = useEditorStore((s) => s.project.id);

  const close = useCallback(() => {
    if (mobile) closeSheet();
    else setOpen(false);
  }, [mobile, closeSheet, setOpen]);

  const title =
    mobile && sheet && sheet !== "workspace"
      ? {
          filters: "Filters",
          volume: "Volume & audio",
          timing: "Clip timing",
          aspect: "Canvas aspect ratio",
        }[sheet]
      : WORKSPACE_TOOLS.find((t) => t.value === tool)!.label;

  const desktopHeader = !mobile ? (
    <nav
      aria-label="Editor tools"
      role="tablist"
      className="grid h-full w-full grid-cols-3"
    >
      {WORKSPACE_TOOLS.map(({ value, label, Icon }) => {
        const active = tool === value;
        return (
          <button
            key={value}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => setTool(value)}
            className={cx(
              "relative flex h-full cursor-pointer items-center justify-center gap-1.5 text-xs font-medium transition-colors duration-(--dur-1)",
              active
                ? "text-ink"
                : "text-ink-muted hover:text-ink",
            )}
          >
            <Icon size={13} className={active ? "text-primary" : "text-ink-faint"} />
            <span>{label}</span>
            {active && (
              <span
                aria-hidden
                className="pointer-events-none absolute inset-x-3 bottom-0 h-[2px] rounded-t-full bg-primary"
              />
            )}
          </button>
        );
      })}
    </nav>
  ) : undefined;

  return (
    <MobileSheet
      desktop={!mobile}
      open={mobile ? sheet !== null : open}
      onClose={close}
      title={title}
      headerContent={desktopHeader}
    >
      <Workspace key={projectId} mobile={mobile} />
    </MobileSheet>
  );
}
