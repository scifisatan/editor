import { useCallback } from "react";
import { useEditorStore } from "@/lib/stores/editorStore";
import MobileSheet from "./mobile/MobileSheet";
import Workspace, { ToolNavigation, WORKSPACE_TOOLS } from "./Workspace";

export default function Sidebar({ mobile }: { mobile: boolean }) {
  const open = useEditorStore((s) => s.workspaceOpen);
  const tool = useEditorStore((s) => s.activeTool);
  const sheet = useEditorStore((s) => s.mobileSheetPanel);
  const closeSheet = useEditorStore((s) => s.closeMobileSheet);
  const setOpen = useEditorStore((s) => s.setWorkspaceOpen);
  const projectId = useEditorStore((s) => s.project.id);
  const close = useCallback(() => {
    if (mobile) closeSheet();
    else {
      setOpen(false);
      document.querySelector<HTMLButtonElement>('nav[aria-label="Editor tools"] button[aria-pressed="true"]')?.focus();
    }
  }, [mobile, closeSheet, setOpen]);
  const title = mobile && sheet && sheet !== "workspace"
    ? { filters: "Filters", volume: "Volume & audio", timing: "Clip timing", aspect: "Canvas aspect ratio" }[sheet]
    : WORKSPACE_TOOLS.find((t) => t.value === tool)!.label;
  return (
    <>
      {!mobile && <ToolNavigation />}
      <MobileSheet desktop={!mobile} open={mobile ? sheet !== null : open}
        onClose={close} title={title}>
        <Workspace key={projectId} mobile={mobile} />
      </MobileSheet>
    </>
  );
}
