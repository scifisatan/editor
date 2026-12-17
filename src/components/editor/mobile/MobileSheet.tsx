"use client";

import { useEffect, useRef } from "react";
import { cx, IconButton } from "@/components/ui";
import { IconClose } from "@/components/icons";

export default function MobileSheet({
  open, desktop = false, onClose, title, children,
}: { open: boolean; desktop?: boolean; onClose: () => void; title: string; children: React.ReactNode }) {
  const sheetRef = useRef<HTMLElement>(null);
  const drag = useRef<{ startY: number; startTime: number } | null>(null);

  useEffect(() => {
    if (!open || desktop) return;
    const prev = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const sheet = sheetRef.current;
    sheet?.querySelector<HTMLButtonElement>("button")?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.preventDefault(); onClose(); return; }
      if (e.key !== "Tab" || !sheet) return;
      const els = [...sheet.querySelectorAll<HTMLElement>('button, input, textarea, select, summary, a[href], [tabindex="0"]')]
        .filter((el) => !el.closest("[hidden], [inert]") && !el.hasAttribute("disabled") && el.getClientRects().length > 0);
      if (e.shiftKey && document.activeElement === els[0]) { e.preventDefault(); els.at(-1)?.focus(); }
      else if (!e.shiftKey && document.activeElement === els.at(-1)) { e.preventDefault(); els[0]?.focus(); }
    };
    sheet?.addEventListener("keydown", onKey);
    return () => { sheet?.removeEventListener("keydown", onKey); if (prev?.isConnected) prev.focus(); };
  }, [open, desktop, onClose]);

  const resetDrag = (el: HTMLElement | null) => { drag.current = null; if (el) { el.style.transition = ""; el.style.transform = ""; } };

  return (
    <div
      className={cx(desktop ? "relative h-full min-h-0 shrink-0 overflow-hidden border-r border-line-subtle bg-surface-1" : "fixed inset-0 z-40", desktop && (open ? "w-[300px]" : "w-0 border-r-0"), !open && "pointer-events-none")}
      aria-hidden={!open} inert={!open}
    >
      <div hidden={desktop} onClick={onClose} className={cx("absolute inset-0 bg-black/60 backdrop-blur-[2px] transition-opacity duration-(--dur-2)", open ? "opacity-100" : "opacity-0")} />
      <section
        ref={sheetRef}
        role={desktop ? "region" : "dialog"}
        aria-modal={desktop ? undefined : true}
        aria-label={title}
        className={cx(
          desktop ? "flex h-full w-[300px] flex-col" : "absolute inset-x-0 bottom-0 flex h-[62dvh] max-h-[76dvh] flex-col rounded-t-2xl border-t border-line bg-surface-1 shadow-e3 edge-light",
          "transition-transform duration-(--dur-3) ease-out",
          desktop || open ? "translate-y-0" : "translate-y-full",
        )}
      >
        <div
          hidden={desktop}
          className={cx(desktop && "!hidden", "flex cursor-grab items-center justify-center py-2 active:cursor-grabbing")}
          style={{ touchAction: "none" }}
          onPointerDown={(e) => {
            const el = sheetRef.current;
            if (!el) return;
            (e.target as HTMLElement).setPointerCapture(e.pointerId);
            el.style.transition = "none";
            drag.current = { startY: e.clientY, startTime: Date.now() };
          }}
          onPointerMove={(e) => {
            if (!drag.current || !sheetRef.current) return;
            sheetRef.current.style.transform = `translateY(${Math.max(0, e.clientY - drag.current.startY)}px)`;
          }}
          onPointerUp={(e) => {
            const d = drag.current, el = sheetRef.current;
            resetDrag(el);
            if (!d || !el) return;
            const dy = Math.max(0, e.clientY - d.startY);
            const dt = Date.now() - d.startTime;
            if (dy > el.offsetHeight * 0.3 || (dt > 0 && dy / dt > 0.4)) onClose();
          }}
          onPointerCancel={() => resetDrag(sheetRef.current)}
        >
          <span aria-hidden className="h-1 w-9 rounded-full bg-line-strong" />
        </div>
        <header className="flex shrink-0 items-center gap-2 border-b border-line-subtle px-3 py-2.5 pl-4">
          <h2 className="flex-1 text-[13px] font-semibold tracking-[-0.01em] text-ink">{title}</h2>
          <IconButton label="Close" icon={<IconClose size={16} />} onClick={onClose} size="sm" />
        </header>
        <div className="pb-safe min-h-0 flex-1 overflow-hidden">{children}</div>
      </section>
    </div>
  );
}
