"use client";

import { useMemo, useRef, useState } from "react";
import { useEditorStore } from "@/lib/stores/editorStore";
import { DEFAULT_TRANSFORM, type ClipTransform } from "@/lib/editor/model/types";
import { findClip, getActiveClips } from "@/lib/editor/timeline/TimelineEngine";
import { getClipStageRect, type StageSize } from "@/lib/render/previewGeometry";
import { cx } from "@/components/ui";

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));
const CORNERS = [["nw", "-top-1.5 -left-1.5 cursor-nwse-resize"], ["ne", "-top-1.5 -right-1.5 cursor-nesw-resize"], ["sw", "-bottom-1.5 -left-1.5 cursor-nesw-resize"], ["se", "-bottom-1.5 -right-1.5 cursor-nwse-resize"]] as const;

export default function TransformGizmo({ stage }: { stage: StageSize | null }) {
  const project = useEditorStore((s) => s.project);
  const playheadUs = useEditorStore((s) => (s.isPlaying ? -1 : s.playheadUs));
  const isPlaying = useEditorStore((s) => s.isPlaying);
  const selectedClipId = useEditorStore((s) => s.selectedClipId);
  const selectedClipIds = useEditorStore((s) => s.selectedClipIds);
  const [dragging, setDragging] = useState(false);
  const rafRef = useRef(0);

  const gizmo = useMemo(() => {
    if (!stage || isPlaying || !selectedClipId) return null;
    const f = findClip(project, selectedClipId);
    if (!f || f.track.type !== "video" || f.track.hidden || f.track.locked || !f.clip.assetId) return null;
    if (playheadUs < f.clip.startUs || playheadUs >= f.clip.startUs + f.clip.durationUs) return null;
    return getClipStageRect(f.clip, project, stage);
  }, [project, playheadUs, isPlaying, selectedClipId, stage]);

  if (!gizmo || !stage) return null;

  const schedule = (fn: () => void) => { cancelAnimationFrame(rafRef.current); rafRef.current = requestAnimationFrame(fn); };
  const trackPointer = (onMove: (ev: PointerEvent) => void) => {
    setDragging(true);
    const up = () => { window.removeEventListener("pointermove", onMove); window.removeEventListener("pointerup", up); window.removeEventListener("pointercancel", up); setDragging(false); };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  };

  const beginMove = (e: React.PointerEvent) => {
    e.stopPropagation(); e.preventDefault();
    const { clientX: sx, clientY: sy } = e;
    const store = useEditorStore.getState();
    const idSet = new Set(selectedClipIds);
    const groupIds = selectedClipIds.length > 1
      ? getActiveClips(project, playheadUs, ["video"]).filter((i) => idSet.has(i.clip.id) && i.clip.assetId && !i.track.hidden && !i.track.locked).map((i) => i.clip.id)
      : [gizmo.clipId];
    const origins = new Map<string, ClipTransform>(
      groupIds.map((id) => [id, { ...DEFAULT_TRANSFORM, ...findClip(store.project, id)?.clip.transform }]),
    );
    trackPointer((ev) => {
      const dx = (ev.clientX - sx) / stage.width, dy = (ev.clientY - sy) / stage.height;
      schedule(() => {
        if (groupIds.length > 1) {
          useEditorStore.getState().updateClipTransformsBatch(groupIds.map((id) => {
            const o = origins.get(id)!;
            return { clipId: id, patch: { x: clamp(o.x + dx, -1.5, 1.5), y: clamp(o.y + dy, -1.5, 1.5) } };
          }));
        } else {
          const o = origins.get(gizmo.clipId)!;
          useEditorStore.getState().updateClipTransform(gizmo.clipId, { x: clamp(o.x + dx, -1.5, 1.5), y: clamp(o.y + dy, -1.5, 1.5) });
        }
      });
    });
  };

  const beginScale = (e: React.PointerEvent) => {
    e.stopPropagation(); e.preventDefault();
    const origDist = Math.max(4, Math.hypot(e.clientX - gizmo.centerX, e.clientY - gizmo.centerY));
    const t = { ...DEFAULT_TRANSFORM, ...findClip(useEditorStore.getState().project, gizmo.clipId)?.clip.transform };
    trackPointer((ev) => {
      const factor = Math.hypot(ev.clientX - gizmo.centerX, ev.clientY - gizmo.centerY) / origDist;
      const s = clamp(t.scaleX * factor, 0.05, 8);
      schedule(() => useEditorStore.getState().updateClipTransform(gizmo.clipId, { scaleX: s, scaleY: t.scaleY * (s / t.scaleX) }));
    });
  };

  return (
    <div className="pointer-events-none absolute inset-0">
      <div
        className={cx("pointer-events-auto absolute cursor-move touch-none", dragging && "cursor-grabbing")}
        style={{ left: gizmo.left, top: gizmo.top, width: gizmo.width, height: gizmo.height, transform: `rotate(${gizmo.rotation}deg)`, boxShadow: "0 0 0 1.5px var(--cobalt), 0 0 0 1px rgba(0,0,0,0.6)", borderRadius: 2 }}
        onPointerDown={beginMove}
        data-testid="transform-gizmo"
      >
        {CORNERS.map(([corner, pos]) => (
          <span key={corner} onPointerDown={beginScale} className={cx("pointer-events-auto absolute rounded-[2px] border border-black/50 bg-white shadow-e1", pos)} style={{ width: 12, height: 12 }} data-handle={corner} />
        ))}
      </div>
    </div>
  );
}
