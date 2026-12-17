"use client";

import { useId, type SVGProps } from "react";

export function LogoMark({ size = 28, ...rest }: Omit<SVGProps<SVGSVGElement>, "size"> & { size?: number }) {
  const uid = `rc${useId().replace(/:/g, "")}`;
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden="true" focusable="false" {...rest}>
      <defs>
        <linearGradient id={`${uid}-g`} x1="0" y1="0" x2="32" y2="32" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="var(--brand-a)" />
          <stop offset="55%" stopColor="var(--brand-b)" />
          <stop offset="100%" stopColor="var(--brand-c)" />
        </linearGradient>
        <linearGradient id={`${uid}-s`} x1="0" y1="0" x2="0" y2="32" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#fff" stopOpacity="0.28" />
          <stop offset="100%" stopColor="#fff" stopOpacity="0" />
        </linearGradient>
        <clipPath id={`${uid}-u`}><polygon points="-5,-8 37,-8 37,4.5 -5,27.9" /></clipPath>
        <clipPath id={`${uid}-l`}><polygon points="-5,27.9 37,4.5 37,40 -5,40" /></clipPath>
      </defs>
      <rect width="32" height="32" rx="9" fill={`url(#${uid}-g)`} />
      <rect width="32" height="32" rx="9" fill={`url(#${uid}-s)`} />
      <rect x="0.6" y="0.6" width="30.8" height="30.8" rx="8.4" stroke="#fff" strokeOpacity="0.22" strokeWidth="1.2" />
      <g fill="#fff">
        <g clipPath={`url(#${uid}-u)`}><path d="M11.6 8.4 23.2 16l-11.6 7.6V8.4Z" transform="translate(-0.5 -0.85)" /></g>
        <g clipPath={`url(#${uid}-l)`}><path d="M11.6 8.4 23.2 16l-11.6 7.6V8.4Z" transform="translate(0.5 0.85)" /></g>
      </g>
    </svg>
  );
}

export function Logo({ size = 28, showWordmark = true }: { size?: number; showWordmark?: boolean }) {
  return (
    <span className="flex items-center gap-2.5 select-none">
      <LogoMark size={size} />
      {showWordmark && <span className="hidden sm:inline text-[15px] font-semibold tracking-[-0.02em] text-ink">Reelcut</span>}
    </span>
  );
}

export default Logo;
