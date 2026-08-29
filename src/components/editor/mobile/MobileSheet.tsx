"use client";

import { useRef } from "react";
import { cx, IconButton } from "@/components/ui";
import { IconClose } from "@/components/icons";

/**
 * Mobile bottom sheet.
 *
 * The mobile replacement for the desktop side panels: Media, Captions, Hooks,
 * CTA and clip actions all live here, one sheet at a time. Mounts always (so
 * panel state survives open/close) and uses `inert` while hidden — the same
 * pattern as the desktop Sidebar — plus `pointer-events-none` so the closed
 * sheet can never eat a tap meant for the preview.
 *
 * The grip bar drives a pointer-based drag-to-dismiss: dragging down past 30%
 * of the sheet height (or flicking with enough velocity) closes it; otherwise
 * it snaps back. The drag temporarily overrides the CSS transition with a
 * live translateY driven by the pointer delta.
 */

const DISMISS_THRESHOLD = 0.3; // 30% of sheet height
const VELOCITY_THRESHOLD = 0.4; // px/ms

export default function MobileSheet({
  open,
  onClose,
  title,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: React.ReactNode;
}) {
  const sheetRef = useRef<HTMLElement>(null);
  const dragState = useRef<{
    startY: number;
    startTime: number;
    currentY: number;
  } | null>(null);

  const onGripPointerDown = (e: React.PointerEvent) => {
    const el = sheetRef.current;
    if (!el) return;
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    // Disable the CSS transition while dragging so translateY is immediate.
    el.style.transition = "none";
    dragState.current = {
      startY: e.clientY,
      startTime: Date.now(),
      currentY: e.clientY,
    };
  };

  const onGripPointerMove = (e: React.PointerEvent) => {
    const drag = dragState.current;
    const el = sheetRef.current;
    if (!drag || !el) return;
    drag.currentY = e.clientY;
    // Only allow downward drag (positive delta).
    const dy = Math.max(0, e.clientY - drag.startY);
    el.style.transform = `translateY(${dy}px)`;
  };

  const onGripPointerUp = (e: React.PointerEvent) => {
    const drag = dragState.current;
    const el = sheetRef.current;
    dragState.current = null;
    if (!drag || !el) return;

    // Restore the CSS transition.
    el.style.transition = "";
    el.style.transform = "";

    const dy = Math.max(0, e.clientY - drag.startY);
    const elapsed = Date.now() - drag.startTime;
    const velocity = elapsed > 0 ? dy / elapsed : 0;
    const sheetH = el.offsetHeight;

    if (dy > sheetH * DISMISS_THRESHOLD || velocity > VELOCITY_THRESHOLD) {
      onClose();
    }
    // Otherwise the CSS transition snaps it back to translateY(0).
  };

  const onGripPointerCancel = () => {
    const el = sheetRef.current;
    dragState.current = null;
    if (el) {
      el.style.transition = "";
      el.style.transform = "";
    }
  };

  return (
    <div
      className={cx("fixed inset-0 z-40", !open && "pointer-events-none")}
      aria-hidden={!open}
      inert={!open}
    >
      {/* Backdrop. Fades under the sheet; tap-through to close. */}
      <div
        onClick={onClose}
        className={cx(
          "absolute inset-0 bg-black/60 backdrop-blur-[2px]",
          "transition-opacity duration-(--dur-2)",
          open ? "opacity-100" : "opacity-0",
        )}
      />

      <section
        ref={sheetRef}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={cx(
          "absolute inset-x-0 bottom-0 flex max-h-[76dvh] flex-col",
          "rounded-t-2xl border-t border-line bg-surface-1 shadow-e3 edge-light",
          "transition-transform duration-(--dur-3) ease-out",
          open ? "translate-y-0" : "translate-y-full",
        )}
      >
        {/* Grip — drag handle for dismiss gesture. */}
        <div
          className="flex cursor-grab items-center justify-center py-2 active:cursor-grabbing"
          style={{ touchAction: "none" }}
          onPointerDown={onGripPointerDown}
          onPointerMove={onGripPointerMove}
          onPointerUp={onGripPointerUp}
          onPointerCancel={onGripPointerCancel}
        >
          <span
            aria-hidden
            className="h-1 w-9 rounded-full bg-line-strong"
          />
        </div>

        <header className="flex shrink-0 items-center gap-2 border-b border-line-subtle px-3 pb-2.5 pl-4">
          <h2 className="flex-1 text-[13px] font-semibold tracking-[-0.01em] text-ink">
            {title}
          </h2>
          <IconButton
            label="Close"
            icon={<IconClose size={16} />}
            onClick={onClose}
            size="sm"
          />
        </header>

        <div className="pb-safe min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-3.5">
          {children}
        </div>
      </section>
    </div>
  );
}