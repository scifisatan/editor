"use client";

import { useEffect, useRef } from "react";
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
  desktop = false,
  onClose,
  title,
  headerContent,
  children,
}: {
  open: boolean;
  desktop?: boolean;
  onClose: () => void;
  title: string;
  headerContent?: React.ReactNode;
  children: React.ReactNode;
}) {
  const sheetRef = useRef<HTMLElement>(null);
  // The sheet owns keyboard focus while open; hidden workspaces remain inert.
  useEffect(() => {
    if (!open || desktop) return;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const sheet = sheetRef.current;
    sheet?.querySelector<HTMLButtonElement>("button")?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      }
      if (event.key !== "Tab" || !sheet) return;
      const controls = [...sheet.querySelectorAll<HTMLElement>('button, input, textarea, select, summary, a[href], [tabindex="0"]')]
        .filter((element) => !element.closest("[hidden], [inert]") && !element.hasAttribute("disabled") && element.getClientRects().length > 0);
      const first = controls[0];
      const last = controls.at(-1);
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last?.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first?.focus();
      }
    };
    sheet?.addEventListener("keydown", onKey);
    return () => {
      sheet?.removeEventListener("keydown", onKey);
      if (previous?.isConnected) previous.focus();
    };
  }, [open, desktop, onClose]);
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
      className={cx(
        desktop
          ? "relative h-full min-h-0 shrink-0 overflow-hidden border-r border-line-subtle bg-surface-1 transition-[width] duration-(--dur-2) ease-out"
          : "fixed inset-0 z-40",
        desktop && (open ? "w-[308px]" : "w-0 border-r-0"),
        !open && "pointer-events-none",
      )}
      aria-hidden={!open}
      inert={!open}
    >
      {/* Backdrop. Fades under the sheet; tap-through to close. */}
      <div
        hidden={desktop}
        onClick={onClose}
        className={cx(
          "absolute inset-0 bg-black/60 backdrop-blur-[2px]",
          "transition-opacity duration-(--dur-2)",
          open ? "opacity-100" : "opacity-0",
        )}
      />

      <section
        ref={sheetRef}
        role={desktop ? "region" : "dialog"}
        aria-modal={desktop ? undefined : true}
        aria-label={title}
        className={cx(
          desktop ? "flex h-full w-[308px] flex-col" : "absolute inset-x-0 bottom-0 flex h-[62dvh] max-h-[76dvh] flex-col",
          !desktop && "rounded-t-2xl border-t border-line bg-surface-1 shadow-e3 edge-light",
          "transition-transform duration-(--dur-3) ease-out",
          desktop || open ? "translate-y-0" : "translate-y-full",
        )}
      >
        {/* Grip — drag handle for dismiss gesture. */}
        <div
          hidden={desktop}
          className={cx(desktop && "!hidden", "flex cursor-grab items-center justify-center py-2 active:cursor-grabbing")}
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

        <header
          className={cx(
            "flex h-11 shrink-0 items-center border-b border-line-subtle",
            desktop && headerContent ? "px-0" : "gap-2 px-3.5",
          )}
        >
          {headerContent ?? (
            <h2 className="flex-1 text-xs font-semibold tracking-[-0.01em] text-ink">
              {title}
            </h2>
          )}
          {!desktop && (
            <IconButton
              label="Close"
              icon={<IconClose size={15} />}
              onClick={onClose}
              size="sm"
            />
          )}
        </header>

        <div className="pb-safe min-h-0 flex-1 overflow-hidden">
          {children}
        </div>
      </section>
    </div>
  );
}