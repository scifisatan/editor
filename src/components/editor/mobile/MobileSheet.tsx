"use client";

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
 * The slide uses a transform transition rather than an entrance animation so
 * a drag-to-close can later drive the same property continuously.
 */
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
        {/* Grip — decorative affordance for the future drag-to-close. */}
        <span
          aria-hidden
          className="absolute left-1/2 top-2 h-1 w-9 -translate-x-1/2 rounded-full bg-line-strong"
        />

        <header className="flex shrink-0 items-center gap-2 border-b border-line-subtle px-3 pb-2.5 pl-4 pt-5">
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