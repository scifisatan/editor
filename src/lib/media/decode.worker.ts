/**
 * Preview decode worker — demuxes and decodes video frames off the main thread
 * via mediabunny + WebCodecs, optionally resizing high-res sources to preview
 * bounds before transferring the ImageBitmap back with zero copy.
 *
 * Multiple instances run in a small pool (DecodeWorkerPool) so stacked video
 * layers decode in parallel across CPU cores instead of blocking main-thread
 * compositing, rAF, or React.
 *
 * Worker-safe (INV-LAYER-002): zero DOM / window / React references.
 */
import {
  ALL_FORMATS,
  BlobSource,
  Input,
  VideoSampleSink,
} from "mediabunny";
import {
  SequentialFrameReader,
  videoSampleToBitmap,
} from "./SequentialFrameReader";

export type DecodeWorkerRequest =
  | {
      type: "open";
      id: number;
      assetId: string;
      file: File;
      maxDimension?: number;
    }
  | {
      type: "read";
      id: number;
      assetId: string;
      sourceTimeUs: number;
      maxDimension?: number;
      priority: "render" | "prefetch";
    }
  | {
      type: "cancelPrefetch";
      assetId?: string;
    }
  | {
      type: "close";
      assetId: string;
    };

export type DecodeWorkerResponse =
  | {
      type: "opened";
      id: number;
      assetId: string;
      hasVideo: boolean;
      frameStepUs: number;
    }
  | {
      type: "frame";
      id: number;
      assetId: string;
      bitmap: ImageBitmap | null;
      cancelled?: boolean;
    }
  | {
      type: "error";
      id: number;
      assetId: string;
      message: string;
    };

interface QueuedRead {
  id: number;
  sourceTimeUs: number;
  maxDimension?: number;
  priority: "render" | "prefetch";
}

interface WorkerAssetDecoder {
  assetId: string;
  input: Input;
  videoSink: VideoSampleSink | null;
  reader: SequentialFrameReader | null;
  frameStepUs: number;
  closed: boolean;
  draining: boolean;
  renderQueue: QueuedRead[];
  prefetchQueue: QueuedRead[];
}

const decoders = new Map<string, WorkerAssetDecoder>();

function post(msg: DecodeWorkerResponse, transfer?: Transferable[]): void {
  if (transfer && transfer.length > 0) {
    (self as unknown as { postMessage(m: unknown, t: Transferable[]): void }).postMessage(
      msg,
      transfer,
    );
  } else {
    self.postMessage(msg);
  }
}

async function decodeExact(
  decoder: WorkerAssetDecoder,
  sourceTimeUs: number,
  maxDimension?: number,
): Promise<ImageBitmap | null> {
  if (!decoder.videoSink || decoder.closed) return null;
  const sample = await decoder.videoSink.getSample(sourceTimeUs / 1_000_000);
  if (!sample) return null;
  try {
    return await videoSampleToBitmap(sample, maxDimension, "medium");
  } catch {
    return null;
  } finally {
    sample.close();
  }
}

async function drainDecoder(decoder: WorkerAssetDecoder): Promise<void> {
  if (decoder.draining) return;
  decoder.draining = true;
  try {
    while (!decoder.closed) {
      // Render requests always preempt queued prefetches so playback/scrubbing
      // never waits behind speculative lookahead work.
      const job = decoder.renderQueue.shift() ?? decoder.prefetchQueue.shift();
      if (!job) break;

      if (!decoder.videoSink) {
        post({ type: "frame", id: job.id, assetId: decoder.assetId, bitmap: null });
        continue;
      }

      if (!decoder.reader) {
        decoder.reader = new SequentialFrameReader(decoder.videoSink, {
          maxDimension: job.maxDimension,
        });
      } else if (job.maxDimension !== undefined) {
        decoder.reader.setMaxDimension(job.maxDimension);
      }

      let bitmap: ImageBitmap | null = null;
      try {
        // Evicted buffer frames are closed here: the main thread caches every
        // served and prefetched bitmap it receives, so transferring evicted
        // frames would only duplicate bitmaps across the boundary.
        bitmap = await decoder.reader.readAt(
          job.sourceTimeUs,
          (_tsUs, evicted) => evicted.close(),
          (t) => decodeExact(decoder, t, job.maxDimension),
        );
      } catch {
        bitmap = null;
      }

      if (decoder.closed) {
        bitmap?.close();
        post({
          type: "frame",
          id: job.id,
          assetId: decoder.assetId,
          bitmap: null,
          cancelled: true,
        });
        break;
      }

      if (bitmap) {
        post(
          { type: "frame", id: job.id, assetId: decoder.assetId, bitmap },
          [bitmap],
        );
      } else {
        post({ type: "frame", id: job.id, assetId: decoder.assetId, bitmap: null });
      }
    }
  } finally {
    decoder.draining = false;
  }
}

