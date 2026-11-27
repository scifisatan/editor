"use client";

import { useMemo, useRef, useState } from "react";
import { useEditorStore } from "@/lib/stores/editorStore";
import type { ClipTransform } from "@/lib/editor/model/types";
import { findClip, getActiveClips } from "@/lib/editor/timeline/TimelineEngine";
import { getClipStageRect } from "@/lib/render/previewGeometry";
import { cx } from "@/components/ui";

/**
 * TransformGizmo — on-canvas direct manipulation for visual overlay clips
 * (video / image PiP layers).
 *
 * Selecting an asset clip on a video lane draws its composited bounds over
 * the preview: drag the body to move, drag a corner handle to scale
 * (aspect-locked, matching the compositor's uniform scaleX/scaleY).
 *
 * Rect geometry comes from render/previewGeometry.getClipStageRect — the
 * single source of truth that mirrors Compositor.drawMediaLayer. Preview
 * click-to-select shares it, so the gizmo and hit-testing can never drift
 * apart.
 *
 * With multiple visual clips selected, dragging the body moves the whole
 * group by the same delta as ONE undoable command.
 */

interface StageSize {
  width: number;
  height: number;
}

const MIN_SCALE = 0.05;
const MAX_SCALE = 8;
const HANDLE = 12; // corner handle size, px

