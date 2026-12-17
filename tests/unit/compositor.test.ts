/**
 * CRITICAL INVARIANTS — Compositor.
 *
 * The compositor is shared by preview AND export. Two shipped bugs are
 * guarded here:
 *
 *  1. NON-ATOMIC RENDERS ("flicker"): the old implementation painted the
 *     black background first and *then* awaited the async frame decode.
 *     During playback every render showed black for the duration of the
 *     decode → black/white flicker. renderProject() must resolve ALL video
 *     frames before painting anything.
 *
 *  2. BROKEN COVER-FIT: the video used to be anchored to the canvas origin,
 *     showing only one quadrant. drawImageCover() must center the source.
 *
 * Preview and export must stay pixel-identical — never fork the render path.
 */
import { describe, expect, it, vi } from "vitest";
import { renderProject } from "@/lib/render/Compositor";
import type { AnyCanvasCtx } from "@/lib/render/TextRenderer";
import type { EditorProject } from "@/lib/editor/model/types";

const W = 1080;
const H = 1920;

/** Records every canvas op (with fill style state) so tests can assert order. */
function makeFakeCtx() {
  const calls: Array<{ op: string; args: unknown[]; fillStyle: string }> = [];
  const target: Record<string, unknown> = {
    canvas: { width: W, height: H },
    fillStyle: "#000",
    strokeStyle: "#000",
    font: "",
    globalAlpha: 1,
    lineWidth: 0,
    lineJoin: "round",
    textAlign: "left",
    textBaseline: "top",
    measureText: (text: string) => ({ width: text.length * 10 }),
  };
  const record = (op: string) => (...args: unknown[]) => {
    calls.push({ op, args, fillStyle: target.fillStyle as string });
  };
  const handler: ProxyHandler<Record<string, unknown>> = {
    get(t, prop) {
      if (typeof prop !== "string") return undefined;
      if (prop in t) return t[prop];
      return record(prop);
    },
    set(t, prop, value) {
      if (typeof prop === "string") t[prop] = value;
      return true;
    },
  };
  return {
    ctx: new Proxy(target, handler) as unknown as AnyCanvasCtx,
    calls,
    target,
  };
}

function fakeBitmap(id: number) {
  return { id, width: 480, height: 854, close: vi.fn() } as unknown as ImageBitmap;
}

function makeProject(tracks: EditorProject["tracks"]): EditorProject {
  return {
    id: "p",
    name: "t",
    createdAt: 0,
    updatedAt: 0,
    canvas: { width: W, height: H, fps: 30, backgroundColor: "#0B0B0D" },
    aspectRatio: "9:16",
    tracks,
    mediaAssets: [],
    captionStyleId: "s1",
    captionStyles: [
      {
        id: "s1",
        name: "Test",
        fontFamily: "Arial",
        fontSize: 0.05,
        fontWeight: 700,
        color: "#FFFFFF",
        textTransform: "uppercase",
      },
    ],
  } as EditorProject;
}

const videoTrack = (c: object) => [
  { id: "tv", type: "video", name: "Video", clips: [clip(c)] } as EditorProject["tracks"][number],
];
const clip = (c: object) => ({ id: "c1", startUs: 0, durationUs: 5e6, ...c });

describe("renderProject — atomicity (flicker regression)", () => {
  it("resolves all video frames BEFORE painting the background", async () => {
    const { ctx, calls } = makeFakeCtx();
    const events: string[] = [];

    const resolveFrame = vi.fn(async () => {
      events.push("resolve:start");
      await new Promise((r) => setTimeout(r, 5));
      events.push("resolve:end");
      return fakeBitmap(1);
    });
    // Wrap paint ops into the same event stream.
    const project = makeProject(videoTrack({ assetId: "a1" }));
    // Paint events: intercept via calls after the fact — instead we assert
    // using the resolve promise's completion relative to the first fillRect.
    const renderPromise = renderProject(ctx, project, 1e6, { resolveFrame });

    // While the frame is still resolving, nothing may have been painted.
    await new Promise((r) => setTimeout(r, 1));
    expect(events).toEqual(["resolve:start"]);
    expect(calls.filter((c) => c.op === "fillRect")).toHaveLength(0);

    await renderPromise;
    events.push("painted");
    expect(events).toEqual(["resolve:start", "resolve:end", "painted"]);
    expect(calls.filter((c) => c.op === "fillRect").length).toBeGreaterThan(0);
  });

  it("paints the project background color", async () => {
    const { ctx, calls } = makeFakeCtx();
    await renderProject(ctx, makeProject([]), 0, { resolveFrame: () => null });
    const bg = calls.find((c) => c.op === "fillRect");
    expect(bg).toBeTruthy();
    expect(bg!.args).toEqual([0, 0, W, H]);
    expect(bg!.fillStyle).toBe("#0B0B0D");
  });
});

