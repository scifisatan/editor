"use client";

import { useState, type ComponentProps, type InputHTMLAttributes, type ReactElement, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from "react";
import { ContextMenu as ContextMenuPrimitive } from "@base-ui/react/context-menu";
import { Dialog as DialogPrimitive } from "@base-ui/react/dialog";
import { Menu as MenuPrimitive } from "@base-ui/react/menu";
import { Popover as PopoverPrimitive } from "@base-ui/react/popover";
import { Slider as SliderPrimitive } from "@base-ui/react/slider";
import { Tooltip as TooltipPrimitive } from "@base-ui/react/tooltip";
import { mergeProps } from "@base-ui/react/merge-props";
import { useRender } from "@base-ui/react/use-render";
import { cn } from "@/lib/utils";
import { IconChevronDown, IconClose, IconSpinner } from "@/components/icons";

export const cx = cn;
export { cn };
export const TooltipProvider = TooltipPrimitive.Provider;
export const Dialog = DialogPrimitive.Root;
export const DialogClose = DialogPrimitive.Close;
export const DialogTrigger = DialogPrimitive.Trigger;
export const Menu = MenuPrimitive.Root;
export const MenuTrigger = MenuPrimitive.Trigger;
export const Popover = PopoverPrimitive.Root;
export const PopoverTrigger = PopoverPrimitive.Trigger;
export const ContextMenu = ContextMenuPrimitive.Root;
export const ContextMenuTrigger = ContextMenuPrimitive.Trigger;

/* ------------------------------------------------------------------- button */

type Variant = "primary" | "secondary" | "ghost" | "danger" | "brand";
type Size = "sm" | "md" | "lg" | "icon-sm" | "icon" | "icon-lg";

const BTN_VARIANTS: Record<Variant, string> = {
  primary: "border-primary bg-primary text-primary-foreground shadow-xs hover:bg-primary/90",
  secondary: "border-input bg-input/32 text-foreground shadow-xs/5 hover:bg-input/64",
  ghost: "border-transparent text-foreground hover:bg-accent",
  danger: "border-input bg-input/32 text-destructive-foreground hover:border-destructive/32 hover:bg-destructive/4",
  brand: "brand-gradient border-transparent text-white shadow-e1",
};

const BTN_SIZES: Record<Size, string> = {
  sm: "h-8 sm:h-7 gap-1.5 px-2.5",
  md: "h-9 sm:h-8 px-3",
  lg: "h-10 sm:h-9 px-3.5",
  "icon-sm": "size-8 sm:size-7",
  icon: "size-9 sm:size-8",
  "icon-lg": "size-10 sm:size-9",
};

const BTN_BASE =
  "relative inline-flex shrink-0 cursor-pointer items-center justify-center gap-2 whitespace-nowrap rounded-lg border font-medium text-sm tracking-[-0.01em] outline-none transition-colors duration-(--dur-1) focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background disabled:pointer-events-none disabled:opacity-64 [&_svg]:pointer-events-none [&_svg]:shrink-0";

export interface ButtonProps extends useRender.ComponentProps<"button"> {
  variant?: Variant;
  size?: Size;
  icon?: ReactNode;
  block?: boolean;
  loading?: boolean;
}

export function Button({
  variant = "secondary",
  size = "md",
  icon,
  block = false,
  loading = false,
  render,
  disabled,
  className,
  children,
  ...rest
}: ButtonProps) {
  return useRender({
    defaultTagName: "button",
    render,
    props: mergeProps<"button">(
      {
        type: render ? undefined : "button",
        disabled: Boolean(loading || disabled),
        "aria-disabled": loading || undefined,
        className: cn(BTN_BASE, BTN_VARIANTS[variant], BTN_SIZES[size], block && "w-full", loading && "select-none", className),
        children: (
          <>
            {loading ? <IconSpinner size={15} /> : icon}
            {children}
          </>
        ),
      },
      rest,
    ),
  });
}

/* ------------------------------------------------------------------ tooltip */

const POPUP_SURFACE =
  "rounded-lg border bg-popover text-popover-foreground outline-none";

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
    <TooltipPrimitive.Root>
      <TooltipPrimitive.Trigger className={cn("inline-flex", className)} render={<span />}>
        {children}
      </TooltipPrimitive.Trigger>
      <TooltipPrimitive.Portal>
        <TooltipPrimitive.Positioner side={side} sideOffset={6} className="z-50">
          <TooltipPrimitive.Popup
            data-slot="tooltip-popup"
            className="max-w-64 rounded-md border bg-popover px-2 py-1 text-xs font-medium text-popover-foreground"
          >
            {label}
          </TooltipPrimitive.Popup>
        </TooltipPrimitive.Positioner>
      </TooltipPrimitive.Portal>
    </TooltipPrimitive.Root>
  );
}

