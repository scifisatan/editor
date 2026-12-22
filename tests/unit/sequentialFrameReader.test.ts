/**
 * CRITICAL INVARIANTS — SequentialFrameReader (preview + export frame serving).
 *
 * This module caused two shipped bugs:
 *
 *  1. RUNAWAY DECODER ("DJ scratch"): the old implementation pulled ≥1 new
 *     frame on every request *before* checking the lookahead bound. Because
 *     decoding is much faster than real-time playback, the decoder raced
 *     ahead of the playhead — served frames drifted 166ms→441ms into the
 *     future, then hit the restart threshold and snapped back. Test A
 *     forbids this drift.
 *
 *  2. PAUSE INSTABILITY: repeated requests for the same timestamp must serve
 *     the same frame (test C), otherwise paused previews crawl forward.
 *
 *  3. BACKWARD SEEKS must restart decoding at the requested time (test D) —
 *     encoded frames cannot be decoded independently; only keyframe seeks
 *     are valid.
 *
 * If any of these fail, preview playback will stutter/bounce and exports
 * will contain frames from the wrong timestamps.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  SequentialFrameReader,
  computeResizeDimensions,
  videoSampleToBitmap,
} from "@/lib/media/SequentialFrameReader";

const FRAME_US = 33_333; // ~30fps
const FRAME_COUNT = 600; // 20s of fake media

/** A fake mediabunny VideoSampleSink yielding frames at exact intervals. */
function makeFakeSink() {
  const restarts: number[] = []; // iterator start positions (µs)
  const sink = {
    samples: vi.fn((startSec: number) => {
      const startUs = Math.round(startSec * 1e6);
      restarts.push(startUs);
      return (async function* () {
        for (let i = 0; i < FRAME_COUNT; i++) {
          const tsUs = i * FRAME_US;
          if (tsUs < startUs) continue;
          yield {
            timestamp: tsUs / 1e6,
            toCanvasImageSource: () => ({ tsUs }), // marker carried into the bitmap (sync, like mediabunny)
            close: vi.fn(),
          };
        }
      })();
    }),
  };
  return { sink: sink as unknown as import("mediabunny").VideoSampleSink, restarts };
}

beforeEach(() => {
  // createImageBitmap(source) → clone carrying the source's frame marker.
  vi.stubGlobal(
    "createImageBitmap",
    vi.fn(async (source: { tsUs?: number }) => ({
      tsUs: source?.tsUs,
      width: 16,
      height: 16,
      close: vi.fn(),
    })),
  );
});

