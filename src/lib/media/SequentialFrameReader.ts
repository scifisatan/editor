/**
 * SequentialFrameReader — shared, worker-safe frame serving for one video
 * track's VideoSampleSink.
 *
 * Design invariants:
 *  - A single decode iterator stays alive during continuous playback; its
 *    position is bounded to ~LOOKAHEAD_US ahead of the requested time, so
 *    decoding never "runs away" from the playhead.
 *  - A small buffer of decoded frames is kept around the requested time.
 *    Repeated requests for the same time serve the same frame (stable pause).
 *  - Only genuine backward jumps (beyond the serve window) or big forward
 *    jumps restart the decoder via keyframe seek.
 *
 * Bitmap ownership:
 *  - Frames evicted from the buffer are handed to `onFrame` (callee owns them
 *    — cache or close).
 *  - The returned bitmap is a fresh clone the caller must close.
 */
import type { VideoSampleSink } from "mediabunny";

export interface PulledFrame {
  bitmap: ImageBitmap;
  tsUs: number;
}

export type FrameCacheSink = (tsUs: number, bitmap: ImageBitmap) => void;
export type ExactDecoder = (tsUs: number) => Promise<ImageBitmap | null>;

const SERVE_WINDOW_US = 150_000; // max |served - requested| before exact seek
const LOOKAHEAD_US = 80_000; // keep frames decoded up to target + this
const BACKWARD_RESTART_US = SERVE_WINDOW_US; // restart when buffer is past this
const FORWARD_RESTART_US = 600_000; // big forward jump: keyframe seek wins
const MAX_BUFFER = 16;

export interface SequentialFrameReaderOptions {
  /**
   * Optional upper bound on the decoded bitmap's longest edge (px).
   * Preview readers set this to match the stage so 4K/high-res footage is
   * downscaled during decode instead of allocating and compositing full-res
   * textures on every layer. Export omits it to stay full-resolution.
   */
  maxDimension?: number;
  resizeQuality?: ResizeQuality;
}

/**
 * Computes exact aspect-preserving target dimensions when `srcW × srcH`
 * exceeds `maxDimension`, or null when no downscale is needed.
 */
export function computeResizeDimensions(
  srcW: number,
  srcH: number,
  maxDimension?: number,
): { resizeWidth: number; resizeHeight: number } | null {
  if (!maxDimension || maxDimension <= 0 || srcW <= 0 || srcH <= 0) return null;
  const longEdge = Math.max(srcW, srcH);
  if (longEdge <= maxDimension) return null;
  const scale = maxDimension / longEdge;
  return {
    resizeWidth: Math.max(2, Math.round(srcW * scale)),
    resizeHeight: Math.max(2, Math.round(srcH * scale)),
  };
}

let scratchCanvas: OffscreenCanvas | null = null;
let scratchCtx: OffscreenCanvasRenderingContext2D | null = null;
let scratchCtor: typeof OffscreenCanvas | null = null;

function drawRotatedSampleToBitmap(
  sample: import("mediabunny").VideoSample,
  targetW: number,
  targetH: number,
  resizeQuality: ResizeQuality,
): ImageBitmap | null {
  if (typeof OffscreenCanvas === "undefined") return null;
  if (!scratchCanvas || !scratchCtx || scratchCtor !== OffscreenCanvas) {
    scratchCanvas = new OffscreenCanvas(targetW, targetH);
    scratchCtx = scratchCanvas.getContext("2d");
    scratchCtor = OffscreenCanvas;
  } else if (scratchCanvas.width !== targetW || scratchCanvas.height !== targetH) {
    scratchCanvas.width = targetW;
    scratchCanvas.height = targetH;
  }
  if (!scratchCtx || typeof scratchCanvas.transferToImageBitmap !== "function") {
    return null;
  }
  try {
    if (resizeQuality === "pixelated") {
      scratchCtx.imageSmoothingEnabled = false;
    } else {
      scratchCtx.imageSmoothingEnabled = true;
      scratchCtx.imageSmoothingQuality = resizeQuality;
    }
    if (sample.hasAlpha) {
      scratchCtx.clearRect(0, 0, targetW, targetH);
    }
    sample.draw(scratchCtx, 0, 0, targetW, targetH);
    return scratchCanvas.transferToImageBitmap();
  } catch (err) {
    scratchCanvas = null;
    scratchCtx = null;
    scratchCtor = null;
    throw err;
  }
}

