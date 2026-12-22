import type { TimelineClip, TimelineTrack, Transcript } from "../model/types";

const MIN_CAPTION_US = 200_000;

/**
 * Lays transcripts onto the timeline as it is NOW. → INV-CAPTION-007
 *
 * Transcribing takes long enough to keep editing meanwhile, so each phrase is
 * anchored to the moment in the source file where it was said and then placed
 * wherever that moment sits today: moved, trimmed, split, or cut away.
 *
 * `before` is the lane as it was when listening began; `sources[i]` is the clip
 * on it that `transcripts[i]` was made from.
 */
export function placeTranscripts(
  track: Pick<TimelineTrack, "clips">,
  before: Pick<TimelineTrack, "clips">,
  sources: readonly TimelineClip[],
  transcripts: readonly Transcript[],
): Array<Omit<TimelineClip, "id">> {
  const known = new Set(before.clips.map((c) => c.id));
  const placed: Array<Omit<TimelineClip, "id">> = [];

  sources.forEach((src, i) => {
    // The clip itself, plus any piece split off it since.
    const hosts = track.clips.filter((c) => c.id === src.id || (!known.has(c.id) && !!c.assetId && c.assetId === src.assetId));
    for (const host of hosts) {
      const shiftUs = (src.sourceStartUs ?? 0) - (host.sourceStartUs ?? 0);
      const inside = (span: { startUs: number; endUs: number }) => {
        const midUs = (span.startUs + span.endUs) / 2 + shiftUs;
        return midUs >= 0 && midUs < host.durationUs;
      };
      const local = (us: number) => Math.min(host.durationUs, Math.max(0, Math.round(us + shiftUs)));

      for (const seg of transcripts[i]?.segments ?? []) {
        const words = seg.words?.filter(inside) ?? [];
        const whole = words.length === (seg.words?.length ?? 0);
        if (seg.words?.length ? !words.length : !inside(seg)) continue;
        const text = (whole ? seg.text : words.map((w) => w.text).join(" ")).trim();
        if (!text) continue;
        // A caption never spills over a cut or into a gap.
        const startUs = Math.min(local(whole ? seg.startUs : words[0].startUs), Math.max(0, host.durationUs - MIN_CAPTION_US));
        const endUs = Math.min(host.durationUs, Math.max(startUs + MIN_CAPTION_US, local(whole ? seg.endUs : words.at(-1)!.endUs)));
        const durationUs = endUs - startUs;
        const relative = (us: number) => Math.min(durationUs, Math.max(0, local(us) - startUs));
        placed.push({
          startUs: host.startUs + startUs,
          durationUs,
          caption: { text, words: words.map((w) => ({ text: w.text, startUs: relative(w.startUs), endUs: relative(w.endUs) })) },
        });
      }
    }
  });
  return placed.sort((a, b) => a.startUs - b.startUs);
}
