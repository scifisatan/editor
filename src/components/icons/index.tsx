import type { SVGProps } from "react";

/**
 * Reelcut icon set.
 *
 * One grid (24×24), one stroke weight (1.75), round caps and joins. Icons
 * inherit `currentColor` and scale from the `size` prop so they can sit inside
 * any control without per-call-site overrides.
 *
 * A few transport glyphs are drawn filled *and* stroked with the same colour —
 * that is what gives the play/pause shapes their soft, optically-rounded
 * corners at small sizes.
 */

export interface IconProps extends Omit<SVGProps<SVGSVGElement>, "size"> {
  size?: number;
}

function Svg({ size = 18, children, ...rest }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      {...rest}
    >
      {children}
    </svg>
  );
}

/** Solid glyphs: filled + stroked in one colour for rounded silhouettes. */
function SolidSvg({ size = 18, children, ...rest }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="currentColor"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinejoin="round"
      strokeLinecap="round"
      aria-hidden="true"
      focusable="false"
      {...rest}
    >
      {children}
    </svg>
  );
}

/* ---------------------------------------------------------------- transport */

export const IconPlay = (p: IconProps) => (
  <SolidSvg {...p}>
    <path d="M8.4 5.9v12.2L18.6 12 8.4 5.9Z" />
  </SolidSvg>
);

export const IconPause = (p: IconProps) => (
  <SolidSvg {...p}>
    <rect x="7.6" y="5.6" width="3.4" height="12.8" rx="1.3" />
    <rect x="13" y="5.6" width="3.4" height="12.8" rx="1.3" />
  </SolidSvg>
);

export const IconRestart = (p: IconProps) => (
  <SolidSvg {...p}>
    <path d="M20 6.6v10.8L12.7 12 20 6.6Z" />
    <path d="M12.4 6.6v10.8L5.1 12l7.3-5.4Z" />
  </SolidSvg>
);

export const IconStepBack = (p: IconProps) => (
  <SolidSvg {...p}>
    <path d="M17 6.4v11.2L9 12l8-5.6Z" />
    <path d="M6.9 6.4v11.2" fill="none" strokeWidth={2} />
  </SolidSvg>
);

export const IconStepForward = (p: IconProps) => (
  <SolidSvg {...p}>
    <path d="M7 6.4v11.2L15 12 7 6.4Z" />
    <path d="M17.1 6.4v11.2" fill="none" strokeWidth={2} />
  </SolidSvg>
);

export const IconLoop = (p: IconProps) => (
  <Svg {...p}>
    <path d="M17.2 3.8 20.4 7l-3.2 3.2" />
    <path d="M20.4 7H8.2A4.2 4.2 0 0 0 4 11.2v1" />
    <path d="M6.8 20.2 3.6 17l3.2-3.2" />
    <path d="M3.6 17h12.2A4.2 4.2 0 0 0 20 12.8v-1" />
  </Svg>
);

/* ------------------------------------------------------------------ history */

export const IconUndo = (p: IconProps) => (
  <Svg {...p}>
    <path d="M3.6 10h9.6a5.4 5.4 0 1 1 0 10.8H9.2" />
    <path d="M7.4 6.2 3.6 10l3.8 3.8" />
  </Svg>
);

export const IconRedo = (p: IconProps) => (
  <Svg {...p}>
    <path d="M20.4 10h-9.6a5.4 5.4 0 1 0 0 10.8h4" />
    <path d="M16.6 6.2 20.4 10l-3.8 3.8" />
  </Svg>
);

/* ------------------------------------------------------------------ editing */

export const IconScissors = (p: IconProps) => (
  <Svg {...p}>
    <circle cx="6.2" cy="17.8" r="2.7" />
    <circle cx="17.8" cy="17.8" r="2.7" />
    <path d="M8.3 15.9 19 3.9" />
    <path d="M15.7 15.9 5 3.9" />
  </Svg>
);