describe("renderProject — cover-fit (centering regression)", () => {
  it("centers the video on the canvas before cover-scaling", async () => {
    const { ctx, calls } = makeFakeCtx();
    const bmp = fakeBitmap(1); // 480x854 source
    await renderProject(ctx, makeProject(videoTrack({ assetId: "a1" })), 1e6, {
      resolveFrame: () => bmp,
    });

    const translate = calls.find((c) => c.op === "translate");
    expect(translate).toBeTruthy();
    expect(translate!.args).toEqual([W / 2, H / 2]); // centered, NOT origin-anchored

    const draw = calls.find((c) => c.op === "drawImage");
    expect(draw).toBeTruthy();
    expect(draw!.args[1]).toBe(-480 / 2); // -sourceW/2
    expect(draw!.args[2]).toBe(-854 / 2); // -sourceH/2

    // Cover scale must be applied: max(1080/480, 1920/854)
    const scale = calls.find((c) => c.op === "scale");
    expect(scale).toBeTruthy();
    expect(scale!.args[0]).toBeCloseTo(Math.max(W / 480, H / 854), 5);
  });
});

describe("renderProject — layer order", () => {
  it("renders video, then captions, then hooks, then CTAs", async () => {
    const { ctx, calls } = makeFakeCtx();
    const project = makeProject([
      { id: "tv", type: "video", name: "V", clips: [{ id: "v", startUs: 0, durationUs: 5e6, assetId: "a1" }] },
      {
        id: "tc",
        type: "caption",
        name: "C",
        clips: [{ id: "c", startUs: 0, durationUs: 5e6, caption: { text: "hello", words: [] } }],
      },
      {
        id: "th",
        type: "hook",
        name: "H",
        clips: [
          {
            id: "h",
            startUs: 0,
            durationUs: 5e6,
            overlay: {
              text: "HOOK TEXT",
              position: { x: 0.5, y: 0.1 },
              style: { fontFamily: "Arial", fontSize: 0.05, fontWeight: 900, color: "#FFE81A", textAlign: "center" },
            },
          },
        ],
      },
      {
        id: "tcta",
        type: "cta",
        name: "CTA",
        clips: [
          {
            id: "cta",
            startUs: 0,
            durationUs: 5e6,
            overlay: {
              text: "CTA TEXT",
              position: { x: 0.5, y: 0.9 },
              style: { fontFamily: "Arial", fontSize: 0.04, fontWeight: 800, color: "#fff", textAlign: "center" },
            },
          },
        ],
      },
    ]);

    await renderProject(ctx, project, 1e6, { resolveFrame: () => fakeBitmap(1) });

    const firstIdx = (op: string, text?: string) =>
      calls.findIndex((c) => c.op === op && (text === undefined || c.args[0] === text));
    const drawIdx = firstIdx("drawImage");

    expect(drawIdx).toBeGreaterThanOrEqual(0);
    expect(firstIdx("fillText", "HELLO")).toBeGreaterThan(drawIdx); // caption after video
    expect(firstIdx("fillText", "HOOK")).toBeGreaterThan(firstIdx("fillText", "HELLO")); // hook after captions
    expect(firstIdx("fillText", "CTA")).toBeGreaterThan(firstIdx("fillText", "HOOK")); // CTA on top
  });

  it("applies caption textTransform (uppercase)", async () => {
    const { ctx, calls } = makeFakeCtx();
    const project = makeProject([
      {
        id: "tc",
        type: "caption",
        name: "C",
        clips: [{ id: "c", startUs: 0, durationUs: 5e6, caption: { text: "hello world", words: [] } }],
      },
    ]);
    await renderProject(ctx, project, 1e6, { resolveFrame: () => null });
    const texts = calls.filter((c) => c.op === "fillText").map((c) => c.args[0]);
    expect(texts).toContain("HELLO");
    expect(texts).not.toContain("hello");
  });

  it("skips video clips whose frame cannot be resolved (no crash, background still painted)", async () => {
    const { ctx, calls } = makeFakeCtx();
    await renderProject(ctx, makeProject(videoTrack({ assetId: "missing" })), 1e6, {
      resolveFrame: () => null,
    });
    expect(calls.some((c) => c.op === "fillRect")).toBe(true);
    expect(calls.some((c) => c.op === "drawImage")).toBe(false);
  });
});

