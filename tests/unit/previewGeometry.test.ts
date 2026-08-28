import { describe, it, expect } from "vitest";
import type {
  EditorProject,
  MediaAsset,
  TimelineClip,
} from "../../src/lib/editor/model/types";
import {
  getClipStageRect,
  hitTestMediaClipAtPoint,
} from "../../src/lib/render/previewGeometry";

const STAGE = { width: 500, height: 500 };

function asset(id: string, w = 1000, h = 1000): MediaAsset {
  return {
    id,
    name: id,
    type: "video",
    mimeType: "video/mp4",
    sizeBytes: 1,
    metadata: { durationUs: 5_000_000, width: w, height: h, hasAudio: false },
  };
}

function clip(id: string, overrides: Partial<TimelineClip> = {}): TimelineClip {
  return {
    id,
    startUs: 0,
    durationUs: 5_000_000,
    assetId: "a1",
    ...overrides,
  };
}

function project(
  tracks: Array<{ id: string; clips: TimelineClip[] }>,
  assets: MediaAsset[] = [asset("a1")],
): EditorProject {
  return {
    id: "p",
    name: "p",
    createdAt: 0,
    updatedAt: 0,
    canvas: { width: 1000, height: 1000, fps: 30, backgroundColor: "#000" },
    aspectRatio: "1:1",
    tracks: tracks.map((t) => ({
      id: t.id,
      type: "video" as const,
      name: t.id,
      clips: t.clips,
    })),
    mediaAssets: assets,
    captionStyleId: "",
    captionStyles: [],
  };
}

describe("getClipStageRect", () => {
  it("maps a full-frame clip to the whole stage", () => {
    const p = project([{ id: "t1", clips: [clip("c1")] }]);
    const rect = getClipStageRect(p.tracks[0].clips[0], p, STAGE);
    expect(rect).not.toBeNull();
    expect(rect!.left).toBe(0);
    expect(rect!.top).toBe(0);
    expect(rect!.width).toBe(500);
    expect(rect!.height).toBe(500);
    expect(rect!.centerX).toBe(250);
    expect(rect!.centerY).toBe(250);
  });

  it("maps a PiP transform to its offset, scaled rect", () => {
    const p = project([
      {
        id: "t1",
        clips: [
          clip("c1", {
            transform: { x: 0.4, y: 0.4, scaleX: 0.25, scaleY: 0.25, rotation: 0, opacity: 1 },
          }),
        ],
      },
    ]);
    const rect = getClipStageRect(p.tracks[0].clips[0], p, STAGE);
    // center = (0.5 + 0.4) * 500 = 450; size = 500 * 0.25 = 125
    expect(rect!.centerX).toBe(450);
    expect(rect!.centerY).toBe(450);
    expect(rect!.width).toBe(125);
    expect(rect!.height).toBe(125);
  });

  it("returns null when the asset has no dimensions", () => {
    const p = project(
      [{ id: "t1", clips: [clip("c1")] }],
      [asset("a1", 0, 0)],
    );
    expect(getClipStageRect(p.tracks[0].clips[0], p, STAGE)).toBeNull();
  });
});

describe("hitTestMediaClipAtPoint", () => {
  it("hits a full-frame clip anywhere on the stage and misses outside", () => {
    const p = project([{ id: "t1", clips: [clip("c1")] }]);
    expect(hitTestMediaClipAtPoint(p, 0, STAGE, 250, 250)).toBe("c1");
    expect(hitTestMediaClipAtPoint(p, 0, STAGE, 10, 10)).toBe("c1");
    expect(hitTestMediaClipAtPoint(p, 0, STAGE, 600, 250)).toBeNull();
  });

  it("prefers the topmost clip where PiP overlaps the base layer", () => {
    const p = project([
      { id: "t1", clips: [clip("base")] },
      {
        id: "t2",
        clips: [
          clip("pip", {
            transform: { x: 0.4, y: 0.4, scaleX: 0.25, scaleY: 0.25, rotation: 0, opacity: 1 },
          }),
        ],
      },
    ]);
    // Inside the PiP rect → PiP wins (later track paints on top).
    expect(hitTestMediaClipAtPoint(p, 0, STAGE, 450, 450)).toBe("pip");
    // Outside the PiP rect but on the base layer → base.
    expect(hitTestMediaClipAtPoint(p, 0, STAGE, 100, 100)).toBe("base");
  });

  it("inverse-rotates the point before the bounds check", () => {
    const p = project([
      {
        id: "t1",
        clips: [
          clip("rot", {
            transform: { x: 0, y: 0, scaleX: 0.5, scaleY: 0.5, rotation: 45, opacity: 1 },
          }),
        ],
      },
    ]);
    // Center of the rotated square: always a hit.
    expect(hitTestMediaClipAtPoint(p, 0, STAGE, 250, 250)).toBe("rot");
    // Directly right of center: inside the rotated square.
    expect(hitTestMediaClipAtPoint(p, 0, STAGE, 374, 250)).toBe("rot");
    // Inside the axis-aligned bounding box corner but OUTSIDE the 45°-rotated
    // square — proves the point is inverse-rotated, not AABB-checked.
    expect(hitTestMediaClipAtPoint(p, 0, STAGE, 370, 130)).toBeNull();
  });

  it("ignores clips that are not under the playhead", () => {
    const p = project([
      { id: "t1", clips: [clip("later", { startUs: 2_000_000 })] },
    ]);
    expect(hitTestMediaClipAtPoint(p, 0, STAGE, 250, 250)).toBeNull();
    expect(hitTestMediaClipAtPoint(p, 2_500_000, STAGE, 250, 250)).toBe("later");
  });
});