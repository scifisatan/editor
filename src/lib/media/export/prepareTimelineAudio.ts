import type { EditorProject } from "../../editor/model/types";
import { projectDurationUs } from "../../editor/timeline/TimelineEngine";
import { collectAudioEvents, renderTimelineAudio, toPlanarAudio, type PlanarAudio } from "../audioMix";

const SAMPLE_RATE = 48_000;

export async function prepareTimelineAudio(project: EditorProject, files: Record<string, File>): Promise<PlanarAudio | null> {
  const durationUs = projectDurationUs(project);
  if (durationUs <= 0) return null;
  const events = collectAudioEvents(project, (id) => project.mediaAssets.find((a) => a.id === id)?.metadata.hasAudio ?? false);
  if (!events.length) return null;
  const decoder = new OfflineAudioContext({ numberOfChannels: 2, length: 1, sampleRate: SAMPLE_RATE });
  const buffers = new Map<string, AudioBuffer>();
  for (const id of new Set(events.map((e) => e.assetId))) {
    const file = files[id];
    if (!file) continue;
    try { buffers.set(id, await decoder.decodeAudioData(await file.arrayBuffer())); }
    catch (err) { console.warn("[export] audio decode failed", id, err); }
  }
  if (!buffers.size) return null;
  const mixed = await renderTimelineAudio(events, buffers, durationUs, SAMPLE_RATE);
  return mixed ? toPlanarAudio(mixed) : null;
}
