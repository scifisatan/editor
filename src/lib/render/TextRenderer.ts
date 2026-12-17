/**
 * Text rendering for captions and text overlays (hooks / CTA / generic text).
 *
 * Pure canvas code with zero DOM dependencies so the exact same implementation
 * runs in the main thread (preview) and inside workers (export).
 */
import type { CaptionStyle, CaptionWord, TextOverlayData } from "../editor/model/types";

export type AnyCanvasCtx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

const DEFAULT_MAX_WIDTH_FRACTION = 0.86;

interface MeasuredWord {
  text: string;
  x: number; // relative to line left
  width: number;
  wordIndex: number;
}

interface MeasuredLine {
  words: MeasuredWord[];
  width: number;
  text: string;
}

interface CachedLayout {
  lines: MeasuredLine[];
  maxLineWidth: number;
}

const MAX_LAYOUT_CACHE_PER_CTX = 256;
/** Per-context layout cache: avoids re-running `ctx.measureText` on every word every frame. */
const layoutCacheByCtx = new WeakMap<object, Map<string, CachedLayout>>();

function fontString(family: string, weight: number, sizePx: number): string {
  return `${weight} ${sizePx}px ${family}`;
}

function transform(text: string, mode?: "none" | "uppercase"): string {
  return mode === "uppercase" ? text.toUpperCase() : text;
}