export const IconTrash = (p: IconProps) => (
  <Svg {...p}>
    <path d="M4.4 6.6h15.2" />
    <path d="M9.6 6.6V5.2A1.4 1.4 0 0 1 11 3.8h2a1.4 1.4 0 0 1 1.4 1.4v1.4" />
    <path d="M6.6 6.6 7.4 18.9a1.9 1.9 0 0 0 1.9 1.8h5.4a1.9 1.9 0 0 0 1.9-1.8l.8-12.3" />
    <path d="M10.4 10.4v6.2M13.6 10.4v6.2" />
  </Svg>
);

export const IconPlus = (p: IconProps) => (
  <Svg {...p}>
    <path d="M12 5.2v13.6M5.2 12h13.6" />
  </Svg>
);

export const IconMinus = (p: IconProps) => (
  <Svg {...p}>
    <path d="M5.2 12h13.6" />
  </Svg>
);

export const IconClose = (p: IconProps) => (
  <Svg {...p}>
    <path d="M6.4 6.4 17.6 17.6M17.6 6.4 6.4 17.6" />
  </Svg>
);

export const IconCheck = (p: IconProps) => (
  <Svg {...p}>
    <path d="M4.8 12.6 9.6 17.4 19.2 6.6" />
  </Svg>
);

/* ---------------------------------------------------------------- workspace */

export const IconFilm = (p: IconProps) => (
  <Svg {...p}>
    <rect x="2.8" y="4.4" width="18.4" height="15.2" rx="2.6" />
    <path d="M7.9 4.4v15.2M16.1 4.4v15.2M2.8 12h18.4" />
    <path d="M2.8 8.2h5.1M2.8 15.8h5.1M16.1 8.2h5.1M16.1 15.8h5.1" />
  </Svg>
);

export const IconCaptions = (p: IconProps) => (
  <Svg {...p}>
    <rect x="2.8" y="4.8" width="18.4" height="14.4" rx="3.2" />
    <path d="M10.1 10.3a2.7 2.7 0 1 0 0 3.9" />
    <path d="M17.2 10.3a2.7 2.7 0 1 0 0 3.9" />
  </Svg>
);

export const IconSpark = (p: IconProps) => (
  <Svg {...p}>
    <path d="M10.4 2.9 12.2 7.8 17.1 9.6 12.2 11.4 10.4 16.3 8.6 11.4 3.7 9.6 8.6 7.8 10.4 2.9Z" />
    <path d="M17.6 14.2 18.6 16.8 21.2 17.8 18.6 18.8 17.6 21.4 16.6 18.8 14 17.8 16.6 16.8 17.6 14.2Z" />
  </Svg>
);

export const IconMegaphone = (p: IconProps) => (
  <Svg {...p}>
    <path d="M4.2 10.4v3.2a1.9 1.9 0 0 0 1.9 1.9h1.6l7.6 4.3a.9.9 0 0 0 1.4-.8V5a.9.9 0 0 0-1.4-.8L7.7 8.5H6.1a1.9 1.9 0 0 0-1.9 1.9Z" />
    <path d="M7.7 8.5v7" />
    <path d="M19.3 9.4a3.6 3.6 0 0 1 0 5.2" />
  </Svg>
);

export const IconVolume = (p: IconProps) => (
  <Svg {...p}>
    <path d="M4.4 9.4v5.2a1.5 1.5 0 0 0 1.5 1.5h1.9l4.4 3.6a.8.8 0 0 0 1.3-.6V4.9a.8.8 0 0 0-1.3-.6L7.8 7.9H5.9a1.5 1.5 0 0 0-1.5 1.5Z" />
    <path d="M16.4 9.6a3.4 3.4 0 0 1 0 4.8" />
    <path d="M18.9 7.1a6.9 6.9 0 0 1 0 9.8" />
  </Svg>
);

export const IconVolumeMute = (p: IconProps) => (
  <Svg {...p}>
    <path d="M4.4 9.4v5.2a1.5 1.5 0 0 0 1.5 1.5h1.9l4.4 3.6a.8.8 0 0 0 1.3-.6V4.9a.8.8 0 0 0-1.3-.6L7.8 7.9H5.9a1.5 1.5 0 0 0-1.5 1.5Z" />
    <path d="M16.6 10.2 20.8 14.4M20.8 10.2 16.6 14.4" />
  </Svg>
);

