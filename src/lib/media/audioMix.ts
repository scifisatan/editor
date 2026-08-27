/**
 * Audio timeline mixing — shared by the export worker (OfflineAudioContext
 * render) and the preview (scheduling).
 *
 * Audio is a first-class timeline concern: clips on BOTH video tracks
 * (embedded audio) and audio tracks participate. Overlapping clips are mixed
 * additively; each clip's `gain` is applied via a GainNode.
 */
import type { EditorProject } from "../editor/model/types";

export interface AudioClipEvent {
  assetId: string;
  /** Absolute position on the timeline. */
  startUs: number;
  durationUs: number;
  /** Offset into the source asset. */
  sourceStartUs: number;
  /** Linear gain (1 = unity). */
  gain: number;
}

/**
 * Collects every audio-bearing clip on the timeline in chronological order.
 * `hasAudio` decides whether an asset actually carries audio (video assets
 * may not; audio assets always do).
 */
export function collectAudioEvents(
  project: Pick<EditorProject, "tracks">,
  hasAudio: (assetId: string) => boolean = () => true,
): AudioClipEvent[] {
  const events: AudioClipEvent[] = [];
  for (const track of project.tracks) {
    if (track.type !== "video" && track.type !== "audio") continue;
    if (track.muted) continue; // track-level mute removes the lane from the mix
    for (const clip of track.clips) {
      if (!clip.assetId) continue;
      if (!hasAudio(clip.assetId)) continue;
      events.push({
        assetId: clip.assetId,
        startUs: clip.startUs,
        durationUs: clip.durationUs,
        sourceStartUs: clip.sourceStartUs ?? 0,
        gain: clip.gain ?? 1,
      });
    }
  }
  return events.sort((a, b) => a.startUs - b.startUs);
}

export interface TimelineAudioContextFactory {
  (lengthSamples: number, sampleRate: number): OfflineAudioContext;
}

/**
 * Renders the timeline audio (with overlap mixing + per-clip gain) into a
 * single AudioBuffer of `durationUs` length. Returns null when there are no
 * events or no decodable buffers.
 */
export async function renderTimelineAudio(
  events: AudioClipEvent[],
  buffers: Map<string, AudioBuffer>,
  durationUs: number,
  sampleRate = 48_000,
  createContext: TimelineAudioContextFactory = (length, rate) =>
    new OfflineAudioContext({ numberOfChannels: 2, length, sampleRate: rate }),
): Promise<AudioBuffer | null> {
  const usable = events.filter((e) => buffers.has(e.assetId));
  if (usable.length === 0 || durationUs <= 0) return null;

  const lengthSamples = Math.max(1, Math.ceil((durationUs / 1e6) * sampleRate));
  const ctx = createContext(lengthSamples, sampleRate);
  for (const event of usable) {
    const buffer = buffers.get(event.assetId)!;
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    const gain = ctx.createGain();
    gain.gain.value = event.gain;
    source.connect(gain).connect(ctx.destination);
    // Web Audio clamps offset/duration to the decoded buffer's bounds.
    source.start(
      event.startUs / 1e6,
      event.sourceStartUs / 1e6,
      event.durationUs / 1e6,
    );
  }

  return await ctx.startRendering();
}

/* ------------------------------------------------------------ transport --
 * Web Audio is a Window-only API: `AudioContext`, `OfflineAudioContext` and
 * the `AudioBuffer` constructor are all absent from Worker global scope. The
 * mixing above therefore has to happen on the main thread, and its result has
 * to cross to the export worker as plain data.
 *
 * `PlanarAudio` is that wire format — one Float32Array whose backing buffer is
 * transferable, so the handoff costs no copy.
 * ------------------------------------------------------------------------ */

export interface PlanarAudio {
  sampleRate: number;
  numberOfChannels: number;
  /** Frames per channel. */
  length: number;
  /** Channel-major: channel `c` occupies `[c * length, (c + 1) * length)`. */
  data: Float32Array;
}

/** Flattens a rendered AudioBuffer into the transferable planar layout. */
export function toPlanarAudio(buffer: AudioBuffer): PlanarAudio {
  const { numberOfChannels, length, sampleRate } = buffer;
  const data = new Float32Array(numberOfChannels * length);
  for (let c = 0; c < numberOfChannels; c++) {
    data.set(buffer.getChannelData(c), c * length);
  }
  return { sampleRate, numberOfChannels, length, data };
}

export interface PlanarAudioChunk {
  /** Channel-major PCM for exactly `numberOfFrames` frames. */
  data: Float32Array;
  numberOfFrames: number;
  /** Presentation time of the chunk, in seconds. */
  timestamp: number;
}

/**
 * Slices planar PCM into sequential chunks for feeding an encoder.
 *
 * Timestamps are emitted explicitly rather than inferred from insertion order,
 * so a cancelled or retried export cannot silently shift the audio against the
 * video.
 */
export function* chunkPlanarAudio(
  audio: PlanarAudio,
  chunkSeconds: number,
): Generator<PlanarAudioChunk> {
  const { data, length, numberOfChannels, sampleRate } = audio;
  const framesPerChunk = Math.max(1, Math.round(chunkSeconds * sampleRate));

  for (let start = 0; start < length; start += framesPerChunk) {
    const frames = Math.min(framesPerChunk, length - start);
    const chunk = new Float32Array(numberOfChannels * frames);
    for (let c = 0; c < numberOfChannels; c++) {
      chunk.set(data.subarray(c * length + start, c * length + start + frames), c * frames);
    }
    yield { data: chunk, numberOfFrames: frames, timestamp: start / sampleRate };
  }
}
