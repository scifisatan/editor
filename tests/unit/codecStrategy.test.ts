/**
 * CRITICAL INVARIANTS — export codec strategy.
 *
 * Export must prefer broadly compatible formats in a strict order:
 *   1. MP4 · H.264 + AAC
 *   2. WebM · VP9 + Opus
 *   3. WebM · VP8 + Opus
 * and must never return a configuration the browser can't encode.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const canEncodeVideo = vi.fn();
const getFirstEncodableAudioCodec = vi.fn();

vi.mock("mediabunny", () => ({
  canEncodeVideo: (...a: unknown[]) => canEncodeVideo(...a),
  getFirstEncodableAudioCodec: (...a: unknown[]) => getFirstEncodableAudioCodec(...a),
}));

import { findExportFormat } from "@/lib/media/export/codecStrategy";

const REQ = { width: 1080, height: 1920, fps: 30, quality: "high" as const, hasAudio: true };

beforeEach(() => {
  canEncodeVideo.mockReset();
  getFirstEncodableAudioCodec.mockReset();
});

describe("findExportFormat", () => {
  it("prefers MP4 · H.264 + AAC when supported", async () => {
    canEncodeVideo.mockImplementation(async (codec: string) => codec === "avc" || codec === "vp9");
    getFirstEncodableAudioCodec.mockImplementation(async (codecs: string[]) => codecs[0] ?? null);

    const fmt = await findExportFormat(REQ);
    expect(fmt.container).toBe("mp4");
    expect(fmt.videoCodec).toBe("avc");
    expect(fmt.audioCodec).toBe("aac");
    expect(fmt.label).toContain("MP4");
  });

  it("falls back to WebM · VP9 when H.264 is unavailable", async () => {
    canEncodeVideo.mockImplementation(async (codec: string) => codec === "vp9");
    getFirstEncodableAudioCodec.mockImplementation(async (codecs: string[]) => codecs[0] ?? null);

    const fmt = await findExportFormat(REQ);
    expect(fmt.container).toBe("webm");
    expect(fmt.videoCodec).toBe("vp9");
    expect(fmt.audioCodec).toBe("opus");
  });

  it("falls back further to WebM · VP8 when only VP8 is available", async () => {
    canEncodeVideo.mockImplementation(async (codec: string) => codec === "vp8");
    getFirstEncodableAudioCodec.mockImplementation(async (codecs: string[]) => codecs[0] ?? null);

    const fmt = await findExportFormat(REQ);
    expect(fmt.container).toBe("webm");
    expect(fmt.videoCodec).toBe("vp8");
  });

  it("skips MP4 when AAC is unavailable (audio matters more than the container)", async () => {
    canEncodeVideo.mockImplementation(async (codec: string) => codec === "avc" || codec === "vp9");
    // AAC probe fails; Opus succeeds.
    getFirstEncodableAudioCodec.mockImplementation(async (codecs: string[]) =>
      codecs.includes("opus") ? "opus" : null,
    );

    const fmt = await findExportFormat(REQ);
    expect(fmt.container).toBe("webm");
    expect(fmt.audioCodec).toBe("opus");
  });

  it("allows MP4 without audio when the project has no audio track", async () => {
    canEncodeVideo.mockImplementation(async (codec: string) => codec === "avc");
    const fmt = await findExportFormat({ ...REQ, hasAudio: false });
    expect(fmt.container).toBe("mp4");
    expect(fmt.hasAudio).toBe(false);
  });

  it("throws when no WebCodecs configuration is supported at all", async () => {
    canEncodeVideo.mockImplementation(async () => false);
    await expect(findExportFormat(REQ)).rejects.toThrow(/No supported/);
  });
});
