/**
 * Telemetry unit tests.
 *
 * These run in the vitest "node" environment, which is exactly the condition
 * the telemetry module must survive in: no window, no PostHog key — every
 * helper must be a safe no-op that only touches the local ring buffer.
 */
import { beforeEach, describe, expect, it } from "vitest";
import {
  assetImportCompleted,
  capture,
  captureError,
  classifySmoothness,
  clipAdded,
  clipDeleted,
  FrameTimeSampler,
  getRecentTelemetryEvents,
  initTelemetry,
  isTelemetryEnabled,
  POOR_P95_MS,
  registerProjectProvider,
  scrubEnded,
  scrubStarted,
  SMOOTH_P95_MS,
  summarizeFrameTimes,
} from "@/lib/telemetry";
import { getProjectComplexity } from "@/lib/telemetry";
import { createEmptyProject } from "@/lib/editor/model/defaults";
import type { EditorProject } from "@/lib/editor/model/types";

function lastEvent(name: string) {
  const events = getRecentTelemetryEvents().filter((e) => e.name === name);
  return events[events.length - 1];
}

beforeEach(() => {
  initTelemetry();
});

describe("classifySmoothness", () => {
  it("buckets p95 frame time into smooth / degraded / poor", () => {
    expect(classifySmoothness(SMOOTH_P95_MS - 0.1)).toBe("smooth");
    expect(classifySmoothness(SMOOTH_P95_MS)).toBe("degraded");
    expect(classifySmoothness(POOR_P95_MS)).toBe("degraded");
    expect(classifySmoothness(POOR_P95_MS + 0.1)).toBe("poor");
  });
});

describe("summarizeFrameTimes", () => {
  it("returns a zero summary for no samples", () => {
    const stats = summarizeFrameTimes([], null);
    expect(stats.frames).toBe(0);
    expect(stats.dropped_frames).toBe(0);
    expect(stats.p95_frame_time_ms).toBe(0);
  });

  it("computes avg / p50 / p95 / max and dropped frames", () => {
    // 18 frames at ~16.7ms and 2 frames at 100ms → the 100ms ones are drops
    // against a 16.7ms reference (1.5 × 16.7 = 25ms threshold).
    const deltas = [...Array(18).fill(16.7), 100, 100];
    const stats = summarizeFrameTimes(deltas, 16.7);
    expect(stats.frames).toBe(20);
    expect(stats.dropped_frames).toBe(2);
    expect(stats.avg_frame_time_ms).toBeCloseTo((18 * 16.7 + 200) / 20, 1);
    expect(stats.max_frame_time_ms).toBe(100);
    expect(stats.p95_frame_time_ms).toBeGreaterThan(16.7);
    expect(stats.duration_ms).toBe(Math.round(deltas.reduce((a, b) => a + b, 0)));
  });

  it("falls back to the median as the expected frame time", () => {
    const stats = summarizeFrameTimes([...Array(20).fill(16.7), 100, 100], null);
    // Median is 16.7 → the 100ms intervals are drops, and p95 lands on one.
    expect(stats.dropped_frames).toBe(2);
    expect(stats.p95_frame_time_ms).toBe(100);
  });
});

describe("FrameTimeSampler", () => {
  it("samples manual frames and aggregates on end", () => {
    const sampler = new FrameTimeSampler();
    sampler.begin();
    expect(sampler.isActive()).toBe(true);
    for (let i = 0; i < 10; i++) sampler.recordFrame(16.7);
    sampler.recordFrame(Number.NaN); // ignored
    const stats = sampler.end();
    expect(sampler.isActive()).toBe(false);
    expect(stats).not.toBeNull();
    expect(stats!.frames).toBe(10);
    expect(stats!.avg_frame_time_ms).toBe(16.7);
  });

  it("returns null when nothing was sampled or the sampler never began", () => {
    const neverBegan = new FrameTimeSampler();
    expect(neverBegan.end()).toBeNull();
    const empty = new FrameTimeSampler();
    empty.begin();
    expect(empty.end()).toBeNull();
  });

  it("begin() is idempotent while active", () => {
    const sampler = new FrameTimeSampler();
    sampler.begin();
    sampler.begin();
    sampler.recordFrame(10);
    expect(sampler.end()!.frames).toBe(1);
  });
});

