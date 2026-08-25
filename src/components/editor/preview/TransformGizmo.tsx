"use client";

import { useMemo, useRef, useState } from "react";
import { useEditorStore } from "@/lib/stores/editorStore";
import type { ClipTransform } from "@/lib/editor/model/types";
import { findClip } from "@/lib/editor/timeline/TimelineEngine";
import { cx } from "@/components/ui";

/**
 * TransformGizmo — on-canvas direct manipulation for visual overlay clips
 * (video / image PiP layers).
 *
 * Selecting an asset clip on a video lane draws its composited bounds over
 * the preview: drag the body to move, drag a corner handle to scale
 * (aspect-locked, matching the compositor's uniform scaleX/scaleY).
 *
 * The rect math MUST mirror Compositor.drawImageCover + applyClipTransform:
 *   cover-fit around the canvas center → translate(x·W, y·H) → rotate → scale.
 * If the compositor changes, this changes with it.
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
  const playheadUs = useEditorStore((s) => s.playheadUs);
  const isPlaying = useEditorStore((s) => s.isPlaying);
  const selectedClipId = useEditorStore((s) => s.selectedClipId);
  const [dragging, setDragging] = useState(false);

  const gizmo = useMemo(() => {
    if (!stage || isPlaying || !selectedClipId) return null;
    const found = findClip(project, selectedClipId);
    if (!found) return null;
    const { clip, track } = found;
    // Gizmo applies to visual asset clips on media lanes only — captions and
    // text overlays position through their own panel controls.
    if (track.type !== "video" || track.hidden || !clip.assetId) return null;
    if (
      playheadUs < clip.startUs ||
      playheadUs >= clip.startUs + clip.durationUs
    ) {
      return null; // clip not under the playhead — nothing visible to grab
    }
    const asset = project.mediaAssets.find((a) => a.id === clip.assetId);
    const bw = asset?.metadata.width;
    const bh = asset?.metadata.height;
    if (!bw || !bh) return null;

    const { width: W, height: H } = project.canvas;
    const t: ClipTransform = { ...{ x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0, opacity: 1 }, ...clip.transform };

    // Compositor geometry, in canvas units → stage px.
    const coverScale = Math.max(W / bw, H / bh);
    const scale = stage.width / W; // stage px per canvas px (aspect-locked)
    const dispW = bw * coverScale * t.scaleX * scale;
    const dispH = bh * coverScale * t.scaleY * scale;
    const cxPx = (W / 2 + t.x * W) * scale;
    const cyPx = (H / 2 + t.y * H) * scale;

    return {
      clipId: clip.id,
      transform: t,
      left: cxPx - dispW / 2,
      top: cyPx - dispH / 2,
      width: dispW,
      height: dispH,
      rotation: t.rotation,
      centerX: cxPx,
      centerY: cyPx,
    };
  }, [project, playheadUs, isPlaying, selectedClipId, stage]);

  const rafRef = useRef(0);
  const commit = (clipId: string, patch: Partial<ClipTransform>) => {
    cancelAnimationFrame(rafRef.current);
    rafRef.current = requestAnimationFrame(() => {
      useEditorStore.getState().updateClipTransform(clipId, patch);
    });
  };

  if (!gizmo) return null;

  const beginMove = (e: React.PointerEvent) => {
    e.stopPropagation();
    e.preventDefault();
    const startX = e.clientX;
    const startY = e.clientY;
    const origX = gizmo.transform.x;
    const origY = gizmo.transform.y;
    const clipId = gizmo.clipId;
    setDragging(true);

    const onMove = (ev: PointerEvent) => {
      const dx = (ev.clientX - startX) / stage!.width;
      const dy = (ev.clientY - startY) / stage!.height;
      commit(clipId, {
        x: clamp(origX + dx, -1.5, 1.5),
        y: clamp(origY + dy, -1.5, 1.5),
      });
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
    const origScaleX = gizmo.transform.scaleX;
    const origScaleY = gizmo.transform.scaleY;
    setDragging(true);

    const onMove = (ev: PointerEvent) => {
      // Aspect-locked: corners drive scaleX and scaleY together, matching the
      // compositor's single drawImageCover fit.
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
          boxShadow: "0 0 0 1.5px var(--accent), 0 0 0 1px rgba(0,0,0,0.6)",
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