export interface IconButtonProps extends Omit<ButtonProps, "children" | "size"> {
  label: string;
  icon: ReactNode;
  size?: "sm" | "md" | "lg";
  active?: boolean;
  tooltipSide?: "top" | "bottom" | "left" | "right";
}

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
  const iconSize: Size = size === "sm" ? "icon-sm" : size === "lg" ? "icon-lg" : "icon";
  return (
    <TooltipPrimitive.Root>
      <TooltipPrimitive.Trigger
        render={
          <Button
            aria-label={label}
            aria-pressed={active}
            variant={active ? "secondary" : variant}
            size={iconSize}
            className={cn(active && "bg-secondary text-primary border-transparent", className)}
            {...rest}
          />
        }
      >
        {icon}
      </TooltipPrimitive.Trigger>
      <TooltipPrimitive.Portal>
        <TooltipPrimitive.Positioner side={tooltipSide} sideOffset={6} className="z-50">
          <TooltipPrimitive.Popup
            data-slot="tooltip-popup"
            className="rounded-md border bg-popover px-2 py-1 text-xs font-medium text-popover-foreground"
          >
            {label}
          </TooltipPrimitive.Popup>
        </TooltipPrimitive.Positioner>
      </TooltipPrimitive.Portal>
    </TooltipPrimitive.Root>
  );
}

/* ------------------------------------------------------------------- dialog */

export function DialogPopup({
  className,
  children,
  showCloseButton = true,
  bottomStickOnMobile = true,
  ...props
}: DialogPrimitive.Popup.Props & {
  showCloseButton?: boolean;
  bottomStickOnMobile?: boolean;
}): ReactElement {
  return (
    <DialogPrimitive.Portal>
      <DialogPrimitive.Backdrop
        data-slot="dialog-backdrop"
        className="fixed inset-0 z-50 bg-black/40 backdrop-blur-sm transition-opacity duration-200 data-ending-style:opacity-0 data-starting-style:opacity-0"
      />
      <DialogPrimitive.Viewport
        className={cn(
          "fixed inset-0 z-50 grid grid-rows-[1fr_auto_3fr] justify-items-center p-4",
          bottomStickOnMobile && "max-sm:grid-rows-[1fr_auto] max-sm:p-0 max-sm:pt-12",
        )}
      >
        <DialogPrimitive.Popup
          data-slot="dialog-popup"
          className={cn(
            "relative row-start-2 flex max-h-full min-h-0 w-full min-w-0 max-w-lg flex-col rounded-2xl border bg-popover text-popover-foreground outline-none transition-[scale,opacity,translate] duration-200 data-ending-style:opacity-0 data-starting-style:opacity-0 sm:data-ending-style:scale-98 sm:data-starting-style:scale-98",
            bottomStickOnMobile && "max-sm:max-w-none max-sm:rounded-b-none max-sm:border-x-0 max-sm:border-b-0",
            className,
          )}
          {...props}
        >
          {children}
          {showCloseButton && (
            <DialogPrimitive.Close
              aria-label="Close"
              className="absolute end-2 top-2"
              render={<Button size="icon" variant="ghost" />}
            >
              <IconClose size={16} />
            </DialogPrimitive.Close>
          )}
        </DialogPrimitive.Popup>
      </DialogPrimitive.Viewport>
    </DialogPrimitive.Portal>
  );
}

