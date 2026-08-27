/**
 * CRITICAL INVARIANTS — audio timeline mixing.
 *
 * Audio is a first-class timeline concern:
 *  - clips on BOTH video tracks (embedded audio) and audio tracks participate
 *  - chronological ordering
 *  - per-clip gain (default 1)
 *  - overlaps mix additively via the audio graph (one source node per clip)
 *
 * If collectAudioEvents drops a track type or misorders events, exported
 * audio will be missing or wrongly sequenced.
 */
import { describe, expect, it, vi } from "vitest";
import {
  chunkPlanarAudio,
  collectAudioEvents,
  renderTimelineAudio,
  toPlanarAudio,
  type AudioClipEvent,
} from "@/lib/media/audioMix";
import type { EditorProject, TimelineTrack } from "@/lib/editor/model/types";

function track(type: TimelineTrack["type"], clips: unknown[]): TimelineTrack {
  return { id: `trk-${type}`, type, name: type, clips: clips as TimelineTrack["clips"] };
}

const videoClip = (assetId: string, startUs: number, gain?: number) => ({
  id: `v-${assetId}-${startUs}`,
  startUs,
  durationUs: 1e6,
  sourceStartUs: 0,
  sourceDurationUs: 1e6,
  assetId,
  ...(gain !== undefined ? { gain } : {}),
});

describe("collectAudioEvents", () => {
  it("collects embedded video audio AND standalone audio clips", () => {
    const project = {
      tracks: [
        track("video", [videoClip("vid", 0)]),
        track("audio", [videoClip("music", 1e6)]),
        track("caption", [{ id: "c", startUs: 0, durationUs: 1e6, caption: { text: "x", words: [] } }]),
      ],
    };
    const events = collectAudioEvents(project as EditorProject);
    expect(events.map((e) => e.assetId)).toEqual(["vid", "music"]);
  });

  it("applies the hasAudio predicate (video assets without audio are skipped)", () => {
    const project = {
      tracks: [track("video", [videoClip("silent", 0), videoClip("loud", 1e6)])],
    };
    const events = collectAudioEvents(project as EditorProject, (id) => id === "loud");
    expect(events.map((e) => e.assetId)).toEqual(["loud"]);
  });

  it("sorts events chronologically across tracks", () => {
    const project = {
      tracks: [
        track("audio", [videoClip("late-music", 5e6)]),
        track("video", [videoClip("vid", 1e6)]),
      ],
    };
    const events = collectAudioEvents(project as EditorProject);
    expect(events.map((e) => e.startUs)).toEqual([1e6, 5e6]);
  });

  it("defaults gain to 1 and preserves explicit gain", () => {
    const project = {
      tracks: [track("audio", [videoClip("a", 0), videoClip("b", 0, 0.25)])],
    };
    const events = collectAudioEvents(project as EditorProject);
    expect(events[0].gain).toBe(1);
    expect(events[1].gain).toBe(0.25);
  });

  it("skips clips without an asset", () => {
    const project = {
      tracks: [track("video", [{ id: "v", startUs: 0, durationUs: 1e6 }])],
    };
    expect(collectAudioEvents(project as EditorProject)).toHaveLength(0);
  });
});

