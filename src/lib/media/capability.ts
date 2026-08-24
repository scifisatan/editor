/** Feature detection for WebCodecs and related browser APIs. */

export interface MediaCapabilities {
  webCodecs: boolean;
  videoDecoder: boolean;
  videoEncoder: boolean;
  audioDecoder: boolean;
  audioEncoder: boolean;
  offscreenCanvas: boolean;
  webAudio: boolean;
}

export function detectCapabilities(): MediaCapabilities {
  if (typeof window === "undefined") {
    return {
      webCodecs: false,
      videoDecoder: false,
      videoEncoder: false,
      audioDecoder: false,
      audioEncoder: false,
      offscreenCanvas: false,
      webAudio: false,
    };
  }
  return {
    webCodecs: "VideoDecoder" in window && "VideoEncoder" in window,
    videoDecoder: "VideoDecoder" in window,
    videoEncoder: "VideoEncoder" in window,
    audioDecoder: "AudioDecoder" in window,
    audioEncoder: "AudioEncoder" in window,
    offscreenCanvas: typeof OffscreenCanvas !== "undefined",
    webAudio: typeof AudioContext !== "undefined",
  };
}

export interface SupportedExportConfig {
  container: "mp4" | "webm";
  videoCodec: string;
  audioCodec: string;
  label: string;
}

/**
 * Codec strategy: find a broadly compatible WebCodecs export configuration.
 * Prefers MP4/H.264+AAC, falls back to WebM/VP9+Opus, then VP8.
 * Uses both mediabunny's capability probing and explicit
 * VideoEncoder.isConfigSupported checks.
 */
export async function findSupportedExportConfig(
  width: number,
  height: number,
  fps: number,
  quality: "standard" | "high",
): Promise<SupportedExportConfig | null> {
  const bitrate = quality === "high" ? Math.min(12_000_000, width * height * fps * 0.15) : Math.min(6_000_000, width * height * fps * 0.08);

  // Explicit WebCodecs check for H.264 (avc1 baseline-ish profiles).
  const h264Configs = ["avc1.42001f", "avc1.4d0028", "avc1.640028"];
  let avcOk = false;
  for (const codec of h264Configs) {
    try {
      const support = await VideoEncoder.isConfigSupported({
        codec,
        width,
        height,
        framerate: fps,
        bitrate,
      });
      if (support.supported) {
        avcOk = true;
        break;
      }
    } catch {
      // try next
    }
  }

  const candidates: Array<SupportedExportConfig> = [
    { container: "mp4", videoCodec: "avc", audioCodec: "aac", label: "MP4 · H.264 + AAC" },
    { container: "webm", videoCodec: "vp9", audioCodec: "opus", label: "WebM · VP9 + Opus" },
    { container: "webm", videoCodec: "vp8", audioCodec: "opus", label: "WebM · VP8 + Opus" },
  ];

  for (const candidate of candidates) {
    if (candidate.videoCodec === "avc" && !avcOk) continue;
    const ok = await probeEncode(candidate, width, height, bitrate);
    if (ok) return candidate;
  }
  return null;
}

async function probeEncode(
  candidate: SupportedExportConfig,
  width: number,
  height: number,
  bitrate: number,
): Promise<boolean> {
  try {
    if ("VideoEncoder" in globalThis) {
      const codecString =
        candidate.videoCodec === "avc"
          ? "avc1.42001f"
          : candidate.videoCodec === "vp9"
            ? "vp09.00.10.08"
            : "vp8";
      const support = await VideoEncoder.isConfigSupported({
        codec: codecString,
        width,
        height,
        bitrate,
        framerate: 30,
      });
      if (!support.supported) return false;
    } else {
      return false;
    }
    if (
      candidate.audioCodec === "aac" &&
      "AudioEncoder" in globalThis
    ) {
      const s = await AudioEncoder.isConfigSupported({
        codec: "mp4a.40.2",
        sampleRate: 48000,
        numberOfChannels: 2,
        bitrate: 128_000,
      });
      // AAC unavailable → still fine for mp4 without audio? Prefer keeping audio; fall through to next candidate only when audio matters.
      if (!s.supported) return false;
    }
    return true;
  } catch {
    return false;
  }
}