export function DialogTitle({ className, ...props }: DialogPrimitive.Title.Props) {
  return <DialogPrimitive.Title data-slot="dialog-title" className={cn("font-semibold text-xl leading-none", className)} {...props} />;
}

export function DialogDescription({ className, ...props }: DialogPrimitive.Description.Props) {
  return <DialogPrimitive.Description data-slot="dialog-description" className={cn("text-muted-foreground text-sm", className)} {...props} />;
}

/* ------------------------------------------------------------------ popover */

export function PopoverPopup({
  children,
  className,
  side = "bottom",
  align = "center",
  sideOffset = 4,
  ...props
}: PopoverPrimitive.Popup.Props & {
  side?: PopoverPrimitive.Positioner.Props["side"];
  align?: PopoverPrimitive.Positioner.Props["align"];
  sideOffset?: number;
}) {
  return (
    <PopoverPrimitive.Portal>
      <PopoverPrimitive.Positioner side={side} align={align} sideOffset={sideOffset} className="z-50">
        <PopoverPrimitive.Popup
          data-slot="popover-popup"
          className={cn(POPUP_SURFACE, "p-3.5 max-h-(--available-height) overflow-y-auto", className)}
          {...props}
        >
          {children}
        </PopoverPrimitive.Popup>
      </PopoverPrimitive.Positioner>
    </PopoverPrimitive.Portal>
  );
}

export function PopoverTitle({ className, ...props }: PopoverPrimitive.Title.Props) {
  return <PopoverPrimitive.Title data-slot="popover-title" className={cn("font-semibold text-sm leading-none", className)} {...props} />;
}

/* ------------------------------------------------------------- context menu */

export function ContextMenuPopup({ children, className, onContextMenu, ...props }: ContextMenuPrimitive.Popup.Props) {
  return (
    <ContextMenuPrimitive.Portal>
      <ContextMenuPrimitive.Positioner className="z-50">
        <ContextMenuPrimitive.Popup
          data-slot="context-menu-popup"
          className={cn(POPUP_SURFACE, "min-w-36 p-1", className)}
          {...props}
          onContextMenu={(e) => {
            e.preventDefault();
            onContextMenu?.(e);
          }}
        >
          {children}
        </ContextMenuPrimitive.Popup>
      </ContextMenuPrimitive.Positioner>
    </ContextMenuPrimitive.Portal>
  );
}

export function ContextMenuItem({
  className,
  variant = "default",
  ...props
}: ContextMenuPrimitive.Item.Props & { variant?: "default" | "destructive" }) {
  return (
    <ContextMenuPrimitive.Item
      data-slot="context-menu-item"
      data-variant={variant}
      className={cn(
        "flex min-h-7 cursor-default select-none items-center gap-2 rounded-sm px-2 py-1 text-sm text-foreground outline-none data-disabled:pointer-events-none data-disabled:opacity-50 data-highlighted:bg-accent data-[variant=destructive]:text-destructive-foreground",
        className,
      )}
      {...props}
    />
  );
}

export function ContextMenuShortcut({ className, ...props }: ComponentProps<"kbd">) {
  return <kbd className={cn("ms-auto font-sans text-xs text-muted-foreground/72 tracking-widest", className)} {...props} />;
}

/* ------------------------------------------------------------------- slider */

export function Slider({ className, value, defaultValue, min = 0, max = 100, ...props }: SliderPrimitive.Root.Props) {
  const v = value ?? defaultValue;
  const count = Array.isArray(v) ? v.length : 1;
  return (
    <SliderPrimitive.Root className={cn("w-full", className)} value={value} defaultValue={defaultValue} min={min} max={max} thumbAlignment="edge" {...props}>
      <SliderPrimitive.Control className="flex touch-none select-none items-center py-1.5 data-disabled:pointer-events-none data-disabled:opacity-50">
        <SliderPrimitive.Track className="relative h-1 w-full grow rounded-full bg-input">
          <SliderPrimitive.Indicator className="rounded-full bg-primary" />
          {Array.from({ length: count }, (_, i) => (
            <SliderPrimitive.Thumb
              key={i}
              index={i}
              className="block size-4 rounded-full border border-background bg-white shadow-xs outline-none transition-transform data-dragging:scale-120 focus-visible:ring-2 focus-visible:ring-ring"
            />
          ))}
        </SliderPrimitive.Track>
      </SliderPrimitive.Control>
    </SliderPrimitive.Root>
  );
}

