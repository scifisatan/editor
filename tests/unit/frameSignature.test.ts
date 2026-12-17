import { describe, expect, it } from "vitest";
import {
  collectUpcomingMediaFrames,
  computePreviewFrameSignature,
} from "@/lib/render/frameSignature";
import type { EditorProject } from "@/lib/editor/model/types";

function makeProject(tracks: EditorProject["tracks"]): EditorProject {
  return {
    id: "p1",
    name: "Perf Test",
    createdAt: 0,
    updatedAt: 0,
    canvas: { width: 1080, height: 1920, fps: 30, backgroundColor: "#000000" },
    aspectRatio: "9:16",
    tracks,
    mediaAssets: [],
    captionStyleId: "s1",
    captionStyles: [],
  } as EditorProject;
}

const defaultOpts = {
  getFrameStepUs: () => 33_333,
  hasSession: () => true,
  isImageAsset: () => false,
};

describe("computePreviewFrameSignature", () => {
  it("produces an identical signature across intermediate 60Hz/120Hz timestamps on the same video frame", () => {
    const project = makeProject([
      { id: "v1", type: "video", name: "Main", clips: [{ id: "c1", startUs: 0, durationUs: 5e6, assetId: "a1" }] },
    ]);

    const s1 = computePreviewFrameSignature(project, 1_000_000, 540, 960, defaultOpts);
    const s2 = computePreviewFrameSignature(project, 1_008_000, 540, 960, defaultOpts);
    expect(s1).toBe(s2);

    // Next 30fps video frame advances the signature.
    const sNext = computePreviewFrameSignature(project, 1_034_000, 540, 960, defaultOpts);
    expect(sNext).not.toBe(s1);
  });

  it("changes signature when caption active word changes or backing resolution changes", () => {
    const project = makeProject([
      {
        id: "tc",
        type: "caption",
        name: "Captions",
        clips: [
          {
            id: "cap1",
            startUs: 0,
            durationUs: 5e6,
            caption: {
              text: "hello world",
              words: [
                { text: "hello", startUs: 0, endUs: 500_000 },
                { text: "world", startUs: 500_000, endUs: 1_000_000 },
              ],
            },
          },
        ],
      },
    ]);

    const word1a = computePreviewFrameSignature(project, 200_000, 540, 960, defaultOpts);
    const word1b = computePreviewFrameSignature(project, 250_000, 540, 960, defaultOpts);
    expect(word1a).toBe(word1b);

    const word2 = computePreviewFrameSignature(project, 600_000, 540, 960, defaultOpts);
    expect(word2).not.toBe(word1a);

    const higherRes = computePreviewFrameSignature(project, 600_000, 1080, 1920, defaultOpts);
    expect(higherRes).not.toBe(word2);
  });
});

describe("collectUpcomingMediaFrames", () => {
  it("collects next frames for active layers and pre-warms upcoming overlay cuts", () => {
    const project = makeProject([
      { id: "v1", type: "video", name: "Main", clips: [{ id: "c1", startUs: 0, durationUs: 5e6, assetId: "a1", sourceStartUs: 0 }] },
      { id: "v2", type: "video", name: "Overlay", clips: [{ id: "c2", startUs: 1_300_000, durationUs: 2e6, assetId: "a2", sourceStartUs: 500_000 }] },
    ]);

    const targets = collectUpcomingMediaFrames(
      project,
      1_000_000,
      2,
      450_000,
      () => 33_333,
    );

    const assetIds = targets.map((t) => t.assetId);
    expect(assetIds).toContain("a1");
    expect(assetIds).toContain("a2"); // pre-warmed 300ms ahead of cut
    const overlayTarget = targets.find((t) => t.assetId === "a2");
    expect(overlayTarget?.sourceTimeUs).toBe(Math.round(500_000 / 33_333) * 33_333);
  });
});
