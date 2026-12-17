"use client";

/* ============================================================== primitives ==
 * The editor's composite layer, built on the Coss component library
 * (https://coss.com/ui) — Base UI primitives styled through Reelcut's own
 * tokens rather than Coss's neutral defaults. Coss owns behaviour: focus
 * trapping, portalled positioning, keyboard interaction, ARIA wiring. This
 * file owns the editor-specific shapes Coss has no opinion about — panel
 * headers, section labels, colour wells, choice cards.
 *
 * Prefer these over raw Coss imports inside the editor so spacing, radii and
 * focus treatment stay identical across every panel.
 * ========================================================================== */

import { useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { IconChevronDown } from "@/components/icons";
import { Button as CossButton, type ButtonProps as CossButtonProps } from "./button";
import {
  Tooltip as TooltipRoot,
  TooltipPopup,
  TooltipProvider,
  TooltipTrigger,
} from "./tooltip";
import { Separator } from "./separator";
import { Kbd } from "./kbd";

export { TooltipProvider, Kbd, Separator };
export { ToastProvider, toastManager, anchoredToastManager } from "./toast";
export { Spinner } from "./spinner";
export { Skeleton } from "./skeleton";
export { Progress } from "./progress";
export {
  Dialog,
  DialogBackdrop,
  DialogClose,
  DialogDescription,
  DialogPopup,
  DialogTitle,
  DialogTrigger,
} from "./dialog";
export { Slider, SliderValue } from "./slider";

/** Retained so the ~20 existing `cx(...)` call sites keep working; `cn` also
 *  resolves Tailwind conflicts, which plain concatenation could not. */
export const cx = cn;
export { cn };

/* ------------------------------------------------------------------ tooltip */

/**
 * Wraps a control and reveals a label on hover or keyboard focus.
 *
 * Base UI portals the popup and positions it against the viewport, so a
 * tooltip on a control near the timeline's scroll edge is no longer clipped
 * by an ancestor's `overflow: hidden` the way the old CSS-only version was.
 */
export function Tooltip({
  label,
  side = "bottom",
  children,
  className,
}: {
  label: ReactNode;
  side?: "top" | "bottom" | "left" | "right";
  children: ReactNode;
  className?: string;
}) {
  if (!label) return <>{children}</>;
  return (
    <TooltipRoot>
      <TooltipTrigger
        className={cn("inline-flex", className)}
        render={<span />}
      >
        {children}
      </TooltipTrigger>
      <TooltipPopup side={side} sideOffset={6} className="max-w-64 font-medium">
        {label}
      </TooltipPopup>
    </TooltipRoot>
  );
}

/* ------------------------------------------------------------------- button */

type Variant = "primary" | "secondary" | "ghost" | "danger" | "brand";
type Size = "sm" | "md" | "lg";

/** Reelcut's role names, mapped onto Coss's variant vocabulary. */
const VARIANT_MAP: Record<Variant, CossButtonProps["variant"]> = {
  primary: "default",
  secondary: "outline",
  ghost: "ghost",
  danger: "destructive-outline",
  brand: "default",
};

const SIZE_MAP: Record<Size, CossButtonProps["size"]> = {
  sm: "sm",
  md: "default",
  lg: "lg",
};

export interface ButtonProps extends Omit<CossButtonProps, "variant" | "size"> {
  variant?: Variant;
  size?: Size;
  icon?: ReactNode;
  block?: boolean;
}

export function Button({
  variant = "secondary",
  size = "md",
  icon,
  block = false,
  className,
  children,
  ...rest
}: ButtonProps) {
  return (
    <CossButton
      variant={VARIANT_MAP[variant]}
      size={SIZE_MAP[size]}
      className={cn(
        "tracking-[-0.01em]",
        variant === "brand" && "brand-gradient border-transparent text-white shadow-e1",
        block && "w-full",
        className,
      )}
      {...rest}
    >
      {icon}
      {children}
    </CossButton>
  );
}

/* -------------------------------------------------------------- icon button */

export interface IconButtonProps
  extends Omit<CossButtonProps, "variant" | "size" | "children"> {
  label: string;
  icon: ReactNode;
  variant?: Variant;
  size?: Size;
  /** Toggle state. Omit entirely for buttons that are not toggles — passing
   *  `false` is what marks a control as a toggle that is currently OFF. */
  active?: boolean;
  tooltipSide?: "top" | "bottom" | "left" | "right";
}

/**
 * Square control whose only content is an icon. The visible label lives in the
 * tooltip and the accessible name in `aria-label`, so the two can never drift.
 */
export function IconButton({
  label,
  icon,
  variant = "ghost",
  size = "md",
  active,
  tooltipSide = "bottom",
  className,
  ...rest
}: IconButtonProps) {
  const iconSize =
    size === "sm" ? "icon-sm" : size === "lg" ? "icon-lg" : ("icon" as const);

  // The button *is* the tooltip trigger rather than sitting inside a wrapper
  // span, so `aria-describedby` points at the control itself and the hit area
  // is exactly the button.
  return (
    <TooltipRoot>
      <TooltipTrigger
        render={
          <CossButton
            aria-label={label}
            // Passed through as-is: `aria-pressed="false"` is what keeps an
            // off toggle recognisable AS a toggle. Collapsing it to undefined
            // made a switched-off control announce no state at all.
            aria-pressed={active}
            variant={active ? "secondary" : VARIANT_MAP[variant]}
            size={iconSize}
            className={cn(active && "text-primary", className)}
            {...rest}
          />
        }
      >
        {icon}
      </TooltipTrigger>
      <TooltipPopup side={tooltipSide} sideOffset={6} className="font-medium">
        {label}
      </TooltipPopup>
    </TooltipRoot>
  );
}

/* ---------------------------------------------------------------- segmented */

export interface SegmentOption<T extends string> {
  value: T;
  label: ReactNode;
  title?: string;
}

/**
 * Sliding segmented control. The active pill is a real element rather than a
 * background swap so it animates between positions — one of the few places in
 * the editor where movement earns its keep, because the pill's travel is what
 * communicates that these options are mutually exclusive.
 */
export function Segmented<T extends string>({
  options,
  value,
  onChange,
  size = "md",
  className,
  ariaLabel,
}: {
  options: Array<SegmentOption<T>>;
  value: T;
  onChange: (value: T) => void;
  size?: "sm" | "md";
  className?: string;
  ariaLabel?: string;
}) {
  const index = Math.max(
    0,
    options.findIndex((o) => o.value === value),
  );
  const pad = size === "sm" ? "p-0.5" : "p-1";
  const cell = size === "sm" ? "h-6 text-2xs gap-1" : "h-7 text-xs gap-1.5";

  return (
    <div
      role="radiogroup"
      aria-label={ariaLabel}
      className={cn(
        "relative inline-grid rounded-lg border border-line bg-muted",
        pad,
        className,
      )}
      style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0,1fr))` }}
    >
      <span
        aria-hidden
        className="absolute top-1 bottom-1 rounded-md bg-surface-4 shadow-e1 transition-transform duration-(--dur-2) ease-out"
        style={{
          width: `calc((100% - ${size === "sm" ? "4px" : "8px"}) / ${options.length})`,
          left: size === "sm" ? 2 : 4,
          transform: `translateX(${index * 100}%)`,
        }}
      />
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={o.value === value}
          title={o.title}
          onClick={() => onChange(o.value)}
          className={cn(
            "relative z-1 inline-flex cursor-pointer items-center justify-center rounded-md px-2.5 font-medium",
            "transition-colors duration-(--dur-1)",
            cell,
            o.value === value ? "text-ink" : "text-ink-muted hover:text-ink",
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/* -------------------------------------------------------------- choice card */

/** Larger radio-style option used in the export dialog and CTA goal grid. */
export function ChoiceCard({
  selected,
  onClick,
  children,
  className,
}: {
  selected: boolean;
  onClick: () => void;
  children: ReactNode;
  className?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      role="radio"
      aria-checked={selected}
      className={cn(
        "relative cursor-pointer rounded-lg border px-3 py-2 text-xs font-medium",
        "transition-colors duration-(--dur-1)",
        // Selection and focus have to be told apart at a glance. Selection
        // owns fill plus a full-strength border; focus owns an offset ring and
        // nothing else — otherwise tabbing onto an unselected card made it look
        // chosen, which is exactly what the export dialog used to do.
        "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
        selected
          ? "border-primary bg-primary-soft text-ink"
          : "border-line bg-muted text-ink-muted hover:border-line-strong hover:text-ink",
        className,
      )}
    >
      {children}
    </button>
  );
}

/* ------------------------------------------------------------------- fields */

export function Field({
  label,
  hint,
  children,
  className,
}: {
  label: ReactNode;
  hint?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <label className={cn("block space-y-1.5", className)}>
      <span className="flex items-baseline justify-between gap-2">
        <span className="text-2xs font-medium uppercase tracking-[0.07em] text-ink-faint">
          {label}
        </span>
        {hint && <span className="font-mono text-2xs text-ink-faint">{hint}</span>}
      </span>
      {children}
    </label>
  );
}

const CONTROL =
  "w-full rounded-md border border-input bg-muted text-ink placeholder:text-ink-faint " +
  "outline-none transition-colors duration-(--dur-1) hover:border-line-strong " +
  "focus:border-ring focus:bg-surface-3 disabled:opacity-50 disabled:pointer-events-none";

export function TextInput({
  className,
  ...rest
}: React.InputHTMLAttributes<HTMLInputElement>) {
  return <input className={cn(CONTROL, "px-2.5 py-1.5 text-xs", className)} {...rest} />;
}

export function NumberInput({
  className,
  ...rest
}: React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      type="number"
      className={cn(CONTROL, "px-2.5 py-1.5 font-mono text-xs tabular-nums", className)}
      {...rest}
    />
  );
}

export function TextArea({
  className,
  ...rest
}: React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return (
    <textarea
      className={cn(CONTROL, "resize-none px-3 py-2 text-xs leading-relaxed", className)}
      {...rest}
    />
  );
}

export function Select({
  className,
  children,
  ...rest
}: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <div className="relative">
      <select
        className={cn(CONTROL, "appearance-none py-1.5 pl-2.5 pr-8 text-xs cursor-pointer", className)}
        {...rest}
      >
        {children}
      </select>
      <IconChevronDown
        size={13}
        className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-ink-faint"
      />
    </div>
  );
}

/** Smooth collapsible disclosure panel — replaces raw HTML `<details>` with
 *  consistent studio chrome, chevron rotation, and crisp hover states. */
export function Disclosure({
  title,
  badge,
  defaultOpen = false,
  children,
  className,
}: {
  title: ReactNode;
  badge?: ReactNode;
  defaultOpen?: boolean;
  children: ReactNode;
  className?: string;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div
      className={cn(
        "overflow-hidden rounded-xl border border-line-subtle bg-surface-2/70 transition-colors",
        open && "border-line",
        className,
      )}
    >
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="flex w-full cursor-pointer items-center gap-2 px-3 py-2.5 text-left transition-colors hover:bg-surface-3/60"
      >
        <IconChevronDown
          size={13}
          className={cn(
            "shrink-0 text-ink-faint transition-transform duration-(--dur-2)",
            !open && "-rotate-90",
          )}
        />
        <span className="min-w-0 flex-1 truncate text-xs font-medium text-ink">
          {title}
        </span>
        {badge && <span className="shrink-0">{badge}</span>}
      </button>
      {open && (
        <div className="border-t border-line-subtle px-3 py-3">
          {children}
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ swatch */

/** Colour well with a live preview chip and a hidden native colour input. */
export function ColorWell({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <label
      className="flex cursor-pointer items-center gap-2 rounded-md border border-input bg-muted px-2 py-1.5 transition-colors duration-(--dur-1) hover:border-line-strong focus-within:border-ring"
      title={label}
    >
      <span
        className="h-4 w-4 shrink-0 rounded-[5px] ring-1 ring-inset ring-white/25"
        style={{ background: value }}
      />
      <span className="text-2xs font-medium text-ink-muted">{label}</span>
      <input
        type="color"
        value={value.startsWith("#") ? value.slice(0, 7) : "#ffffff"}
        onChange={(e) => onChange(e.target.value)}
        className="sr-only"
        aria-label={label}
      />
    </label>
  );
}

/* ---------------------------------------------------------------- structure */

export function PanelHeader({
  icon,
  title,
  description,
}: {
  icon?: ReactNode;
  title: string;
  description?: string;
}) {
  return (
    <header className="space-y-1.5">
      <h2 className="flex items-center gap-2 text-[13px] font-semibold tracking-[-0.01em] text-ink">
        {icon && <span className="text-ink-muted">{icon}</span>}
        {title}
      </h2>
      {description && (
        <p className="text-2xs leading-relaxed text-ink-faint">{description}</p>
      )}
    </header>
  );
}

export function SectionLabel({
  children,
  trailing,
}: {
  children: ReactNode;
  trailing?: ReactNode;
}) {
  return (
    <div className="mb-2 flex items-center justify-between gap-2">
      <h3 className="text-2xs font-semibold uppercase tracking-[0.09em] text-ink-faint">
        {children}
      </h3>
      {trailing}
    </div>
  );
}

export function Divider({ className }: { className?: string }) {
  return <Separator className={cn("bg-line-subtle", className)} />;
}

/** Inline notice for mock-mode warnings, empty states and errors. */
export function Notice({
  tone = "info",
  icon,
  children,
}: {
  tone?: "info" | "warn" | "danger" | "success";
  icon?: ReactNode;
  children: ReactNode;
}) {
  const tones = {
    info: "border-line bg-muted text-ink-muted",
    warn: "border-warn-line bg-warn-soft text-warn",
    danger: "border-danger-line bg-danger-soft text-danger",
    success: "border-success/30 bg-success-soft text-success",
  } as const;
  return (
    <div
      role={tone === "danger" ? "alert" : "status"}
      className={cn(
        "flex gap-2 rounded-lg border px-3 py-2.5 text-2xs leading-relaxed",
        tones[tone],
      )}
    >
      {icon && <span className="mt-px shrink-0">{icon}</span>}
      <span className="min-w-0">{children}</span>
    </div>
  );
}

export function EmptyState({
  icon,
  title,
  hint,
  action,
}: {
  icon: ReactNode;
  title: string;
  hint?: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center gap-2 rounded-lg border border-dashed border-line-subtle px-4 py-7 text-center">
      <span className="text-ink-faint opacity-70">{icon}</span>
      <p className="text-2xs font-medium text-ink-muted">{title}</p>
      {hint && <p className="text-2xs text-ink-faint">{hint}</p>}
      {action && <div className="mt-1">{action}</div>}
    </div>
  );
}