export const IconMusic = (p: IconProps) => (
  <Svg {...p}>
    <path d="M9.2 17.6V6.1l10-1.9v11.5" />
    <circle cx="6.6" cy="17.6" r="2.6" />
    <circle cx="16.6" cy="15.7" r="2.6" />
  </Svg>
);

export const IconUpload = (p: IconProps) => (
  <Svg {...p}>
    <path d="M12 15.4V3.8" />
    <path d="M7.6 8.2 12 3.8l4.4 4.4" />
    <path d="M4.4 15.4v2.6a2.4 2.4 0 0 0 2.4 2.4h10.4a2.4 2.4 0 0 0 2.4-2.4v-2.6" />
  </Svg>
);

export const IconDownload = (p: IconProps) => (
  <Svg {...p}>
    <path d="M12 3.8v11.6" />
    <path d="M7.6 11 12 15.4 16.4 11" />
    <path d="M4.6 20.2h14.8" />
  </Svg>
);

export const IconExport = (p: IconProps) => (
  <Svg {...p}>
    <path d="M13.4 3.6H6.6A2.4 2.4 0 0 0 4.2 6v12a2.4 2.4 0 0 0 2.4 2.4h10.8A2.4 2.4 0 0 0 19.8 18v-6.6" />
    <path d="M20.2 3.8h-5.4M20.2 3.8v5.4M20.2 3.8 11.6 12.4" />
  </Svg>
);

/* ----------------------------------------------------------------- feedback */

export const IconAlert = (p: IconProps) => (
  <Svg {...p}>
    <path d="M12 4.2 21 19.4a1 1 0 0 1-.9 1.5H3.9a1 1 0 0 1-.9-1.5L12 4.2Z" />
    <path d="M12 10.2v4.2" />
    <path d="M12 17.6h.01" strokeWidth={2.2} />
  </Svg>
);

export const IconInfo = (p: IconProps) => (
  <Svg {...p}>
    <circle cx="12" cy="12" r="8.6" />
    <path d="M12 11.2v5" />
    <path d="M12 7.9h.01" strokeWidth={2.2} />
  </Svg>
);

export const IconSpinner = ({ size = 18, className = "", ...rest }: IconProps) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth={2}
    strokeLinecap="round"
    className={`animate-spin ${className}`}
    aria-hidden="true"
    focusable="false"
    {...rest}
  >
    <circle cx="12" cy="12" r="8.6" opacity="0.22" />
    <path d="M20.6 12A8.6 8.6 0 0 0 12 3.4" />
  </svg>
);

/* -------------------------------------------------------------------- chrome */

export const IconChevronDown = (p: IconProps) => (
  <Svg {...p}>
    <path d="M6.4 9.4 12 15l5.6-5.6" />
  </Svg>
);

export const IconKeyboard = (p: IconProps) => (
  <Svg {...p}>
    <rect x="2.6" y="6.2" width="18.8" height="11.6" rx="2.4" />
    <path d="M6.6 10h.01M10 10h.01M13.4 10h.01M16.8 10h.01M8.4 14h7.2" strokeWidth={2} />
  </Svg>
);

export const IconLayers = (p: IconProps) => (
  <Svg {...p}>
    <path d="m12 3.4 8.4 4.3L12 12 3.6 7.7 12 3.4Z" />
    <path d="m3.6 12.3 8.4 4.3 8.4-4.3" />
    <path d="m3.6 16.6 8.4 4.3 8.4-4.3" />
  </Svg>
);

export const IconType = (p: IconProps) => (
  <Svg {...p}>
    <path d="M4.8 7.2V5.2h14.4v2" />
    <path d="M12 5.2v13.6" />
    <path d="M8.8 18.8h6.4" />
  </Svg>
);

export const IconBox = (p: IconProps) => (
  <Svg {...p}>
    <rect x="3.2" y="6.4" width="17.6" height="11.2" rx="2.6" />
    <path d="M7.8 12h8.4" strokeWidth={2} />
  </Svg>
);

export const IconOutline = (p: IconProps) => (
  <Svg {...p}>
    <path d="M6.4 18.6 12 5.4l5.6 13.2" />
    <path d="M8.7 13.9h6.6" />
    <path d="M3.2 21.2h17.6" opacity="0.45" strokeDasharray="2 2.6" />
  </Svg>
);

