export type MediaErrorCode =
  | "UNSUPPORTED_CONTAINER"
  | "UNSUPPORTED_VIDEO_CODEC"
  | "UNSUPPORTED_AUDIO_CODEC"
  | "DEMUX_FAILED"
  | "DECODE_FAILED"
  | "ENCODE_FAILED"
  | "MUX_FAILED"
  | "EXPORT_CANCELLED";

const FRIENDLY_MESSAGES: Record<MediaErrorCode, string> = {
  UNSUPPORTED_CONTAINER:
    "This file can't be read. It may be damaged, or not a supported format (MP4, MOV, WebM).",
  UNSUPPORTED_VIDEO_CODEC:
    "Your browser can't decode this video codec. Try an H.264 or VP9 file.",
  UNSUPPORTED_AUDIO_CODEC:
    "Your browser can't decode this file's audio track. The video will still be used without sound.",
  DEMUX_FAILED: "Couldn't read this media file. It may be corrupted.",
  DECODE_FAILED: "Something went wrong while decoding this video.",
  ENCODE_FAILED: "Something went wrong while encoding your video.",
  MUX_FAILED: "Something went wrong while packaging your video file.",
  EXPORT_CANCELLED: "Export was cancelled.",
};

export class MediaError extends Error {
  readonly code: MediaErrorCode;
  readonly detail?: string;

  constructor(code: MediaErrorCode, detail?: string) {
    super(FRIENDLY_MESSAGES[code]);
    this.name = "MediaError";
    this.code = code;
    this.detail = detail;
  }
}
