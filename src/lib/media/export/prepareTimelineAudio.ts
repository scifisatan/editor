/**
 * Main-thread audio pass for export.
 *
 * Web Audio is exposed on Window only — `OfflineAudioContext`, `AudioContext`
 * and the `AudioBuffer` constructor are all undefined inside a Worker, even
 * though `OffscreenCanvas` and `VideoEncoder` are available there. Decoding and
 * mixing therefore cannot live in the export worker; they run here and cross to
 * the worker as transferable planar PCM.
 */
import type { EditorProject } from "../../editor/model/types";
import { projectDurationUs } from "../../editor/timeline/TimelineEngine";
import {
  collectAudioEvents,
  renderTimelineAudio,
  toPlanarAudio,
  type PlanarAudio,
} from "../audioMix";

/** Sample rate the export encoder is configured for. */
const SAMPLE_RATE = 48_000;

/**
 * Decodes every audio-bearing asset the timeline references, mixes them with
 * overlap and per-clip gain, and returns the result as planar PCM.
 *
 * Returns null when the timeline carries no usable audio — the caller then
 * builds a video-only output rather than an output with a silent track.
 */
export async function prepareTimelineAudio(
  project: EditorProject,
  files: Record<string, File>,
): Promise<PlanarAudio | null> {
  const durationUs = projectDurationUs(project);
  if (durationUs <= 0) return null;

  const hasAudio = (assetId: string) =>
    project.mediaAssets.find((a) => a.id === assetId)?.metadata.hasAudio ?? false;

  const events = collectAudioEvents(project, hasAudio);
  if (events.length === 0) return null;

  // A 1-frame context is enough to borrow `decodeAudioData` from; the mixing
  // context is sized properly inside renderTimelineAudio.
  const decoder = new OfflineAudioContext({
    numberOfChannels: 2,
    length: 1,
    sampleRate: SAMPLE_RATE,
  });

  const buffers = new Map<string, AudioBuffer>();
  for (const assetId of new Set(events.map((e) => e.assetId))) {
    const file = files[assetId];
    if (!file) continue;
    try {
      buffers.set(assetId, await decoder.decodeAudioData(await file.arrayBuffer()));
    } catch (err) {
      // One undecodable asset must not lose the rest of the mix.
      console.warn("[export] audio decode failed", assetId, err);
    }
  }
  if (buffers.size === 0) return null;

  const mixed = await renderTimelineAudio(events, buffers, durationUs, SAMPLE_RATE);
  return mixed ? toPlanarAudio(mixed) : null;
}