export const IconPalette = (p: IconProps) => (
  <Svg {...p}>
    <path d="M12 3.4a8.6 8.6 0 0 0 0 17.2c1.2 0 1.9-.8 1.9-1.8 0-.5-.2-.9-.5-1.2-.3-.3-.5-.7-.5-1.2 0-1 .8-1.8 1.8-1.8h1.5a4.4 4.4 0 0 0 4.4-4.4C20.6 6.5 16.8 3.4 12 3.4Z" />
    <path d="M7.4 11h.01M10.2 7.7h.01M14.4 7.7h.01M17 11h.01" strokeWidth={2.2} />
  </Svg>
);

/* ------------------------------------------------------------ aspect ratios */

export const IconRatioPortrait = (p: IconProps) => (
  <Svg {...p}>
    <rect x="7.6" y="2.8" width="8.8" height="18.4" rx="2.2" />
  </Svg>
);

export const IconRatioSquare = (p: IconProps) => (
  <Svg {...p}>
    <rect x="4.2" y="4.2" width="15.6" height="15.6" rx="2.2" />
  </Svg>
);

export const IconRatioLandscape = (p: IconProps) => (
  <Svg {...p}>
    <rect x="2.2" y="7.2" width="19.6" height="9.6" rx="2.2" />
  </Svg>
);

/* -------------------------------------------------------- caption placement */

export function IconAlignFrame({
  align,
  size = 18,
  ...rest
}: IconProps & { align: "top" | "center" | "bottom" }) {
  const y = align === "top" ? 6.2 : align === "center" ? 10.7 : 15.2;
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      {...rest}
    >
      <rect x="4.4" y="2.8" width="15.2" height="18.4" rx="2.4" opacity="0.5" />
      <rect
        x="7.4"
        y={y}
        width="9.2"
        height="2.6"
        rx="1.3"
        fill="currentColor"
        stroke="none"
      />
    </svg>
  );
}

/* ------------------------------------------------------------------ panels */

export const IconPanelLeft = (p: IconProps) => (
  <Svg {...p}>
    <rect x="2.8" y="4.8" width="18.4" height="14.4" rx="3.2" />
    <path d="M9.6 4.8v14.4" />
  </Svg>
);

export const IconPanelRight = (p: IconProps) => (
  <Svg {...p}>
    <rect x="2.8" y="4.8" width="18.4" height="14.4" rx="3.2" />
    <path d="M14.4 4.8v14.4" />
  </Svg>
);

/* ------------------------------------------------------- track management */

export const IconEye = (p: IconProps) => (
  <Svg {...p}>
    <path d="M2.8 12s3.4-6.2 9.2-6.2S21.2 12 21.2 12s-3.4 6.2-9.2 6.2S2.8 12 2.8 12Z" />
    <circle cx="12" cy="12" r="2.7" />
  </Svg>
);

export const IconEyeOff = (p: IconProps) => (
  <Svg {...p}>
    <path d="M4.5 4.5l15 15" />
    <path d="M9.6 5.3A10.6 10.6 0 0 1 12 5c5.8 0 9.2 7 9.2 7a17 17 0 0 1-2.8 3.7M6.4 6.9A16 16 0 0 0 2.8 12s3.4 7 9.2 7a8.9 8.9 0 0 0 3.8-.9" />
    <path d="M9.9 10.2a2.7 2.7 0 0 0 3.9 3.8" />
  </Svg>
);

export const IconLock = (p: IconProps) => (
  <Svg {...p}>
    <rect x="5" y="10.4" width="14" height="9.6" rx="2" />
    <path d="M8.2 10.4V7.8a3.8 3.8 0 0 1 7.6 0v2.6" />
    <path d="M12 14v2.4" />
  </Svg>
);

export const IconLockOpen = (p: IconProps) => (
  <Svg {...p}>
    <rect x="5" y="10.4" width="14" height="9.6" rx="2" />
    <path d="M8.2 10.4V7.8a3.8 3.8 0 0 1 7.5-.8" />
    <path d="M12 14v2.4" />
  </Svg>
);

