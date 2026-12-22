/**
 * INV-DECODE-004 — Oriented video dimensions across probe, restore, and stage geometry.
 *
 * Phone portrait videos are commonly encoded as landscape bitstreams
 * (codedWidth=1920, codedHeight=1080) with MP4 container rotation=90/270
 * (displayWidth=1080, displayHeight=1920), and vice versa. Recording raw coded
 * dimensions caused TransformGizmo selection bounds to have the opposite aspect
 * ratio from the decoded video frame.
 */
import { describe, expect, it, vi, beforeEach } from "vitest";
import type { EditorProject, MediaAsset } from "@/lib/editor/model/types";
import { getClipStageRect } from "@/lib/render/previewGeometry";

const fakeTrack = vi.hoisted(() => ({
  codedWidth: 1920,
  codedHeight: 1080,
  displayWidth: 1080,
  displayHeight: 1920,
  rotation: 90 as 0 | 90 | 180 | 270,
  canDecode: vi.fn(async () => true),
  getCodec: vi.fn(async () => "avc"),
  getDisplayWidth: vi.fn(async () => fakeTrack.displayWidth),
  getDisplayHeight: vi.fn(async () => fakeTrack.displayHeight),
  getRotation: vi.fn(async () => fakeTrack.rotation),
  computePacketStats: vi.fn(async () => ({ averagePacketRate: 30 })),
}));

vi.mock("mediabunny", () => ({
  ALL_FORMATS: [],
  BlobSource: class {},
  VideoSampleSink: class {},
  AudioBufferSink: class {},
  Input: class {
    async canRead() {
      return true;
    }
    async getPrimaryVideoTrack() {
      return fakeTrack;
    }
    async getPrimaryAudioTrack() {
      return null;
    }
    async computeDuration() {
      return 5;
    }
  },
}));

const storedMediaMap = vi.hoisted(() => new Map<string, { asset: MediaAsset; file: Blob }>());

vi.mock("@/lib/editor/persistence/ProjectRepository", () => ({
  mediaRepository: {
    getMedia: vi.fn(async (id: string) => storedMediaMap.get(id) ?? null),
    putMedia: vi.fn(async () => {}),
    deleteMedia: vi.fn(async () => {}),
  },
}));

import { MediaEngine } from "@/lib/media/MediaEngine";
import { MediaLibraryService } from "@/lib/editor/services/mediaLibrary";

describe("video orientation metadata and restore (INV-DECODE-004)", () => {
  beforeEach(() => {
    storedMediaMap.clear();
    fakeTrack.codedWidth = 1920;
    fakeTrack.codedHeight = 1080;
    fakeTrack.displayWidth = 1080;
    fakeTrack.displayHeight = 1920;
    fakeTrack.rotation = 90;
  });

  it("probe() records oriented display dimensions instead of raw coded dimensions for a rotated portrait video", async () => {
    const file = new File([new Uint8Array(8)], "portrait.mp4", { type: "video/mp4" });
    const { metadata } = await MediaEngine.probe(file);

    expect(metadata.width).toBe(1080);
    expect(metadata.height).toBe(1920);
    expect(metadata.rotation).toBe(90);

    // Selection overlay on a 1080×1080 square canvas must match portrait aspect (height > width).
    const project: EditorProject = {
      id: "p1",
      name: "p1",
      createdAt: 0,
      updatedAt: 0,
      canvas: { width: 1080, height: 1080, fps: 30, backgroundColor: "#000" },
      aspectRatio: "1:1",
      tracks: [
        {
          id: "t1",
          type: "video",
          name: "Video",
          clips: [{ id: "c1", startUs: 0, durationUs: 5_000_000, assetId: "a1" }],
        },
      ],
      mediaAssets: [
        {
          id: "a1",
          name: "portrait.mp4",
          type: "video",
          mimeType: "video/mp4",
          sizeBytes: 8,
          metadata,
        },
      ],
      captionStyleId: "",
      captionStyles: [],
    };
    const rect = getClipStageRect(project.tracks[0].clips[0], project, {
      width: 540,
      height: 540,
    });
    expect(rect).not.toBeNull();
    expect(rect!.width).toBeCloseTo(540, 2);
    expect(rect!.height).toBeCloseTo(960, 2);
  });

  it("probe() records oriented display dimensions for a landscape video coded as portrait", async () => {
    fakeTrack.codedWidth = 1080;
    fakeTrack.codedHeight = 1920;
    fakeTrack.displayWidth = 1920;
    fakeTrack.displayHeight = 1080;
    fakeTrack.rotation = 270;

    const file = new File([new Uint8Array(8)], "landscape.mov", { type: "video/quicktime" });
    const { metadata } = await MediaEngine.probe(file);

    expect(metadata.width).toBe(1920);
    expect(metadata.height).toBe(1080);
    expect(metadata.rotation).toBe(270);
  });

  it("restoreAssets() repairs legacy saved assets whose metadata stored unrotated coded dimensions", async () => {
    const legacyAsset: MediaAsset = {
      id: "asset-legacy-portrait",
      name: "phone.mp4",
      type: "video",
      mimeType: "video/mp4",
      sizeBytes: 16,
      metadata: {
        durationUs: 5_000_000,
        // Saved by older builds using codedWidth/codedHeight despite rotation=90:
        width: 1920,
        height: 1080,
        rotation: 90,
        hasAudio: false,
      },
    };
    storedMediaMap.set(legacyAsset.id, {
      asset: legacyAsset,
      file: new Blob([new Uint8Array(16)], { type: "video/mp4" }),
    });

    const library = new MediaLibraryService();
    vi.spyOn(library, "enrich").mockResolvedValue({ filmstrip: [], waveform: new Float32Array(0) });

    const { assets } = await library.restoreAssets([legacyAsset]);
    expect(assets).toHaveLength(1);
    expect(assets[0].metadata.width).toBe(1080);
    expect(assets[0].metadata.height).toBe(1920);
    expect(assets[0].metadata.rotation).toBe(90);

    MediaEngine.destroySession(legacyAsset.id);
  });
});