function cancelQueuedPrefetches(decoder: WorkerAssetDecoder): void {
  if (decoder.prefetchQueue.length === 0) return;
  const dropped = decoder.prefetchQueue.splice(0);
  for (const job of dropped) {
    post({
      type: "frame",
      id: job.id,
      assetId: decoder.assetId,
      bitmap: null,
      cancelled: true,
    });
  }
}

async function handleOpen(
  msg: Extract<DecodeWorkerRequest, { type: "open" }>,
): Promise<void> {
  // Replace any prior session for this assetId cleanly.
  closeDecoder(msg.assetId);

  try {
    const input = new Input({
      formats: ALL_FORMATS,
      source: new BlobSource(msg.file),
    });
    if (!(await input.canRead())) {
      post({
        type: "error",
        id: msg.id,
        assetId: msg.assetId,
        message: "UNSUPPORTED_CONTAINER",
      });
      return;
    }

    let videoTrack = null;
    try {
      videoTrack = await input.getPrimaryVideoTrack();
    } catch {
      videoTrack = null;
    }

    let frameStepUs = 33_333;
    if (videoTrack) {
      try {
        const stats = await videoTrack.computePacketStats(30);
        if (stats.averagePacketRate > 0) {
          frameStepUs = Math.round(1e6 / stats.averagePacketRate);
        }
      } catch {
        frameStepUs = 33_333;
      }
    }

    const videoSink = videoTrack ? new VideoSampleSink(videoTrack) : null;
    const decoder: WorkerAssetDecoder = {
      assetId: msg.assetId,
      input,
      videoSink,
      reader: videoSink
        ? new SequentialFrameReader(videoSink, { maxDimension: msg.maxDimension })
        : null,
      frameStepUs,
      closed: false,
      draining: false,
      renderQueue: [],
      prefetchQueue: [],
    };
    decoders.set(msg.assetId, decoder);
    post({
      type: "opened",
      id: msg.id,
      assetId: msg.assetId,
      hasVideo: !!videoSink,
      frameStepUs,
    });
  } catch (err) {
    post({
      type: "error",
      id: msg.id,
      assetId: msg.assetId,
      message: err instanceof Error ? err.message : "Failed to open video decoder",
    });
  }
}

function closeDecoder(assetId: string): void {
  const decoder = decoders.get(assetId);
  if (!decoder) return;
  decoder.closed = true;
  decoders.delete(assetId);
  decoder.reader?.close();
  decoder.reader = null;

  const cancelled = [...decoder.renderQueue.splice(0), ...decoder.prefetchQueue.splice(0)];
  for (const job of cancelled) {
    post({
      type: "frame",
      id: job.id,
      assetId,
      bitmap: null,
      cancelled: true,
    });
  }
}

self.onmessage = (ev: MessageEvent<DecodeWorkerRequest>) => {
  const msg = ev.data;
  switch (msg.type) {
    case "open":
      void handleOpen(msg);
      break;
    case "read": {
      const decoder = decoders.get(msg.assetId);
      if (!decoder || decoder.closed) {
        post({ type: "frame", id: msg.id, assetId: msg.assetId, bitmap: null });
        return;
      }
      const job: QueuedRead = {
        id: msg.id,
        sourceTimeUs: msg.sourceTimeUs,
        maxDimension: msg.maxDimension,
        priority: msg.priority,
      };
      if (msg.priority === "render") {
        // Supersede stale queued prefetches when a fresh render arrives.
        cancelQueuedPrefetches(decoder);
        decoder.renderQueue.push(job);
      } else {
        // Bound speculative prefetch queue per asset so it cannot pile up.
        if (decoder.prefetchQueue.length >= 6) {
          const stale = decoder.prefetchQueue.shift()!;
          post({
            type: "frame",
            id: stale.id,
            assetId: decoder.assetId,
            bitmap: null,
            cancelled: true,
          });
        }
        decoder.prefetchQueue.push(job);
      }
      void drainDecoder(decoder);
      break;
    }
    case "cancelPrefetch":
      if (msg.assetId) {
        const d = decoders.get(msg.assetId);
        if (d) cancelQueuedPrefetches(d);
      } else {
        for (const d of decoders.values()) cancelQueuedPrefetches(d);
      }
      break;
    case "close":
      closeDecoder(msg.assetId);
      break;
  }
};