/* ----------------------------------------------------------- editor widgets */

export function Kbd({ className, ...props }: ComponentProps<"kbd">) {
  return (
    <kbd
      className={cn("pointer-events-none inline-flex h-5 min-w-5 select-none items-center justify-center rounded bg-muted px-1 font-sans text-xs font-medium text-muted-foreground", className)}
      {...props}
    />
  );
}

export interface SegmentOption<T extends string> {
  value: T;
  label: ReactNode;
  title?: string;
}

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
  const index = Math.max(0, options.findIndex((o) => o.value === value));
  return (
    <div
      role="radiogroup"
      aria-label={ariaLabel}
      className={cn("relative inline-grid rounded-lg border border-line bg-muted", size === "sm" ? "p-0.5" : "p-1", className)}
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
            "relative z-1 inline-flex cursor-pointer items-center justify-center rounded-md px-2.5 font-medium transition-colors duration-(--dur-1)",
            size === "sm" ? "h-6 text-2xs gap-1" : "h-7 text-xs gap-1.5",
            o.value === value ? "text-ink" : "text-ink-muted hover:text-ink",
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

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
        "relative cursor-pointer rounded-lg border px-3 py-2 text-xs font-medium transition-colors duration-(--dur-1) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
        selected ? "border-primary bg-primary-soft text-ink" : "border-line bg-muted text-ink-muted hover:border-line-strong hover:text-ink",
        className,
      )}
    >
      {children}
    </button>
  );
}

const CONTROL =
  "w-full rounded-md border border-input bg-muted text-ink placeholder:text-ink-faint outline-none transition-colors duration-(--dur-1) hover:border-line-strong focus:border-ring focus:bg-surface-3 disabled:opacity-50 disabled:pointer-events-none";

export function Field({ label, hint, children, className }: { label: ReactNode; hint?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <label className={cn("block space-y-1.5", className)}>
      <span className="flex items-baseline justify-between gap-2">
        <span className="text-2xs font-medium uppercase tracking-[0.07em] text-ink-faint">{label}</span>
        {hint && <span className="font-mono text-2xs text-ink-faint">{hint}</span>}
      </span>
      {children}
    </label>
  );
}

export function TextInput({ className, ...rest }: InputHTMLAttributes<HTMLInputElement>) {
  return <input className={cn(CONTROL, "px-2.5 py-1.5 text-xs", className)} {...rest} />;
}

export function NumberInput({ className, ...rest }: InputHTMLAttributes<HTMLInputElement>) {
  return <input type="number" className={cn(CONTROL, "px-2.5 py-1.5 font-mono text-xs tabular-nums", className)} {...rest} />;
}

export function TextArea({ className, ...rest }: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea className={cn(CONTROL, "resize-none px-3 py-2 text-xs leading-relaxed", className)} {...rest} />;
}

export function Select({ className, children, ...rest }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <div className="relative">
      <select className={cn(CONTROL, "appearance-none cursor-pointer py-1.5 pl-2.5 pr-8 text-xs", className)} {...rest}>
        {children}
      </select>
      <IconChevronDown size={13} className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-ink-faint" />
    </div>
  );
}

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
    <div className={cn("overflow-hidden rounded-xl border border-line-subtle bg-surface-2/70 transition-colors", open && "border-line", className)}>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="flex w-full cursor-pointer items-center gap-2 px-3 py-2.5 text-left transition-colors hover:bg-surface-3/60"
      >
        <IconChevronDown size={13} className={cn("shrink-0 text-ink-faint transition-transform duration-(--dur-2)", !open && "-rotate-90")} />
        <span className="min-w-0 flex-1 truncate text-xs font-medium text-ink">{title}</span>
        {badge && <span className="shrink-0">{badge}</span>}
      </button>
      {open && <div className="border-t border-line-subtle px-3 py-3">{children}</div>}
    </div>
  );
}

