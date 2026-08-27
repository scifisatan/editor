/**
 * Export codec strategy — resolves a supported WebCodecs export configuration.
 * Prefers MP4/H.264+AAC; falls back to WebM/VP9 or VP8 with Opus.
 */
import {
  canEncodeVideo,
  getFirstEncodableAudioCodec,
} from "mediabunny";

export interface ResolvedExportFormat {
  container: "mp4" | "webm";
  videoCodec: "avc" | "vp9" | "vp8";
  audioCodec: "aac" | "opus";
  hasAudio: boolean;
  label: string;
  width: number;
  height: number;
  fps: number;
}

export interface ExportSettingsRequest {
  width: number;
  height: number;
  fps: number;
  quality: "standard" | "high";
  hasAudio: boolean;
}

export async function findExportFormat(
  req: ExportSettingsRequest,
): Promise<ResolvedExportFormat> {
  const bitrate =
    req.quality === "high" ? 12_000_000 : 6_000_000;

  const candidates: Array<{
    container: "mp4" | "webm";
    videoCodec: "avc" | "vp9" | "vp8";
    audioCodec: "aac" | "opus";
    label: string;
  }> = [
    { container: "mp4", videoCodec: "avc", audioCodec: "aac", label: "MP4 · H.264" },
    { container: "webm", videoCodec: "vp9", audioCodec: "opus", label: "WebM · VP9" },
    { container: "webm", videoCodec: "vp8", audioCodec: "opus", label: "WebM · VP8" },
  ];

  /** Audio is only named when a track is actually muxed. */
  const labelFor = (base: string, codec: string | null) =>
    codec ? `${base} + ${codec === "aac" ? "AAC" : "Opus"}` : base;

  for (const c of candidates) {
    const vOk = await canEncodeVideo(c.videoCodec, {
      width: req.width,
      height: req.height,
      bitrate,
    });
    if (!vOk) continue;

    let audioCodec: string | null = null;
    if (req.hasAudio) {
      audioCodec = await getFirstEncodableAudioCodec([c.audioCodec], {
        numberOfChannels: 2,
        sampleRate: 48_000,
        bitrate: 128_000,
      });
      if (!audioCodec && c.container === "mp4") continue; // prefer keeping audio
      if (!audioCodec && c.audioCodec !== "aac") continue;
    }

    return {
      container: c.container,
      videoCodec: c.videoCodec,
      audioCodec: (audioCodec as "aac" | "opus") ?? c.audioCodec,
      hasAudio: !!audioCodec,
      label: labelFor(c.label, audioCodec),
      width: req.width,
      height: req.height,
      fps: req.fps,
    };
  }
  throw new Error(
    "No supported WebCodecs export configuration found in this browser.",
  );
}