export async function videoSampleToBitmap(
  sample: import("mediabunny").VideoSample,
  maxDimension?: number,
  resizeQuality: ResizeQuality = "medium",
): Promise<ImageBitmap> {
  const dispW = sample.displayWidth || sample.codedWidth || 0;
  const dispH = sample.displayHeight || sample.codedHeight || 0;
  const resize = computeResizeDimensions(dispW, dispH, maxDimension);
  const rotation = (((sample.rotation ?? 0) % 360) + 360) % 360;

  if (rotation !== 0 && dispW > 0 && dispH > 0) {
    // WebCodecs decodes frames in raw sensor/coded orientation; container
    // rotation metadata lives on `sample.rotation` and is ignored by
    // `createImageBitmap(videoFrame)`. Bake the rotation (and any preview
    // downscale) via `sample.draw()` on a worker-safe OffscreenCanvas so both
    // preview and export composite an upright ImageBitmap with display
    // dimensions matching `asset.metadata.width × height` (INV-DECODE-004).
    const targetW = Math.max(1, Math.round(resize ? resize.resizeWidth : dispW));
    const targetH = Math.max(1, Math.round(resize ? resize.resizeHeight : dispH));
    const rotated = drawRotatedSampleToBitmap(sample, targetW, targetH, resizeQuality);
    if (rotated) return rotated;
  }

  const source = sample.toCanvasImageSource();
  const unrotatedResize =
    rotation % 180 === 0
      ? resize
      : computeResizeDimensions(
          sample.codedWidth || dispH,
          sample.codedHeight || dispW,
          maxDimension,
        );
  if (unrotatedResize) {
    return await createImageBitmap(source as ImageBitmapSource, {
      resizeWidth: unrotatedResize.resizeWidth,
      resizeHeight: unrotatedResize.resizeHeight,
      resizeQuality,
    });
  }
  return await createImageBitmap(source as ImageBitmapSource);
}

export class SequentialFrameReader {
  private iterator: AsyncGenerator<PulledFrame, void, unknown> | null = null;
  private buffer: PulledFrame[] = [];
  private pendingSeekUs = 0;
  private maxDimension?: number;
  private resizeQuality: ResizeQuality;
  /**
   * Re-entrancy lock (H4): the compositor resolves frames via Promise.all,
   * so two clips sharing one asset can call readAt concurrently. readAt
   * mutates the iterator and buffer across await points — serialize every
   * call behind a per-reader promise chain.
   */
  private queue: Promise<unknown> = Promise.resolve();

  constructor(
    private sink: VideoSampleSink,
    options?: SequentialFrameReaderOptions,
  ) {
    this.maxDimension = options?.maxDimension;
    this.resizeQuality = options?.resizeQuality ?? "medium";
  }

  /** Updates the decode resize ceiling for subsequent frames without resetting the iterator. */
  setMaxDimension(maxDimension?: number): void {
    this.maxDimension = maxDimension;
  }

  // -------------------------------------------------------------------------
  // Internals
  // -------------------------------------------------------------------------

  private ensureIterator(): void {
    if (this.iterator) return;
    const startSec = Math.max(0, this.pendingSeekUs) / 1e6 - 0.05;
    this.iterator = this.wrap(this.sink.samples(startSec));
  }