describe("renderTimelineAudio", () => {
  /** Minimal fake OfflineAudioContext recording the scheduling calls. */
  function makeFakeContext() {
    const scheduled: Array<{
      startAt: number;
      offset: number;
      duration?: number;
      gain: number;
      buffer: unknown;
    }> = [];
    const ctx = {
      createBufferSource: () => {
        const node = {
          buffer: null as unknown,
          gainNode: null as { gain: { value: number } } | null,
          connect: (dest: unknown) => {
            node.gainNode = dest as { gain: { value: number } };
            return dest;
          },
          start: (startAt: number, offset: number, duration?: number) => {
            scheduled.push({
              startAt,
              offset,
              duration,
              gain: node.gainNode?.gain.value ?? 1,
              buffer: node.buffer,
            });
          },
        };
        return node;
      },
      createGain: () => ({ gain: { value: 1 }, connect: (dest: unknown) => dest }),
      destination: { fake: true },
      startRendering: vi.fn(async () => ({
        length: 1,
        numberOfChannels: 2,
        sampleRate: 48000,
        getChannelData: () => new Float32Array(1),
      })),
    };
    return { ctx: ctx as unknown as OfflineAudioContext, scheduled };
  }

  const buffers = new Map<string, AudioBuffer>([["a1", {} as AudioBuffer]]);

  it("schedules each clip at its timeline position with correct offset/duration/gain", async () => {
    const { ctx, scheduled } = makeFakeContext();
    const events: AudioClipEvent[] = [
      { assetId: "a1", startUs: 2e6, durationUs: 1.5e6, sourceStartUs: 500_000, gain: 0.5 },
    ];
    const result = await renderTimelineAudio(events, buffers, 10e6, 48000, () => ctx);
    expect(result).toBeTruthy();
    expect(scheduled).toHaveLength(1);
    expect(scheduled[0].startAt).toBeCloseTo(2.0, 5);
    expect(scheduled[0].offset).toBeCloseTo(0.5, 5);
    expect(scheduled[0].duration).toBeCloseTo(1.5, 5);
    expect(scheduled[0].gain).toBeCloseTo(0.5, 5);
  });

  it("overlapping clips get separate source nodes (additive mixing)", async () => {
    const { ctx, scheduled } = makeFakeContext();
    const events: AudioClipEvent[] = [
      { assetId: "a1", startUs: 0, durationUs: 3e6, sourceStartUs: 0, gain: 1 },
      { assetId: "a1", startUs: 1e6, durationUs: 3e6, sourceStartUs: 0, gain: 1 },
    ];
    await renderTimelineAudio(events, buffers, 10e6, 48000, () => ctx);
    expect(scheduled).toHaveLength(2);
  });

  it("returns null when there are no events or no decodable buffers", async () => {
    const { ctx } = makeFakeContext();
    expect(await renderTimelineAudio([], buffers, 1e6, 48000, () => ctx)).toBeNull();
    expect(
      await renderTimelineAudio(
        [{ assetId: "unknown", startUs: 0, durationUs: 1e6, sourceStartUs: 0, gain: 1 }],
        buffers,
        1e6,
        48000,
        () => ctx,
      ),
    ).toBeNull();
  });

  it("skips events whose buffer failed to decode", async () => {
    const { ctx, scheduled } = makeFakeContext();
    const events: AudioClipEvent[] = [
      { assetId: "a1", startUs: 0, durationUs: 1e6, sourceStartUs: 0, gain: 1 },
      { assetId: "broken", startUs: 0, durationUs: 1e6, sourceStartUs: 0, gain: 1 },
    ];
    await renderTimelineAudio(events, buffers, 1e6, 48000, () => ctx);
    expect(scheduled).toHaveLength(1);
  });
});

describe("toPlanarAudio", () => {
  it("lays channels out channel-major so the worker can index them", () => {
    const frames = 4;
    const buffer = {
      numberOfChannels: 2,
      length: frames,
      sampleRate: 48000,
      getChannelData: (c: number) =>
        Float32Array.from({ length: frames }, (_, i) => c * 10 + i),
    } as unknown as AudioBuffer;

    const planar = toPlanarAudio(buffer);
    expect(planar.length).toBe(frames);
    expect(planar.numberOfChannels).toBe(2);
    expect([...planar.data]).toEqual([0, 1, 2, 3, 10, 11, 12, 13]);
  });
});

describe("chunkPlanarAudio", () => {
  const frames = 48000; // 1s at 48kHz
  const sampleRate = 48000;

  /** Channel c holds values c*1e6 + frameIndex, so any misplacement shows up. */
  const planar = {
    sampleRate,
    numberOfChannels: 2,
    length: frames,
    data: Float32Array.from({ length: 2 * frames }, (_, i) => {
      const c = Math.floor(i / frames);
      return c * 1e6 + (i % frames);
    }),
  };

  it("splits into sequential chunks covering every frame exactly once", () => {
    const chunks = [...chunkPlanarAudio(planar, 0.4)];
    expect(chunks.length).toBe(3); // 0.4 + 0.4 + 0.2
    expect(chunks.reduce((n, c) => n + c.numberOfFrames, 0)).toBe(frames);
  });

  it("emits monotonic timestamps that line up with frame offsets", () => {
    const chunks = [...chunkPlanarAudio(planar, 0.4)];
    expect(chunks.map((c) => c.timestamp)).toEqual([0, 0.4, 0.8]);
  });

  it("keeps each channel's samples contiguous and in order", () => {
    const chunks = [...chunkPlanarAudio(planar, 0.4)];
    const second = chunks[1];
    const startFrame = 0.4 * sampleRate;
    // Channel 0 occupies [0, numberOfFrames), channel 1 the next run.
    expect(second.data[0]).toBeCloseTo(startFrame, 5);
    expect(second.data[second.numberOfFrames]).toBeCloseTo(1e6 + startFrame, 5);
  });

  it("does not alias the source buffer — chunks own their samples", () => {
    const chunks = [...chunkPlanarAudio(planar, 0.4)];
    chunks[0].data[0] = -999;
    expect(planar.data[0]).toBe(0);
  });
});