export function MenuPopup({
  align = "end",
  sideOffset = 6,
  className,
  children,
}: {
  align?: "start" | "center" | "end";
  sideOffset?: number;
  className?: string;
  children: ReactNode;
}) {
  return (
    <MenuPrimitive.Portal>
      <MenuPrimitive.Positioner align={align} sideOffset={sideOffset} className="z-50">
        <MenuPrimitive.Popup
          data-slot="menu-popup"
          className={cn(POPUP_SURFACE, "min-w-36 p-1 text-xs", className)}
        >
          {children}
        </MenuPrimitive.Popup>
      </MenuPrimitive.Positioner>
    </MenuPrimitive.Portal>
  );
}

export function MenuItem({
  variant = "default",
  className,
  children,
  ...rest
}: ComponentProps<typeof MenuPrimitive.Item> & { variant?: "default" | "destructive" }) {
  return (
    <MenuPrimitive.Item
      className={cn(
        "flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-xs font-medium outline-none transition-colors data-highlighted:bg-accent data-disabled:cursor-default data-disabled:opacity-40",
        variant === "destructive" ? "text-danger data-highlighted:bg-danger-soft" : "text-ink",
        className,
      )}
      {...rest}
    >
      {children}
    </MenuPrimitive.Item>
  );
}

export function MenuSeparator({ className }: { className?: string }) {
  return <MenuPrimitive.Separator className={cn("my-1 h-px bg-line-subtle", className)} />;
}

export function ColorWell({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  return (
    <label className="flex cursor-pointer items-center gap-2 rounded-md border border-input bg-muted px-2 py-1.5 transition-colors hover:border-line-strong focus-within:border-ring" title={label}>
      <span className="h-4 w-4 shrink-0 rounded-[5px] ring-1 ring-inset ring-white/25" style={{ background: value }} />
      <span className="text-2xs font-medium text-ink-muted">{label}</span>
      <input type="color" value={value.startsWith("#") ? value.slice(0, 7) : "#ffffff"} onChange={(e) => onChange(e.target.value)} className="sr-only" aria-label={label} />
    </label>
  );
}

export function PanelHeader({ icon, title, description }: { icon?: ReactNode; title: string; description?: string }) {
  return (
    <header className="space-y-1.5">
      <h2 className="flex items-center gap-2 text-[13px] font-semibold tracking-[-0.01em] text-ink">
        {icon && <span className="text-ink-muted">{icon}</span>}
        {title}
      </h2>
      {description && <p className="text-2xs leading-relaxed text-ink-faint">{description}</p>}
    </header>
  );
}

export function SectionLabel({ children, trailing }: { children: ReactNode; trailing?: ReactNode }) {
  return (
    <div className="mb-2 flex items-center justify-between gap-2">
      <h3 className="text-2xs font-semibold uppercase tracking-[0.09em] text-ink-faint">{children}</h3>
      {trailing}
    </div>
  );
}

const NOTICE_TONES = {
  info: "border-line bg-muted text-ink-muted",
  warn: "border-warn-line bg-warn-soft text-warn",
  danger: "border-danger-line bg-danger-soft text-danger",
  success: "border-success/30 bg-success-soft text-success",
} as const;

export function Notice({ tone = "info", icon, children }: { tone?: keyof typeof NOTICE_TONES; icon?: ReactNode; children: ReactNode }) {
  return (
    <div role={tone === "danger" ? "alert" : "status"} className={cn("flex gap-2 rounded-lg border px-3 py-2.5 text-2xs leading-relaxed", NOTICE_TONES[tone])}>
      {icon && <span className="mt-px shrink-0">{icon}</span>}
      <span className="min-w-0">{children}</span>
    </div>
  );
}
