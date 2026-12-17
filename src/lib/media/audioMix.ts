import type { EditorProject } from "../editor/model/types";

export interface AudioClipEvent { assetId: string; startUs: number; durationUs: number; sourceStartUs: number; gain: number }
export interface TimelineAudioContextFactory { (lengthSamples: number, sampleRate: number): OfflineAudioContext }
export interface PlanarAudio { sampleRate: number; numberOfChannels: number; length: number; data: Float32Array }
export interface PlanarAudioChunk { data: Float32Array; numberOfFrames: number; timestamp: number }

export function collectAudioEvents(project: Pick<EditorProject, "tracks">, hasAudio: (assetId: string) => boolean = () => true): AudioClipEvent[] {
  const events: AudioClipEvent[] = [];
  for (const track of project.tracks) {
    if ((track.type !== "video" && track.type !== "audio") || track.muted) continue;
    for (const clip of track.clips) {
      if (!clip.assetId || !hasAudio(clip.assetId)) continue;
      events.push({ assetId: clip.assetId, startUs: clip.startUs, durationUs: clip.durationUs, sourceStartUs: clip.sourceStartUs ?? 0, gain: clip.gain ?? 1 });
    }
  }
  return events.sort((a, b) => a.startUs - b.startUs);
}

export async function renderTimelineAudio(
  events: AudioClipEvent[],
  buffers: Map<string, AudioBuffer>,
  durationUs: number,
  sampleRate = 48_000,
  createContext: TimelineAudioContextFactory = (length, rate) => new OfflineAudioContext({ numberOfChannels: 2, length, sampleRate: rate }),
): Promise<AudioBuffer | null> {
  const usable = events.filter((e) => buffers.has(e.assetId));
  if (!usable.length || durationUs <= 0) return null;
  const ctx = createContext(Math.max(1, Math.ceil((durationUs / 1e6) * sampleRate)), sampleRate);
  for (const e of usable) {
    const src = ctx.createBufferSource();
    src.buffer = buffers.get(e.assetId)!;
    const gain = ctx.createGain();
    gain.gain.value = e.gain;
    src.connect(gain).connect(ctx.destination);
    src.start(e.startUs / 1e6, e.sourceStartUs / 1e6, e.durationUs / 1e6);
  }
  return ctx.startRendering();
}

export function toPlanarAudio(buffer: AudioBuffer): PlanarAudio {
  const { numberOfChannels, length, sampleRate } = buffer;
  const data = new Float32Array(numberOfChannels * length);
  for (let c = 0; c < numberOfChannels; c++) data.set(buffer.getChannelData(c), c * length);
  return { sampleRate, numberOfChannels, length, data };
}

export function* chunkPlanarAudio(audio: PlanarAudio, chunkSeconds: number): Generator<PlanarAudioChunk> {
  const { data, length, numberOfChannels, sampleRate } = audio;
  const step = Math.max(1, Math.round(chunkSeconds * sampleRate));
  for (let start = 0; start < length; start += step) {
    const frames = Math.min(step, length - start);
    const chunk = new Float32Array(numberOfChannels * frames);
    for (let c = 0; c < numberOfChannels; c++) chunk.set(data.subarray(c * length + start, c * length + start + frames), c * frames);
    yield { data: chunk, numberOfFrames: frames, timestamp: start / sampleRate };
  }
}