describe("renderProject — overlay transform centering (PiP drift regression)", () => {
  const bmp = () => fakeBitmap(1); // 480x854 source
  const COVER = Math.max(W / 480, H / 854);

  it("keeps the layer centered when scaled — centering must NOT be multiplied by clip scale", async () => {
    const { ctx, calls } = makeFakeCtx();
    await renderProject(
      ctx,
      makeProject(videoTrack({
        assetId: "a1",
        transform: { x: 0, y: 0, scaleX: 0.5, scaleY: 0.5, rotation: 0, opacity: 1 },
      })),
      1e6,
      { resolveFrame: () => bmp() },
    );

    // First translate positions the CENTER in unscaled canvas space.
    const translate = calls.find((c) => c.op === "translate")!;
    expect(translate.args).toEqual([W / 2, H / 2]);

    // Scale combines cover-fit and clip scale, around that center.
    const scale = calls.find((c) => c.op === "scale")!;
    expect(scale.args[0]).toBeCloseTo(COVER * 0.5, 5);
    expect(scale.args[1]).toBeCloseTo(COVER * 0.5, 5);
  });

  it("applies normalized offsets BEFORE scaling the context", async () => {
    const { ctx, calls } = makeFakeCtx();
    await renderProject(
      ctx,
      makeProject(videoTrack({
        assetId: "a1",
        transform: { x: 0.25, y: -0.1, scaleX: 0.4, scaleY: 0.4, rotation: 15, opacity: 1 },
      })),
      1e6,
      { resolveFrame: () => bmp() },
    );

    const translate = calls.find((c) => c.op === "translate")!;
    expect(translate.args).toEqual([W / 2 + 0.25 * W, H / 2 + -0.1 * H]);
    const rotate = calls.find((c) => c.op === "rotate")!;
    expect(rotate.args[0]).toBeCloseTo((15 * Math.PI) / 180, 5);
  });
});

describe("renderProject — filter isolation (INV-RENDER-005)", () => {
  it("resets ctx.filter to 'none' before painting captions over a filtered clip", async () => {
    const { ctx, target } = makeFakeCtx();
    let filterAtVideoDraw: unknown = "unset";
    let filterAtCaptionFill: unknown = "unset";
    const wrappedCtx = new Proxy(ctx as unknown as Record<string, unknown>, {
      get(t, prop) {
        if (prop === "drawImage") {
          return (...args: unknown[]) => {
            filterAtVideoDraw = target.filter ?? "none";
            return (t.drawImage as (...a: unknown[]) => unknown)(...args);
          };
        }
        if (prop === "fillText") {
          return (...args: unknown[]) => {
            filterAtCaptionFill = target.filter ?? "none";
            return (t.fillText as (...a: unknown[]) => unknown)(...args);
          };
        }
        return t[prop as string];
      },
      set(t, prop, value) {
        t[prop as string] = value;
        return true;
      },
    }) as unknown as AnyCanvasCtx;

    const project = makeProject([
      {
        id: "tv",
        type: "video",
        name: "V",
        clips: [
          {
            id: "v1",
            startUs: 0,
            durationUs: 5e6,
            assetId: "a1",
            filterId: "sepia",
            filterIntensity: 1,
          },
        ],
      },
      {
        id: "tc",
        type: "caption",
        name: "C",
        clips: [{ id: "c1", startUs: 0, durationUs: 5e6, caption: { text: "hello", words: [] } }],
      },
    ]);

    await renderProject(wrappedCtx, project, 1e6, { resolveFrame: () => fakeBitmap(1) });
    expect(String(filterAtVideoDraw)).toContain("sepia");
    expect(filterAtCaptionFill).toBe("none");
  });
});

