/**
 * Text rendering for captions and text overlays (hooks / CTA / generic text).
 *
 * Pure canvas code with zero DOM dependencies so the exact same implementation
 * runs in the main thread (preview) and inside workers (export).
 */
import type { CaptionStyle, CaptionWord, TextOverlayData } from "../editor/model/types";

export type AnyCanvasCtx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

const DEFAULT_MAX_WIDTH_FRACTION = 0.86;

interface LaidOutWord {
  text: string;
  x: number; // relative to line left
  width: number;
  word?: CaptionWord;
}

interface LaidOutLine {
  words: LaidOutWord[];
  width: number;
}

function fontString(family: string, weight: number, sizePx: number): string {
  return `${weight} ${sizePx}px ${family}`;
}

function transform(text: string, mode?: "none" | "uppercase"): string {
  return mode === "uppercase" ? text.toUpperCase() : text;
}

function layoutWords(
  ctx: AnyCanvasCtx,
  rawWords: string[],
  maxWidthPx: number,
  spaceWidth: number,
  words?: CaptionWord[],
): LaidOutLine[] {
  const lines: LaidOutLine[] = [];
  let line: LaidOutWord[] = [];
  let lineWidth = 0;

  const pushLine = () => {
    if (line.length === 0) return;
    lines.push({
      words: line,
      width: lineWidth - spaceWidth, // trailing space removed
    });
    line = [];
    lineWidth = 0;
  };

  rawWords.forEach((raw, i) => {
    const w = ctx.measureText(raw).width;
    if (line.length > 0 && lineWidth + w > maxWidthPx) {
      pushLine();
    }
    line.push({ text: raw, x: lineWidth, width: w, word: words?.[i] });
    lineWidth += w + spaceWidth;
  });
  pushLine();
  return lines;
}

