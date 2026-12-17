import { canEncodeVideo, getFirstEncodableAudioCodec } from "mediabunny";

export interface ResolvedExportFormat {
  container: "mp4" | "webm"; videoCodec: "avc" | "vp9" | "vp8"; audioCodec: "aac" | "opus";
  hasAudio: boolean; label: string; width: number; height: number; fps: number;
}
export interface ExportSettingsRequest { width: number; height: number; fps: number; quality: "standard" | "high"; hasAudio: boolean }

const CANDIDATES = [
  { container: "mp4", videoCodec: "avc", audioCodec: "aac", label: "MP4 · H.264" },
  { container: "webm", videoCodec: "vp9", audioCodec: "opus", label: "WebM · VP9" },
  { container: "webm", videoCodec: "vp8", audioCodec: "opus", label: "WebM · VP8" },
] as const;

export async function findExportFormat(req: ExportSettingsRequest): Promise<ResolvedExportFormat> {
  const bitrate = req.quality === "high" ? 12_000_000 : 6_000_000;
  for (const c of CANDIDATES) {
    if (!(await canEncodeVideo(c.videoCodec, { width: req.width, height: req.height, bitrate }))) continue;
    let audioCodec: string | null = null;
    if (req.hasAudio) {
      audioCodec = await getFirstEncodableAudioCodec([c.audioCodec], { numberOfChannels: 2, sampleRate: 48_000, bitrate: 128_000 });
      if (!audioCodec) continue;
    }
    return {
      ...c,
      audioCodec: (audioCodec as "aac" | "opus") ?? c.audioCodec,
      hasAudio: !!audioCodec,
      label: audioCodec ? `${c.label} + ${audioCodec === "aac" ? "AAC" : "Opus"}` : c.label,
      width: req.width, height: req.height, fps: req.fps,
    };
  }
  throw new Error("No supported WebCodecs export configuration found in this browser.");
}
