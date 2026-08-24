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
  chunkAudioBuffer,
  collectAudioEvents,
  renderTimelineAudio,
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

describe("chunkAudioBuffer", () => {
  it("splits a buffer into sequential chunks covering all samples", () => {
    // Node has no AudioBuffer constructor — stub it with a data-holding fake.
    class FakeAudioBuffer {
      numberOfChannels: number;
      length: number;
      sampleRate: number;
      private channels: Float32Array[];
      constructor(opts: { numberOfChannels: number; length: number; sampleRate: number }) {
        this.numberOfChannels = opts.numberOfChannels;
        this.length = opts.length;
        this.sampleRate = opts.sampleRate;
        this.channels = Array.from(
          { length: opts.numberOfChannels },
          () => new Float32Array(opts.length),
        );
      }
      getChannelData(c: number) {
        return this.channels[c];
      }
    }
    vi.stubGlobal("AudioBuffer", FakeAudioBuffer);

    const frames = 48000; // 1s at 48kHz
    const buffer = {
      numberOfChannels: 2,
      length: frames,
      sampleRate: 48000,
      getChannelData: (c: number) =>
        Float32Array.from({ length: frames }, (_, i) => c + i / frames),
    } as unknown as AudioBuffer;

    const chunks = [...chunkAudioBuffer(buffer, 0.4)];
    expect(chunks.length).toBe(3); // 0.4 + 0.4 + 0.2
    const total = chunks.reduce((n, c) => n + c.length, 0);
    expect(total).toBe(frames);
    // Chunk content must match the source (no reordering).
    const first = chunks[0].getChannelData(0)[0];
    expect(first).toBeCloseTo(0, 5);
  });
});