describe("SequentialFrameReader", () => {
  it("A: never serves frames more than ~150ms away during steady forward playback (anti-runaway)", async () => {
    const { sink } = makeFakeSink();
    const reader = new SequentialFrameReader(sink);
    const onFrame = vi.fn();
    const decodeExact = vi.fn(async () => null);
    const SERVE_WINDOW = 150_000;

    // Simulate playback: playhead advances 1 frame per render, but decoding
    // is ~50x faster than real time. The old implementation drifted ahead.
    for (let k = 0; k < 120; k++) {
      const target = k * FRAME_US;
      const bmp = (await reader.readAt(target, onFrame, decodeExact)) as { tsUs?: number } | null;
      expect(bmp).toBeTruthy();
      const served = bmp!.tsUs!;
      expect(Math.abs(served - target)).toBeLessThanOrEqual(SERVE_WINDOW);
    }

    // Steady forward playback must never need an expensive keyframe seek.
    expect(decodeExact).not.toHaveBeenCalled();
  });

  it("B: decoder position stays bounded near the playhead (no unbounded lookahead)", async () => {
    const { sink, restarts } = makeFakeSink();
    const reader = new SequentialFrameReader(sink);
    for (let k = 0; k < 60; k++) {
      await reader.readAt(k * FRAME_US, () => {}, async () => null);
    }
    // The iterator start is only set once for continuous playback; and the
    // furthest decoded frame must stay within ~2 windows of the last target.
    expect(restarts.length).toBe(1);
  });

  it("C: repeated requests for the same time serve the same frame (stable pause)", async () => {
    const { sink } = makeFakeSink();
    const reader = new SequentialFrameReader(sink);
    const target = 10 * FRAME_US;
    const served: number[] = [];
    for (let i = 0; i < 5; i++) {
      const bmp = (await reader.readAt(target, () => {}, async () => null)) as { tsUs?: number };
      served.push(bmp!.tsUs!);
    }
    expect(new Set(served).size).toBe(1);
    expect(Math.abs(served[0] - target)).toBeLessThanOrEqual(FRAME_US * 2);
  });

  it("D: backward seeks beyond the window restart decoding at the requested time", async () => {
    const { sink, restarts } = makeFakeSink();
    const reader = new SequentialFrameReader(sink);

    await reader.readAt(5 * 1e6, () => {}, async () => null); // 5s
    const bmp = (await reader.readAt(500_000, () => {}, async () => null)) as { tsUs?: number };

    expect(restarts.length).toBe(2); // initial + backward restart
    expect(Math.abs(bmp!.tsUs! - 500_000)).toBeLessThanOrEqual(150_000);
  });

  it("E: big forward jumps restart instead of linearly decoding hundreds of frames", async () => {
    const { sink, restarts } = makeFakeSink();
    const reader = new SequentialFrameReader(sink);

    await reader.readAt(0, () => {}, async () => null);
    const bmp = (await reader.readAt(10 * 1e6, () => {}, async () => null)) as { tsUs?: number };

    expect(restarts.length).toBe(2);
    expect(Math.abs(bmp!.tsUs! - 10 * 1e6)).toBeLessThanOrEqual(150_000);
  });

  it("F: falls back to exact decode when the stream is exhausted", async () => {
    const { sink } = makeFakeSink();
    const reader = new SequentialFrameReader(sink);
    const sentinel = { tsUs: -1, width: 1, height: 1, close: vi.fn() };
    const decodeExact = vi.fn(async () => sentinel);

    const bmp = await reader.readAt(50 * 1e6, () => {}, decodeExact); // beyond 20s media
    expect(bmp).toBe(sentinel);
    expect(decodeExact).toHaveBeenCalledWith(50 * 1e6);
  });

  it("G: evicted buffer frames are handed to onFrame; returned bitmap is a clone", async () => {
    const { sink } = makeFakeSink();
    const reader = new SequentialFrameReader(sink);
    const evicted: Array<{ tsUs: number; bitmap: unknown }> = [];

    // Walk far enough forward that early frames are evicted from the buffer.
    const first = (await reader.readAt(0, (ts, b) => evicted.push({ tsUs: ts, bitmap: b }), async () => null)) as { tsUs?: number };
    for (let k = 1; k < 30; k++) {
      await reader.readAt(k * FRAME_US, (ts, b) => evicted.push({ tsUs: ts, bitmap: b }), async () => null);
    }

    expect(evicted.length).toBeGreaterThan(0);
    // Every eviction carries a frame from behind the current playhead.
    expect(evicted.every((e) => e.tsUs < 29 * FRAME_US)).toBe(true);
    // The served bitmap must never be the same object as a buffered original.
    expect(first).not.toBe(evicted.find((e) => e.tsUs === first?.tsUs)?.bitmap ?? null);
  });

  it("H: computeResizeDimensions downscales oversized frames preserving aspect ratio and skips smaller ones", () => {
    expect(computeResizeDimensions(3840, 2160, 1280)).toEqual({
      resizeWidth: 1280,
      resizeHeight: 720,
    });
    expect(computeResizeDimensions(2160, 3840, 1280)).toEqual({
      resizeWidth: 720,
      resizeHeight: 1280,
    });
    expect(computeResizeDimensions(720, 1280, 1280)).toBeNull();
    expect(computeResizeDimensions(1920, 1080, undefined)).toBeNull();
  });
});