export const IconArrowUp = (p: IconProps) => (
  <Svg {...p}>
    <path d="M12 19V5M5.8 11.2 12 5l6.2 6.2" />
  </Svg>
);

export const IconArrowDown = (p: IconProps) => (
  <Svg {...p}>
    <path d="M12 5v14M18.2 12.8 12 19l-6.2-6.2" />
  </Svg>
);

export const IconImage = (p: IconProps) => (
  <Svg {...p}>
    <rect x="3.4" y="4.4" width="17.2" height="15.2" rx="2.2" />
    <circle cx="9" cy="9.6" r="1.7" />
    <path d="m4.6 17.6 4.8-4.6 3.2 3 3-2.8 4 3.8" />
  </Svg>
);

/** Magnet — snapping. The two poles read at 14px where a horseshoe outline
 *  alone collapses into a blob. */
export const IconMagnet = (p: IconProps) => (
  <Svg {...p}>
    <path d="M6 19v-7a6 6 0 0 1 12 0v7" />
    <path d="M6 15.4h4.4M13.6 15.4H18" />
  </Svg>
);

export const IconCopy = (p: IconProps) => (
  <Svg {...p}>
    <rect x="8.6" y="8.6" width="11" height="11" rx="2.2" />
    <path d="M15.4 5.4H6.6a2.2 2.2 0 0 0-2.2 2.2v8.8" />
  </Svg>
);

/* ----------------------------------------------------------- studio / hub */

export const IconGrid = (p: IconProps) => (
  <Svg {...p}>
    <rect x="3.5" y="3.5" width="7" height="7" rx="1.6" />
    <rect x="13.5" y="3.5" width="7" height="7" rx="1.6" />
    <rect x="3.5" y="13.5" width="7" height="7" rx="1.6" />
    <rect x="13.5" y="13.5" width="7" height="7" rx="1.6" />
  </Svg>
);

export const IconSearch = (p: IconProps) => (
  <Svg {...p}>
    <circle cx="10.8" cy="10.8" r="6.8" />
    <path d="m16 16 4.4 4.4" />
  </Svg>
);

export const IconChevronRight = (p: IconProps) => (
  <Svg {...p}>
    <path d="M9.4 6.4 15 12l-5.6 5.6" />
  </Svg>
);

export const IconSliders = (p: IconProps) => (
  <Svg {...p}>
    <path d="M4 7h4m4 0h8M4 12h10m4 0h2M4 17h6m4 0h6" />
    <circle cx="10" cy="7" r="2" />
    <circle cx="16" cy="12" r="2" />
    <circle cx="12" cy="17" r="2" />
  </Svg>
);

export const IconReset = (p: IconProps) => (
  <Svg {...p}>
    <path d="M4.6 10.6A7.6 7.6 0 1 1 6.4 17" />
    <path d="M4.4 5.2v5.4h5.4" />
  </Svg>
);

export const IconTrimLeft = (p: IconProps) => (
  <Svg {...p}>
    <path d="M5 5v14" strokeWidth={2} />
    <path d="M19 12H9.5" />
    <path d="m13 8.5-3.5 3.5 3.5 3.5" />
  </Svg>
);

export const IconTrimRight = (p: IconProps) => (
  <Svg {...p}>
    <path d="M19 5v14" strokeWidth={2} />
    <path d="M5 12h9.5" />
    <path d="m11 8.5 3.5 3.5-3.5 3.5" />
  </Svg>
);

export const IconEdit = (p: IconProps) => (
  <Svg {...p}>
    <path d="M15.8 4.4a2.2 2.2 0 0 1 3.1 3.1L8.4 18l-4.2 1.1L5.3 15 15.8 4.4Z" />
  </Svg>
);

export const IconArrowLeft = (p: IconProps) => (
  <Svg {...p}>
    <path d="M19 12H5M11.2 5.8 5 12l6.2 6.2" />
  </Svg>
);

export const IconMore = (p: IconProps) => (
  <Svg {...p}>
    <circle cx="6" cy="12" r="1.4" fill="currentColor" stroke="none" />
    <circle cx="12" cy="12" r="1.4" fill="currentColor" stroke="none" />
    <circle cx="18" cy="12" r="1.4" fill="currentColor" stroke="none" />
  </Svg>
);
