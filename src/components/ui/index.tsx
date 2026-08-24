"use client";

import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from "react";
import { IconSpinner } from "@/components/icons";

/* ============================================================== primitives ==
 * Every control in the editor is composed from these, so spacing, radii, focus
 * rings and disabled states stay identical across panels without repetition.
 * ========================================================================== */

export function cx(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(" ");
}

/* ------------------------------------------------------------------ tooltip */

/**
 * CSS-only tooltip. Wraps a control and reveals a label on hover/focus — no
 * portal, no timers, no dependency. `side` picks which edge it grows from.
 */
export function Tooltip({
  label,
  side = "bottom",
  children,
  className,
}: {
  label: ReactNode;
  side?: "top" | "bottom" | "right";
  children: ReactNode;
  className?: string;
}) {
  const pos =
    side === "top"
      ? "bottom-full left-1/2 -translate-x-1/2 mb-2"
      : side === "right"
        ? "left-full top-1/2 -translate-y-1/2 ml-2"
        : "top-full left-1/2 -translate-x-1/2 mt-2";

  return (
    <span className={cx("relative inline-flex group/tip", className)}>
      {children}
      <span
        role="tooltip"
        className={cx(
          "pointer-events-none absolute z-50 whitespace-nowrap rounded-sm border border-line",
          "bg-surface-3 px-2 py-1 text-2xs font-medium text-ink shadow-e2",
          "opacity-0 scale-95 transition-all duration-150 ease-out",
          "group-hover/tip:opacity-100 group-hover/tip:scale-100",
          "group-focus-within/tip:opacity-100 group-focus-within/tip:scale-100",
          pos,
        )}
      >
        {label}
      </span>
    </span>
  );
}

/* ------------------------------------------------------------------- button */

type Variant = "primary" | "secondary" | "ghost" | "danger" | "brand";
type Size = "sm" | "md" | "lg";

const VARIANTS: Record<Variant, string> = {
  primary:
    "bg-accent text-accent-fg hover:bg-accent-hover active:bg-accent-press shadow-e1",
  brand:
    "brand-gradient text-white shadow-e1 hover:brightness-110 active:brightness-95",
  secondary:
    "bg-surface-3 text-ink border border-line hover:bg-surface-4 hover:border-line-strong",
  ghost: "text-ink-muted hover:text-ink hover:bg-white/[0.06]",
  danger: "text-danger border border-line hover:bg-danger-soft hover:border-danger-line",
};

const SIZES: Record<Size, string> = {
  sm: "h-7 px-2.5 text-2xs gap-1.5 rounded-sm",
  md: "h-9 px-3.5 text-[13px] gap-2 rounded-md",
  lg: "h-11 px-4 text-sm gap-2 rounded-lg",
};

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  size?: Size;
  loading?: boolean;
  icon?: ReactNode;
  block?: boolean;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  {
    variant = "secondary",
    size = "md",
    loading = false,
    icon,
    block = false,
    className,
    children,
    disabled,
    ...rest
  },
  ref,
) {
  return (
    <button
      ref={ref}
      disabled={disabled || loading}
      className={cx(
        "inline-flex items-center justify-center font-medium tracking-[-0.01em]",
        "transition-[background-color,border-color,color,filter,opacity] duration-150 ease-out",
        "disabled:opacity-40 disabled:pointer-events-none",
        VARIANTS[variant],
        SIZES[size],
        block && "w-full",
        className,
      )}
      {...rest}
    >
      {loading ? <IconSpinner size={size === "sm" ? 13 : 15} /> : icon}
      {children}
    </button>
  );
});

/* -------------------------------------------------------------- icon button */

export interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  label: string;
  icon: ReactNode;
  variant?: Variant;
  size?: Size;
  active?: boolean;
  tooltipSide?: "top" | "bottom" | "right";
}