describe("renderProject — preview scaling & multi-layer occlusion culling", () => {
  it("applies renderScale on setTransform and calls onBeforePaint strictly after frame resolve", async () => {
    const { ctx, calls } = makeFakeCtx();
    const events: string[] = [];

    await renderProject(ctx, makeProject(videoTrack({ assetId: "a1" })), 1e6, {
      renderScale: 0.5,
      resolveFrame: async () => {
        events.push("resolve");
        return fakeBitmap(1);
      },
      onBeforePaint: () => {
        events.push("beforePaint");
        expect(calls.filter((c) => c.op === "fillRect")).toHaveLength(0);
      },
    });

    expect(events).toEqual(["resolve", "beforePaint"]);
    const setTransform = calls.find((c) => c.op === "setTransform");
    expect(setTransform?.args).toEqual([0.5, 0, 0, 0.5, 0, 0]);
  });

  it("culls occluded bottom layers beneath a full-frame opaque mp4 video layer", async () => {
    const { ctx, calls } = makeFakeCtx();
    const resolvedAssets: string[] = [];
    const project = makeProject([
      { id: "t1", type: "video", name: "Main", clips: [{ id: "c1", startUs: 0, durationUs: 5e6, assetId: "a1" }] },
      { id: "t2", type: "video", name: "B-roll", clips: [{ id: "c2", startUs: 0, durationUs: 5e6, assetId: "a2" }] },
    ]);
    project.mediaAssets = [
      { id: "a1", name: "main.mp4", type: "video", mimeType: "video/mp4", sizeBytes: 1, metadata: { durationUs: 5e6, hasAudio: false } },
      { id: "a2", name: "broll.mp4", type: "video", mimeType: "video/mp4", sizeBytes: 1, metadata: { durationUs: 5e6, hasAudio: false } },
    ];

    await renderProject(ctx, project, 1e6, {
      resolveFrame: (assetId) => {
        resolvedAssets.push(assetId);
        return fakeBitmap(assetId === "a2" ? 2 : 1);
      },
    });

    // Bottom layer "a1" was neither decoded nor painted.
    expect(resolvedAssets).toEqual(["a2"]);
    expect(calls.filter((c) => c.op === "drawImage")).toHaveLength(1);
  });

  it("does not cull beneath a scaled PiP overlay or a potentially transparent PNG/WebM layer", async () => {
    const { ctx } = makeFakeCtx();
    const resolvedAssets: string[] = [];
    const project = makeProject([
      { id: "t1", type: "video", name: "Main", clips: [{ id: "c1", startUs: 0, durationUs: 5e6, assetId: "a1" }] },
      {
        id: "t2",
        type: "video",
        name: "PiP",
        clips: [
          {
            id: "c2",
            startUs: 0,
            durationUs: 5e6,
            assetId: "a2",
            transform: { x: 0.2, y: 0.2, scaleX: 0.4, scaleY: 0.4, rotation: 0, opacity: 1 },
          },
        ],
      },
    ]);
    project.mediaAssets = [
      { id: "a1", name: "main.mp4", type: "video", mimeType: "video/mp4", sizeBytes: 1, metadata: { durationUs: 5e6, hasAudio: false } },
      { id: "a2", name: "pip.mp4", type: "video", mimeType: "video/mp4", sizeBytes: 1, metadata: { durationUs: 5e6, hasAudio: false } },
    ];

    await renderProject(ctx, project, 1e6, {
      resolveFrame: (assetId) => {
        resolvedAssets.push(assetId);
        return fakeBitmap(1);
      },
    });

    expect(resolvedAssets).toEqual(["a1", "a2"]);
  });

  it("falls back to resolving lower layers if the topmost opaque layer resolves null", async () => {
    const { ctx, calls } = makeFakeCtx();
    const resolvedAssets: string[] = [];
    const project = makeProject([
      { id: "t1", type: "video", name: "Main", clips: [{ id: "c1", startUs: 0, durationUs: 5e6, assetId: "a1" }] },
      { id: "t2", type: "video", name: "B-roll", clips: [{ id: "c2", startUs: 0, durationUs: 5e6, assetId: "a2" }] },
    ]);
    project.mediaAssets = [
      { id: "a1", name: "main.mp4", type: "video", mimeType: "video/mp4", sizeBytes: 1, metadata: { durationUs: 5e6, hasAudio: false } },
      { id: "a2", name: "broll.mp4", type: "video", mimeType: "video/mp4", sizeBytes: 1, metadata: { durationUs: 5e6, hasAudio: false } },
    ];

    await renderProject(ctx, project, 1e6, {
      resolveFrame: (assetId) => {
        resolvedAssets.push(assetId);
        return assetId === "a2" ? null : fakeBitmap(1);
      },
    });

    expect(resolvedAssets).toEqual(["a2", "a1"]);
    expect(calls.filter((c) => c.op === "drawImage")).toHaveLength(1);
  });
});