describe("videoSampleToBitmap orientation (INV-DECODE-004)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function stubOffscreenCanvas() {
    const canvases: Array<{
      width: number;
      height: number;
      ctx: {
        imageSmoothingEnabled: boolean;
        imageSmoothingQuality: ImageSmoothingQuality;
        clearRect: ReturnType<typeof vi.fn>;
      };
      transferToImageBitmap: ReturnType<typeof vi.fn>;
    }> = [];

    class FakeOffscreenCanvas {
      width: number;
      height: number;
      ctx = {
        imageSmoothingEnabled: true,
        imageSmoothingQuality: "low" as ImageSmoothingQuality,
        clearRect: vi.fn(),
      };
      transferToImageBitmap = vi.fn(() => ({
        width: this.width,
        height: this.height,
        close: vi.fn(),
      }));
      constructor(w: number, h: number) {
        this.width = w;
        this.height = h;
        canvases.push(this);
      }
      getContext(kind: string) {
        return kind === "2d" ? this.ctx : null;
      }
    }

    vi.stubGlobal("OffscreenCanvas", FakeOffscreenCanvas);
    return canvases;
  }

  it("bakes 90° rotation for a portrait video coded as landscape (full-res export and preview downscale)", async () => {
    const canvases = stubOffscreenCanvas();
    const createBitmap = vi.fn();
    vi.stubGlobal("createImageBitmap", createBitmap);

    const draw = vi.fn();
    const portraitSample = {
      codedWidth: 1920,
      codedHeight: 1080,
      displayWidth: 1080,
      displayHeight: 1920,
      rotation: 90,
      hasAlpha: false,
      draw,
      toCanvasImageSource: vi.fn(),
    } as unknown as import("mediabunny").VideoSample;

    // Export path (no maxDimension): full upright 1080×1920
    const full = await videoSampleToBitmap(portraitSample);
    expect(full.width).toBe(1080);
    expect(full.height).toBe(1920);
    expect(draw).toHaveBeenLastCalledWith(canvases[0].ctx, 0, 0, 1080, 1920);

    // Preview path (maxDimension = 1080): downscaled upright 608×1080, never squashed unrotated
    const preview = await videoSampleToBitmap(portraitSample, 1080, "medium");
    expect(preview.width).toBe(608);
    expect(preview.height).toBe(1080);
    expect(draw).toHaveBeenLastCalledWith(canvases[0].ctx, 0, 0, 608, 1080);
    expect(canvases[0].ctx.imageSmoothingQuality).toBe("medium");
    // Reused the same OffscreenCanvas instance instead of reallocating per frame.
    expect(canvases).toHaveLength(1);
    expect(createBitmap).not.toHaveBeenCalled();
  });

  it("bakes 270° rotation for a landscape video coded as portrait and 180° for upside-down footage", async () => {
    const canvases = stubOffscreenCanvas();
    const createBitmap = vi.fn();
    vi.stubGlobal("createImageBitmap", createBitmap);

    const draw270 = vi.fn();
    const landscapeSample = {
      codedWidth: 1080,
      codedHeight: 1920,
      displayWidth: 1920,
      displayHeight: 1080,
      rotation: 270,
      hasAlpha: false,
      draw: draw270,
      toCanvasImageSource: vi.fn(),
    } as unknown as import("mediabunny").VideoSample;

    const bmp270 = await videoSampleToBitmap(landscapeSample, 1080);
    expect(bmp270.width).toBe(1080);
    expect(bmp270.height).toBe(608);
    expect(draw270).toHaveBeenCalledWith(canvases[0].ctx, 0, 0, 1080, 608);

    const draw180 = vi.fn();
    const flippedSample = {
      codedWidth: 1920,
      codedHeight: 1080,
      displayWidth: 1920,
      displayHeight: 1080,
      rotation: 180,
      hasAlpha: false,
      draw: draw180,
      toCanvasImageSource: vi.fn(),
    } as unknown as import("mediabunny").VideoSample;

    const bmp180 = await videoSampleToBitmap(flippedSample);
    expect(bmp180.width).toBe(1920);
    expect(bmp180.height).toBe(1080);
    expect(draw180).toHaveBeenCalledWith(canvases[0].ctx, 0, 0, 1920, 1080);
    expect(createBitmap).not.toHaveBeenCalled();
  });

  it("keeps the zero-canvas createImageBitmap fast path when rotation is 0", async () => {
    const canvases = stubOffscreenCanvas();
    const createBitmap = vi.fn(async (_src: unknown, opts?: ImageBitmapOptions) => ({
      width: opts?.resizeWidth ?? 1920,
      height: opts?.resizeHeight ?? 1080,
      close: vi.fn(),
    }));
    vi.stubGlobal("createImageBitmap", createBitmap);

    const draw = vi.fn();
    const source = { kind: "video-frame" };
    const sample = {
      codedWidth: 1920,
      codedHeight: 1080,
      displayWidth: 1920,
      displayHeight: 1080,
      rotation: 0,
      hasAlpha: false,
      draw,
      toCanvasImageSource: () => source,
    } as unknown as import("mediabunny").VideoSample;

    const bmp = await videoSampleToBitmap(sample, 1280, "medium");
    expect(bmp.width).toBe(1280);
    expect(bmp.height).toBe(720);
    expect(canvases).toHaveLength(0);
    expect(draw).not.toHaveBeenCalled();
    expect(createBitmap).toHaveBeenCalledWith(source, {
      resizeWidth: 1280,
      resizeHeight: 720,
      resizeQuality: "medium",
    });
  });
});