function getCachedLayout(
  ctx: AnyCanvasCtx,
  font: string,
  text: string,
  maxWidthPx: number,
): CachedLayout {
  let cache = layoutCacheByCtx.get(ctx as unknown as object);
  if (!cache) {
    cache = new Map();
    layoutCacheByCtx.set(ctx as unknown as object, cache);
  }
  const key = `${font}|${Math.round(maxWidthPx * 10)}|${text}`;
  const hit = cache.get(key);
  if (hit) return hit;

  const spaceWidth = ctx.measureText(" ").width;
  const rawWords = text.split(/\s+/).filter(Boolean);
  const lines: MeasuredLine[] = [];
  let line: MeasuredWord[] = [];
  let lineWidth = 0;
  let maxLineWidth = 0;

  const pushLine = () => {
    if (line.length === 0) return;
    const width = lineWidth - spaceWidth; // trailing space removed
    if (width > maxLineWidth) maxLineWidth = width;
    lines.push({
      words: line,
      width,
      text: line.map((w) => w.text).join(" "),
    });
    line = [];
    lineWidth = 0;
  };

  for (let i = 0; i < rawWords.length; i++) {
    const raw = rawWords[i];
    const w = ctx.measureText(raw).width;
    if (line.length > 0 && lineWidth + w > maxWidthPx) {
      pushLine();
    }
    line.push({ text: raw, x: lineWidth, width: w, wordIndex: i });
    lineWidth += w + spaceWidth;
  }
  pushLine();

  const layout: CachedLayout = { lines, maxLineWidth };
  if (cache.size >= MAX_LAYOUT_CACHE_PER_CTX) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey !== undefined) cache.delete(oldestKey);
  }
  cache.set(key, layout);
  return layout;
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
  /** Local time within the caption clip, us. Word timings are clip-relative
   *  and highlight against this clock. */
  localTimeUs: number;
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
  const font = fontString(style.fontFamily, fontWeight, fontSizePx);
  ctx.save();
  ctx.textBaseline = "middle";
  ctx.textAlign = "left";
  ctx.font = font;

  const transformedText = transform(text, style.textTransform);
  const maxWidthPx = canvasW * DEFAULT_MAX_WIDTH_FRACTION;
  const { lines, maxLineWidth } = getCachedLayout(ctx, font, transformedText, maxWidthPx);
  if (lines.length === 0) {
    ctx.restore();
    return;
  }

  const lineHeight = fontSizePx * 1.22;
  const totalHeight = lines.length * lineHeight;
  const centerY = canvasH * (opts.positionY ?? 0.85);
  const top = centerY - totalHeight / 2;

  // Background box behind everything ("Box" style).
  if (style.backgroundColor) {
    const padX = style.backgroundPadding?.x ?? (style.backgroundCornerRadius ? 24 : 0);
    const padY = style.backgroundPadding?.y ?? (style.backgroundCornerRadius ? 14 : 0);
    const boxW = maxLineWidth + padX * 2;
    const boxH = totalHeight + padY * 2;
    ctx.fillStyle = style.backgroundColor;
    roundRect(ctx, canvasW / 2 - boxW / 2, top - padY, boxW, boxH, style.backgroundCornerRadius ?? 0);
    ctx.fill();
  }

  // Entrance fade.
  const fadeIn = clamp01(opts.localTimeUs / (opts.fadeInUs ?? 150_000));
  ctx.globalAlpha *= fadeIn;

  const nowUs = opts.localTimeUs;
  const anim = style.animation ?? "none";
  const hasStroke = !!(style.strokeColor && style.strokeWidth);

  // Set shared text properties ONCE outside the word loop instead of
  // re-parsing `ctx.font` on every word every frame.
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  if (hasStroke) {
    ctx.lineWidth = style.strokeWidth!;
    ctx.strokeStyle = style.strokeColor!;
    ctx.lineJoin = "round";
  }

  for (let li = 0; li < lines.length; li++) {
    const line = lines[li];
    const lineTop = top + li * lineHeight;
    const startX = canvasW / 2 - line.width / 2;

    for (let wi = 0; wi < line.words.length; wi++) {
      const laid = line.words[wi];
      const wordTiming = words?.[laid.wordIndex];
      const isActive = !!wordTiming && nowUs >= wordTiming.startUs && nowUs < wordTiming.endUs;
      const isPast = !!wordTiming && nowUs >= wordTiming.endUs;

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
      if (scale !== 1) ctx.scale(scale, scale);
      ctx.fillStyle = color;

      if (hasStroke) {
        ctx.strokeText(laid.text, 0, 0);
      }
      ctx.fillText(laid.text, 0, 0);
      ctx.restore();
    }
  }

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
  const font = fontString(overlay.style.fontFamily, overlay.style.fontWeight, fontSizePx);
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
  if (scale !== 1) ctx.scale(scale, scale);

  ctx.textBaseline = "middle";
  ctx.font = font;

  const maxWidthPx = canvasW * (overlay.maxWidth ?? DEFAULT_MAX_WIDTH_FRACTION);
  const { lines, maxLineWidth } = getCachedLayout(ctx, font, overlay.text, maxWidthPx);
  if (lines.length === 0) {
    ctx.restore();
    return;
  }
  const lineHeight = fontSizePx * 1.15;
  const totalH = lines.length * lineHeight;

  if (overlay.style.backgroundColor) {
    const padX = 26;
    const padY = 14;
    const boxW = maxLineWidth + padX * 2;
    ctx.fillStyle = overlay.style.backgroundColor;
    roundRect(ctx, -boxW / 2, -totalH / 2 - padY, boxW, totalH + padY * 2, 16);
    ctx.fill();
  }

  const hasStroke = !!(overlay.style.strokeColor && overlay.style.strokeWidth);
  ctx.textAlign = "left";
  if (hasStroke) {
    ctx.lineWidth = overlay.style.strokeWidth!;
    ctx.strokeStyle = overlay.style.strokeColor!;
    ctx.lineJoin = "round";
  }
  ctx.fillStyle = overlay.style.color;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const cy = -totalH / 2 + i * lineHeight + lineHeight / 2;
    const startX =
      overlay.style.textAlign === "center"
        ? -line.width / 2
        : overlay.style.textAlign === "right"
          ? -line.width
          : 0;
    if (hasStroke) {
      ctx.strokeText(line.text, startX, cy);
    }
    for (const w of line.words) {
      ctx.fillText(w.text, startX + w.x, cy);
    }
  }

  ctx.restore();
}

function easeOutCubic(t: number): number {
  return 1 - Math.pow(1 - t, 3);
}