function roundRect(
  ctx: AnyCanvasCtx,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function easeOutBack(t: number): number {
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
}

function clamp01(v: number): number {
  return Math.min(1, Math.max(0, v));
}

// ---------------------------------------------------------------------------
// Captions
// ---------------------------------------------------------------------------

export interface CaptionRenderOptions {
  /** Local time within the caption clip, us. */
  localTimeUs: number;
  /** Absolute time on the timeline, us (for word timings). */
  absoluteTimeUs: number;
  positionY?: number;
  fadeInUs?: number;
}

export function drawCaption(
  ctx: AnyCanvasCtx,
  canvasW: number,
  canvasH: number,
  text: string,
  words: CaptionWord[] | undefined,
  style: CaptionStyle,
  opts: CaptionRenderOptions,
): void {
  const fontSizePx = Math.max(8, style.fontSize * canvasH);
  const fontWeight = style.fontWeight ?? 700;
  ctx.save();
  ctx.textBaseline = "middle";
  ctx.textAlign = "left";
  ctx.font = fontString(style.fontFamily, fontWeight, fontSizePx);

  const spaceWidth = ctx.measureText(" ").width;
  const rawWords = transform(text, style.textTransform).split(/\s+/).filter(Boolean);
  const maxWidthPx = canvasW * DEFAULT_MAX_WIDTH_FRACTION;
  const lines = layoutWords(ctx, rawWords, maxWidthPx, spaceWidth, words);

  const lineHeight = fontSizePx * 1.22;
  const totalHeight = lines.length * lineHeight;
  const centerY = canvasH * (opts.positionY ?? 0.85);
  const top = centerY - totalHeight / 2;

  // Background box behind everything ("Box" style).
  if (style.backgroundColor) {
    const padX = style.backgroundPadding?.x ?? (style.backgroundCornerRadius ? 24 : 0);
    const padY = style.backgroundPadding?.y ?? (style.backgroundCornerRadius ? 14 : 0);
    const boxW = Math.max(...lines.map((l) => l.width)) + padX * 2;
    const boxH = totalHeight + padY * 2;
    ctx.fillStyle = style.backgroundColor;
    roundRect(ctx, canvasW / 2 - boxW / 2, top - padY, boxW, boxH, style.backgroundCornerRadius ?? 0);
    ctx.fill();
  }

  // Entrance fade.
  const fadeIn = clamp01(opts.localTimeUs / (opts.fadeInUs ?? 150_000));
  ctx.globalAlpha *= fadeIn;

  const nowUs = opts.absoluteTimeUs;
  const anim = style.animation ?? "none";

  lines.forEach((line, li) => {
    const lineTop = top + li * lineHeight;
    const startX = canvasW / 2 - line.width / 2;

    for (const laid of line.words) {
      const isActive = !!laid.word && nowUs >= laid.word.startUs && nowUs < laid.word.endUs;
      const isPast = !!laid.word && nowUs >= laid.word.endUs;

      let color = style.color;
      let scale = 1;
      switch (anim) {
        case "highlight":
          if (isActive && style.activeWord?.color) color = style.activeWord.color;
          break;
        case "karaoke":
          if ((isActive || isPast) && style.activeWord?.color) color = style.activeWord.color;
          break;
        case "pop":
          if (isActive && style.activeWord?.scale) scale = style.activeWord.scale;
          if (isActive && style.activeWord?.color) color = style.activeWord.color;
          break;
        default:
          break;
      }

      const cx = startX + laid.x + laid.width / 2;
      const cy = lineTop + lineHeight / 2;

      ctx.save();
      ctx.translate(cx, cy);
      ctx.scale(scale, scale);
      ctx.font = fontString(style.fontFamily, fontWeight, fontSizePx);
      ctx.fillStyle = color;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";

      if (style.strokeColor && style.strokeWidth) {
        ctx.lineWidth = style.strokeWidth;
        ctx.strokeStyle = style.strokeColor;
        ctx.lineJoin = "round";
        ctx.strokeText(laid.text, 0, 0);
      }
      ctx.fillText(laid.text, 0, 0);
      ctx.restore();
    }
  });

  ctx.restore();
}

// ---------------------------------------------------------------------------
// Text overlays (hook / CTA / generic text)
// ---------------------------------------------------------------------------

export function drawTextOverlay(
  ctx: AnyCanvasCtx,
  canvasW: number,
  canvasH: number,
  overlay: TextOverlayData,
  localTimeUs: number,
): void {
  const fontSizePx = Math.max(8, overlay.style.fontSize * canvasH);
  ctx.save();

  // Entrance animation (first 350ms).
  let alpha = 1;
  let offsetY = 0;
  let scale = 1;
  const t = clamp01(localTimeUs / 350_000);
  switch (overlay.animation ?? "fade-in") {
    case "fade-in":
      alpha = t;
      break;
    case "slide-up":
      alpha = t;
      offsetY = (1 - easeOutCubic(t)) * fontSizePx * 1.2;
      break;
    case "pop-in":
      alpha = t;
      scale = 0.7 + 0.3 * easeOutBack(t);
      break;
    default:
      break;
  }

  ctx.globalAlpha *= alpha;
  ctx.translate(canvasW * overlay.position.x, canvasH * overlay.position.y + offsetY);
  ctx.scale(scale, scale);

  ctx.textAlign = overlay.style.textAlign === "center" ? "center" : overlay.style.textAlign;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font = fontString(overlay.style.fontFamily, overlay.style.fontWeight, fontSizePx);

  const maxWidthPx = canvasW * (overlay.maxWidth ?? DEFAULT_MAX_WIDTH_FRACTION);
  const spaceWidth = ctx.measureText(" ").width;
  const lines = layoutWords(
    ctx,
    overlay.text.split(/\s+/).filter(Boolean),
    maxWidthPx,
    spaceWidth,
    undefined,
  );
  const lineHeight = fontSizePx * 1.15;
  const totalH = lines.length * lineHeight;

  if (overlay.style.backgroundColor) {
    const padX = 26;
    const padY = 14;
    const boxW = Math.max(...lines.map((l) => l.width)) + padX * 2;
    ctx.fillStyle = overlay.style.backgroundColor;
    roundRect(ctx, -boxW / 2, -totalH / 2 - padY, boxW, totalH + padY * 2, 16);
    ctx.fill();
  }

  lines.forEach((line, i) => {
    const cy = -totalH / 2 + i * lineHeight + lineHeight / 2;
    const startX =
      overlay.style.textAlign === "center"
        ? -line.width / 2
        : overlay.style.textAlign === "right"
          ? -line.width
          : 0;
    ctx.textAlign = "left";
    if (overlay.style.strokeColor && overlay.style.strokeWidth) {
      ctx.lineWidth = overlay.style.strokeWidth;
      ctx.strokeStyle = overlay.style.strokeColor;
      ctx.lineJoin = "round";
      ctx.strokeText(line.words.map((w) => w.text).join(" "), startX, cy);
    }
    ctx.fillStyle = overlay.style.color;
    for (const w of line.words) {
      ctx.fillText(w.text, startX + w.x, cy);
    }
  });

  ctx.restore();
}

function easeOutCubic(t: number): number {
  return 1 - Math.pow(1 - t, 3);
}