describe("client (no PostHog key → no-op)", () => {
  it("is disabled in the node test environment and never throws", () => {
    expect(isTelemetryEnabled()).toBe(false);
    expect(() => capture("whatever", { a: 1 })).not.toThrow();
  });

  it("keeps a local ring buffer of recent events", () => {
    capture("test_event", { value: 42 });
    const event = lastEvent("test_event");
    expect(event).toBeDefined();
    expect(event!.props.value).toBe(42);
  });
});

describe("project complexity", () => {
  it("summarizes assets, layers, clips, transitions and filters", () => {
    const project: EditorProject = createEmptyProject();
    const videoTrack = project.tracks.find((t) => t.type === "video")!;
    project.mediaAssets.push(
      {
        id: "a1",
        name: "a.mp4",
        type: "video",
        mimeType: "video/mp4",
        sizeBytes: 1000,
        metadata: { durationUs: 5_000_000, width: 3840, height: 2160, hasAudio: true },
      },
      {
        id: "a2",
        name: "b.png",
        type: "image",
        mimeType: "image/png",
        sizeBytes: 500,
        metadata: { durationUs: 0, hasAudio: false },
      },
    );
    videoTrack.clips.push(
      { id: "c1", startUs: 0, durationUs: 3_000_000, assetId: "a1", filterId: "mono" },
      { id: "c2", startUs: 3_000_000, durationUs: 2_000_000, assetId: "a1" },
    );
    videoTrack.transitions = [
      { id: "t1", type: "crossfade", durationUs: 500_000, afterClipId: "c1" },
    ];

    const complexity = getProjectComplexity(project);
    expect(complexity.total_assets).toBe(2);
    expect(complexity.video_assets).toBe(1);
    expect(complexity.image_assets).toBe(1);
    expect(complexity.total_assets_size_bytes).toBe(1500);
    expect(complexity.clip_count).toBe(2);
    expect(complexity.layers).toBeGreaterThanOrEqual(1);
    expect(complexity.transition_count).toBe(1);
    expect(complexity.filter_count).toBe(1);
    expect(complexity.max_video_resolution).toBe("4K");
    expect(complexity.timeline_duration_ms).toBe(5000);
  });
});

describe("usage events", () => {
  it("emits asset / clip events into the local buffer", () => {
    assetImportCompleted(
      {
        id: "a1",
        name: "clip.mp4",
        type: "video",
        mimeType: "video/mp4",
        sizeBytes: 1234,
        metadata: {
          durationUs: 2_000_000,
          width: 1920,
          height: 1080,
          fps: 30,
          codec: "h264",
          hasAudio: true,
        },
      },
      120.4,
    );
    const event = lastEvent("asset_import_completed");
    expect(event).toBeDefined();
    expect(event!.props.asset_type).toBe("video");
    expect(event!.props.duration_ms).toBe(120);
    expect(event!.props.codec).toBe("h264");

    clipAdded("video", "panel");
    clipDeleted(2, 1);
    expect(lastEvent("clip_added")!.props.source).toBe("panel");
    expect(lastEvent("clip_deleted")!.props.count).toBe(2);
    expect(lastEvent("clip_deleted")!.props.skipped_locked).toBe(1);
  });

  it("captureError embeds the error message", () => {
    captureError(new Error("boom"), { stage: "encoding" });
    const event = lastEvent("error_captured");
    expect(event).toBeDefined();
    expect(event!.props.message).toBe("boom");
    expect(event!.props.stage).toBe("encoding");
  });
});

describe("scrub sampling flow", () => {
  it("is a safe no-op in node (no frames sampled → no event)", () => {
    registerProjectProvider(() => createEmptyProject());
    scrubStarted();
    scrubEnded();
    // No deltas could be sampled without rAF, so no event is emitted —
    // importantly, none of this threw.
    expect(lastEvent("scrub_ended")).toBeUndefined();
  });
});