  private wrap(
    raw: AsyncGenerator<import("mediabunny").VideoSample, void, unknown>,
  ): AsyncGenerator<PulledFrame, void, unknown> {
    const getMaxDim = () => this.maxDimension;
    const resizeQuality = this.resizeQuality;
    async function* gen() {
      try {
        for (;;) {
          let res: IteratorResult<import("mediabunny").VideoSample>;
          try {
            res = await raw.next();
          } catch {
            return;
          }
          if (res.done || !res.value) return;
          const sample = res.value;
          const tsUs = Math.round(sample.timestamp * 1e6);
          let bitmap: ImageBitmap;
          try {
            bitmap = await videoSampleToBitmap(sample, getMaxDim(), resizeQuality);
          } catch {
            continue;
          } finally {
            sample.close();
          }
          yield { bitmap, tsUs };
        }
      } finally {
        raw.return?.(undefined).catch(() => {});
      }
    }
    return gen();
  }

  private async pullRaw(): Promise<PulledFrame | null> {
    this.ensureIterator();
    if (!this.iterator) return null;
    const res = await this.iterator
      .next()
      .catch(() => ({ done: true, value: undefined }) as IteratorReturnResult<void>);
    if (res.done || !res.value) {
      this.iterator = null;
      return null;
    }
    return res.value;
  }

  /** Current decode position: last buffered frame, or the pending seek point. */
  private positionUs(): number {
    return this.buffer.length
      ? this.buffer[this.buffer.length - 1].tsUs
      : this.pendingSeekUs;
  }

  private restart(atUs: number): void {
    this.close();
    this.pendingSeekUs = atUs;
  }

  // -------------------------------------------------------------------------
  // Public API
  // -------------------------------------------------------------------------

  close(): void {
    this.iterator?.return?.(undefined).catch(() => {});
    this.iterator = null;
    for (const f of this.buffer) f.bitmap.close();
    this.buffer = [];
  }

  /**
   * Returns the decoded frame closest to `targetUs`.
   * See module docs for buffering and ownership semantics.
   */
  readAt(
    targetUs: number,
    onFrame: FrameCacheSink,
    decodeExact: ExactDecoder,
  ): Promise<ImageBitmap | null> {
    const run = this.queue.then(() =>
      this._readAt(targetUs, onFrame, decodeExact),
    );
    this.queue = run.catch(() => {});
    return run;
  }

  private async _readAt(
    targetUs: number,
    onFrame: FrameCacheSink,
    decodeExact: ExactDecoder,
  ): Promise<ImageBitmap | null> {
    // Decoder over-run: every buffered frame is far ahead of the request —
    // the playhead moved backwards. Snap back via keyframe seek.
    if (this.buffer.length > 0 && this.buffer[0].tsUs > targetUs + BACKWARD_RESTART_US) {
      this.restart(targetUs);
    }
    // Big forward jump: linear catch-up would decode hundreds of frames;
    // a keyframe seek is faster and deterministic.
    if (this.positionUs() < targetUs - FORWARD_RESTART_US) {
      this.restart(targetUs);
    }

    // Evict buffered frames far behind the target; hand them to the cache.
    while (
      this.buffer.length > 0 &&
      this.buffer[0].tsUs < targetUs - SERVE_WINDOW_US
    ) {
      const f = this.buffer.shift()!;
      onFrame(f.tsUs, f.bitmap);
    }

    // Fill the lookahead window.
    while (this.buffer.length < MAX_BUFFER) {
      if (this.positionUs() > targetUs + LOOKAHEAD_US) break;
      const frame = await this.pullRaw();
      if (!frame) break; // stream ended
      this.buffer.push(frame);
    }

    // Serve the closest buffered frame within the window.
    if (this.buffer.length > 0) {
      let bestIdx = 0;
      let bestDist = Infinity;
      for (let i = 0; i < this.buffer.length; i++) {
        const d = Math.abs(this.buffer[i].tsUs - targetUs);
        if (d < bestDist) {
          bestDist = d;
          bestIdx = i;
        }
      }
      if (bestDist <= SERVE_WINDOW_US) {
        return createImageBitmap(this.buffer[bestIdx].bitmap);
      }
    }

    // Nothing usable buffered (e.g. end of stream or post-restart gap).
    this.restart(targetUs);
    return decodeExact(targetUs);
  }
}