export function IconButton({
  label,
  icon,
  variant = "ghost",
  size = "md",
  active = false,
  tooltipSide = "bottom",
  className,
  ...rest
}: IconButtonProps) {
  const box = size === "sm" ? "h-7 w-7 rounded-sm" : size === "lg" ? "h-11 w-11 rounded-lg" : "h-9 w-9 rounded-md";
  return (
    <Tooltip label={label} side={tooltipSide}>
      <button
        aria-label={label}
        className={cx(
          "inline-flex items-center justify-center transition-colors duration-150 ease-out",
          "disabled:opacity-30 disabled:pointer-events-none",
          active ? "bg-accent-soft text-accent" : VARIANTS[variant],
          box,
          className,
        )}
        {...rest}
      >
        {icon}
      </button>
    </Tooltip>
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
 * background swap so it animates between positions.
 */
export function Segmented<T extends string>({
  options,
  value,
  onChange,
  size = "md",
  className,
}: {
  options: Array<SegmentOption<T>>;
  value: T;
  onChange: (value: T) => void;
  size?: "sm" | "md";
  className?: string;
}) {
  const index = Math.max(0, options.findIndex((o) => o.value === value));
  const pad = size === "sm" ? "p-0.5" : "p-1";
  const cell = size === "sm" ? "h-6 text-2xs gap-1" : "h-7 text-xs gap-1.5";

  return (
    <div
      role="tablist"
      className={cx(
        "relative inline-grid rounded-md border border-line bg-surface-2",
        pad,
        className,
      )}
      style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0,1fr))` }}
    >
      <span
        aria-hidden
        className="absolute top-1 bottom-1 rounded-sm bg-surface-4 shadow-e1 transition-transform duration-200 ease-out"
        style={{
          width: `calc((100% - ${size === "sm" ? "4px" : "8px"}) / ${options.length})`,
          left: size === "sm" ? 2 : 4,
          transform: `translateX(${index * 100}%)`,
        }}
      />
      {options.map((o) => (
        <button
          key={o.value}
          role="tab"
          aria-selected={o.value === value}
          title={o.title}
          onClick={() => onChange(o.value)}
          className={cx(
            "relative z-[1] inline-flex items-center justify-center px-2.5 rounded-sm font-medium",
            "transition-colors duration-150",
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
      onClick={onClick}
      aria-pressed={selected}
      className={cx(
        "relative rounded-md border px-3 py-2 text-xs font-medium transition-all duration-150 ease-out",
        selected
          ? "border-accent-line bg-accent-soft text-ink"
          : "border-line bg-surface-2 text-ink-muted hover:text-ink hover:border-line-strong",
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
    <label className={cx("block space-y-1.5", className)}>
      <span className="flex items-baseline justify-between gap-2">
        <span className="text-2xs font-medium uppercase tracking-[0.07em] text-ink-faint">
          {label}
        </span>
        {hint && <span className="text-2xs font-mono text-ink-faint">{hint}</span>}
      </span>
      {children}
    </label>
  );
}

const CONTROL =
  "w-full bg-surface-2 border border-line rounded-sm text-ink placeholder:text-ink-faint " +
  "outline-none transition-colors duration-150 hover:border-line-strong " +
  "focus:border-accent focus:bg-surface-3";

export function TextInput({
  className,
  ...rest
}: React.InputHTMLAttributes<HTMLInputElement>) {
  return <input className={cx(CONTROL, "px-2.5 py-1.5 text-xs", className)} {...rest} />;
}

export function NumberInput({
  className,
  ...rest
}: React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      type="number"
      className={cx(CONTROL, "px-2.5 py-1.5 text-xs font-mono tabular-nums", className)}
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
      className={cx(CONTROL, "px-3 py-2 text-xs leading-relaxed resize-none", className)}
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
    <select className={cx(CONTROL, "px-2.5 py-1.5 text-xs appearance-none", className)} {...rest}>
      {children}
    </select>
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
      className="flex items-center gap-2 cursor-pointer rounded-sm border border-line bg-surface-2 px-2 py-1.5 hover:border-line-strong transition-colors"
      title={label}
    >
      <span
        className="h-4 w-4 rounded-[5px] ring-1 ring-inset ring-white/25 shrink-0"
        style={{ background: value }}
      />
      <span className="text-2xs font-medium text-ink-muted">{label}</span>
      <input
        type="color"
        value={value.startsWith("#") ? value.slice(0, 7) : "#ffffff"}
        onChange={(e) => onChange(e.target.value)}
        className="sr-only"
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
    <div className="flex items-center justify-between gap-2 mb-2">
      <h3 className="text-2xs font-semibold uppercase tracking-[0.09em] text-ink-faint">
        {children}
      </h3>
      {trailing}
    </div>
  );
}

export function Divider({ className }: { className?: string }) {
  return <div className={cx("h-px bg-line-subtle", className)} />;
}

/** Inline notice for mock-mode warnings, empty states and errors. */
export function Notice({
  tone = "info",
  icon,
  children,
}: {
  tone?: "info" | "warn" | "danger";
  icon?: ReactNode;
  children: ReactNode;
}) {
  const tones = {
    info: "border-line bg-surface-2 text-ink-muted",
    warn: "border-warn-line bg-warn-soft text-warn",
    danger: "border-danger-line bg-danger-soft text-danger",
  } as const;
  return (
    <div
      className={cx(
        "flex gap-2 rounded-md border px-3 py-2.5 text-2xs leading-relaxed",
        tones[tone],
      )}
    >
      {icon && <span className="shrink-0 mt-px">{icon}</span>}
      <span className="min-w-0">{children}</span>
    </div>
  );
}

export function EmptyState({
  icon,
  title,
  hint,
}: {
  icon: ReactNode;
  title: string;
  hint?: string;
}) {
  return (
    <div className="flex flex-col items-center gap-2 rounded-md border border-dashed border-line-subtle px-4 py-7 text-center">
      <span className="text-ink-faint opacity-70">{icon}</span>
      <p className="text-2xs font-medium text-ink-muted">{title}</p>
      {hint && <p className="text-2xs text-ink-faint">{hint}</p>}
    </div>
  );
}
