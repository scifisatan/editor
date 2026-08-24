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