export default function TransformGizmo({ stage }: { stage: StageSize | null }) {
  const project = useEditorStore((s) => s.project);
  // The gizmo is hidden during playback, so freeze the playhead it sees while
  // playing — otherwise it re-renders every frame for nothing.
  const playheadUs = useEditorStore((s) => (s.isPlaying ? -1 : s.playheadUs));
  const isPlaying = useEditorStore((s) => s.isPlaying);
  const selectedClipId = useEditorStore((s) => s.selectedClipId);
  const selectedClipIds = useEditorStore((s) => s.selectedClipIds);
  const [dragging, setDragging] = useState(false);

  const gizmo = useMemo(() => {
    if (!stage || isPlaying || !selectedClipId) return null;
    const found = findClip(project, selectedClipId);
    if (!found) return null;
    const { clip, track } = found;
    // Gizmo applies to visual asset clips on media lanes only — captions and
    // text overlays position through their own panel controls. Locked lanes
    // get no gizmo at all: a handle that moves nothing is a lie.
    if (track.type !== "video" || track.hidden || track.locked || !clip.assetId) return null;
    if (
      playheadUs < clip.startUs ||
      playheadUs >= clip.startUs + clip.durationUs
    ) {
      return null; // clip not under the playhead — nothing visible to grab
    }
    return getClipStageRect(clip, project, stage);
  }, [project, playheadUs, isPlaying, selectedClipId, stage]);

  /**
   * Visual clips in the current selection that are under the playhead —
   * the set a group drag moves together. Computed at drag start.
   */
  const collectGroupDragTargets = (): string[] => {
    if (selectedClipIds.length <= 1) {
      return gizmo ? [gizmo.clipId] : [];
    }
    const idSet = new Set(selectedClipIds);
    return getActiveClips(project, playheadUs, ["video"])
      .filter(
        (item) =>
          idSet.has(item.clip.id) &&
          item.clip.assetId != null &&
          !item.track.hidden &&
          !item.track.locked,
      )
      .map((item) => item.clip.id);
  };

  const rafRef = useRef(0);
  const commit = (clipId: string, patch: Partial<ClipTransform>) => {
    cancelAnimationFrame(rafRef.current);
    rafRef.current = requestAnimationFrame(() => {
      useEditorStore.getState().updateClipTransform(clipId, patch);
    });
  };

  /** Group variant: one batched command for the whole drag gesture. */
  const commitGroup = (
    clipIds: string[],
    patchFor: (clipId: string) => Partial<ClipTransform>,
  ) => {
    cancelAnimationFrame(rafRef.current);
    rafRef.current = requestAnimationFrame(() => {
      useEditorStore
        .getState()
        .updateClipTransformsBatch(clipIds.map((clipId) => ({ clipId, patch: patchFor(clipId) })));
    });
  };

  if (!gizmo) return null;

  const beginMove = (e: React.PointerEvent) => {
    e.stopPropagation();
    e.preventDefault();
    const startX = e.clientX;
    const startY = e.clientY;
    const clipId = gizmo.clipId;
    const groupIds = collectGroupDragTargets();

    // Freeze each clip's origin transform at drag start — per-move reads of
    // the store would compound the delta every frame.
    const store = useEditorStore.getState();
    const origins = new Map<string, ClipTransform>();
    for (const id of groupIds) {
      const found = findClip(store.project, id);
      if (found) {
        origins.set(id, {
          ...{ x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0, opacity: 1 },
          ...found.clip.transform,
        });
      }
    }
    // The gizmo clip is always in groupIds, so its origin is always resolved.
    const single = origins.get(clipId)!;
    setDragging(true);

    const onMove = (ev: PointerEvent) => {
      const dx = (ev.clientX - startX) / stage!.width;
      const dy = (ev.clientY - startY) / stage!.height;
      if (groupIds.length > 1) {
        commitGroup(groupIds, (id) => {
          const o = origins.get(id);
          if (!o) return {};
          return {
            x: clamp(o.x + dx, -1.5, 1.5),
            y: clamp(o.y + dy, -1.5, 1.5),
          };
        });
      } else {
        commit(clipId, {
          x: clamp(single.x + dx, -1.5, 1.5),
          y: clamp(single.y + dy, -1.5, 1.5),
        });
      }
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      setDragging(false);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  const beginScale = (e: React.PointerEvent) => {
    e.stopPropagation();
    e.preventDefault();
    const clipId = gizmo.clipId;
    const centerX = gizmo.centerX;
    const centerY = gizmo.centerY;
    const origDist = Math.max(
      4,
      Math.hypot(e.clientX - centerX, e.clientY - centerY),
    );
    // Read the live transform at drag start — the rect only carries geometry.
    const found = findClip(useEditorStore.getState().project, clipId);
    const t = {
      ...{ x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0, opacity: 1 },
      ...found?.clip.transform,
    };
    const origScaleX = t.scaleX;
    const origScaleY = t.scaleY;
    setDragging(true);

    const onMove = (ev: PointerEvent) => {
      // Aspect-locked: corners drive scaleX and scaleY together, matching the
      // compositor's single cover-fit scale in drawMediaLayer.
      const factor = Math.hypot(ev.clientX - centerX, ev.clientY - centerY) / origDist;
      const s = clamp(origScaleX * factor, MIN_SCALE, MAX_SCALE);
      commit(clipId, { scaleX: s, scaleY: origScaleY * (s / origScaleX) });
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      setDragging(false);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  return (
    <div className="pointer-events-none absolute inset-0">
      {/* Bounds box */}
      <div
        className={cx(
          "pointer-events-auto absolute cursor-move",
          dragging && "cursor-grabbing",
        )}
        style={{
          left: gizmo.left,
          top: gizmo.top,
          width: gizmo.width,
          height: gizmo.height,
          transform: `rotate(${gizmo.rotation}deg)`,
          boxShadow: "0 0 0 1.5px var(--cobalt), 0 0 0 1px rgba(0,0,0,0.6)",
          borderRadius: 2,
        }}
        onPointerDown={beginMove}
        data-testid="transform-gizmo"
      >
        {/* Corner scale handles */}
        {([
          ["nw", "-top-1.5 -left-1.5 cursor-nwse-resize"],
          ["ne", "-top-1.5 -right-1.5 cursor-nesw-resize"],
          ["sw", "-bottom-1.5 -left-1.5 cursor-nesw-resize"],
          ["se", "-bottom-1.5 -right-1.5 cursor-nwse-resize"],
        ] as const).map(([corner, pos]) => (
          <span
            key={corner}
            onPointerDown={beginScale}
            className={cx(
              "pointer-events-auto absolute rounded-[2px] border border-black/50 bg-white shadow-e1",
              pos,
            )}
            style={{ width: HANDLE, height: HANDLE }}
            data-handle={corner}
          />
        ))}
      </div>
    </div>
  );
}

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}