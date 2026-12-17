import { describe, expect, it, vi } from "vitest";
import { DecodeWorkerPool, type WorkerLike } from "@/lib/media/DecodeWorkerPool";
import type { DecodeWorkerRequest, DecodeWorkerResponse } from "@/lib/media/decode.worker";

function createFakeWorker() {
  const sent: DecodeWorkerRequest[] = [];
  const worker: WorkerLike & {
    sent: DecodeWorkerRequest[];
    emit: (msg: DecodeWorkerResponse) => void;
    terminated: boolean;
  } = {
    sent,
    terminated: false,
    onmessage: null,
    onerror: null,
    postMessage(msg) {
      sent.push(msg);
    },
    emit(msg) {
      this.onmessage?.({ data: msg } as MessageEvent<DecodeWorkerResponse>);
    },
    terminate() {
      this.terminated = true;
    },
  };
  return worker;
}

describe("DecodeWorkerPool", () => {
  it("distributes multiple video assets across parallel workers (least-loaded)", async () => {
    const workers: ReturnType<typeof createFakeWorker>[] = [];
    const pool = new DecodeWorkerPool({
      maxWorkers: 3,
      workerFactory: () => {
        const w = createFakeWorker();
        workers.push(w);
        return w;
      },
    });

    const f = {} as File;
    const p1 = pool.openAsset("a1", f);
    const p2 = pool.openAsset("a2", f);
    const p3 = pool.openAsset("a3", f);

    expect(workers).toHaveLength(3);
    workers.forEach((w, idx) => {
      const openReq = w.sent[0] as Extract<DecodeWorkerRequest, { type: "open" }>;
      expect(openReq.assetId).toBe(`a${idx + 1}`);
      w.emit({
        type: "opened",
        id: openReq.id,
        assetId: openReq.assetId,
        hasVideo: true,
        frameStepUs: 33_333,
      });
    });

    const [r1, r2, r3] = await Promise.all([p1, p2, p3]);
    expect(r1?.hasVideo).toBe(true);
    expect(r2?.hasVideo).toBe(true);
    expect(r3?.hasVideo).toBe(true);
    expect(pool.getStats()).toEqual({ enabled: true, workerCount: 3, activeAssets: 3 });
  });

  it("closes late-arriving bitmaps explicitly when an asset is closed mid-decode (INV-RES-003)", async () => {
    const w = createFakeWorker();
    const pool = new DecodeWorkerPool({
      maxWorkers: 1,
      workerFactory: () => w,
    });

    const openP = pool.openAsset("a1", {} as File);
    const openReq = w.sent[0] as Extract<DecodeWorkerRequest, { type: "open" }>;
    w.emit({ type: "opened", id: openReq.id, assetId: "a1", hasVideo: true, frameStepUs: 33_333 });
    await openP;

    const readP = pool.readFrame("a1", 100_000, { maxDimension: 720, priority: "render" });
    await Promise.resolve();
    const readReq = w.sent[1] as Extract<DecodeWorkerRequest, { type: "read" }>;
    expect(readReq.type).toBe("read");

    // Asset is destroyed before the worker responds.
    pool.closeAsset("a1");
    expect(await readP).toBeNull();

    // Late bitmap arrives from the worker — must be closed immediately.
    const lateBitmap = { width: 720, height: 1280, close: vi.fn() } as unknown as ImageBitmap;
    w.emit({ type: "frame", id: readReq.id, assetId: "a1", bitmap: lateBitmap });
    expect(lateBitmap.close).toHaveBeenCalledTimes(1);
  });

  it("forwards cancelPrefetch and disables cleanly on worker crash", async () => {
    const w = createFakeWorker();
    const pool = new DecodeWorkerPool({
      maxWorkers: 1,
      workerFactory: () => w,
    });

    const openP = pool.openAsset("a1", {} as File);
    const openReq = w.sent[0] as Extract<DecodeWorkerRequest, { type: "open" }>;
    w.emit({ type: "opened", id: openReq.id, assetId: "a1", hasVideo: true, frameStepUs: 33_333 });
    await openP;

    pool.cancelPrefetch("a1");
    expect(w.sent.some((m) => m.type === "cancelPrefetch" && m.assetId === "a1")).toBe(true);

    w.onerror?.({} as ErrorEvent);
    expect(pool.isAvailable).toBe(false);
    expect(w.terminated).toBe(true);
  });
});
