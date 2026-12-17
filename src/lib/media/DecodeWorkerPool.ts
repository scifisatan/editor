/**
 * DecodeWorkerPool — distributes preview video decoding across a small pool of
 * dedicated Web Workers so multi-layer timelines decode in parallel off the
 * main thread.
 *
 * Each video asset is pinned to the least-loaded worker slot so its
 * SequentialFrameReader stays warm across playback frames. When Workers are
 * unavailable (Node unit tests, restricted environments) or fail to boot, the
 * pool disables itself cleanly and MediaEngine falls back to main-thread
 * decoding.
 */
import type {
  DecodeWorkerRequest,
  DecodeWorkerResponse,
} from "./decode.worker";

export interface WorkerLike {
  onmessage: ((ev: MessageEvent<DecodeWorkerResponse>) => void) | null;
  onerror: ((ev: ErrorEvent) => void) | null;
  postMessage(message: DecodeWorkerRequest, transfer?: Transferable[]): void;
  terminate(): void;
}

export interface OpenAssetResult {
  hasVideo: boolean;
  frameStepUs: number;
}

interface PendingRequest {
  assetId: string;
  resolve: (value: unknown) => void;
}

interface WorkerSlot {
  worker: WorkerLike;
  assets: Set<string>;
}

export interface DecodePoolStats {
  enabled: boolean;
  workerCount: number;
  activeAssets: number;
}

function defaultMaxWorkers(): number {
  const cores =
    typeof navigator !== "undefined" && navigator.hardwareConcurrency
      ? navigator.hardwareConcurrency
      : 4;
  return Math.min(4, Math.max(2, Math.floor(cores / 2)));
}

export class DecodeWorkerPool {
  private slots: WorkerSlot[] = [];
  private assetToSlot = new Map<string, number>();
  private openPromises = new Map<string, Promise<OpenAssetResult | null>>();
  private pending = new Map<number, PendingRequest>();
  private nextId = 1;
  private disabled = false;
  private maxWorkers: number;
  private factory: () => WorkerLike;

  constructor(options?: {
    maxWorkers?: number;
    workerFactory?: () => WorkerLike;
  }) {
    this.maxWorkers = Math.max(1, options?.maxWorkers ?? defaultMaxWorkers());
    this.factory =
      options?.workerFactory ??
      (() =>
        new Worker(new URL("./decode.worker.ts", import.meta.url), {
          type: "module",
        }) as unknown as WorkerLike);

    if (!options?.workerFactory && typeof Worker === "undefined") {
      this.disabled = true;
    }
  }

  get isAvailable(): boolean {
    return !this.disabled;
  }

  hasAsset(assetId: string): boolean {
    return !this.disabled && this.assetToSlot.has(assetId);
  }

  getStats(): DecodePoolStats {
    return {
      enabled: !this.disabled,
      workerCount: this.slots.length,
      activeAssets: this.assetToSlot.size,
    };
  }

  /**
   * Opens a video asset on the least-loaded decode worker.
   * Returns null if workers are unavailable or opening failed.
   */
  openAsset(
    assetId: string,
    file: File,
    maxDimension?: number,
  ): Promise<OpenAssetResult | null> {
    if (this.disabled) return Promise.resolve(null);
    const existing = this.openPromises.get(assetId);
    if (existing) return existing;

    const slotIdx = this.pickOrSpawnSlot();
    if (slotIdx === null) return Promise.resolve(null);

    const slot = this.slots[slotIdx];
    slot.assets.add(assetId);
    this.assetToSlot.set(assetId, slotIdx);

    const id = this.nextId++;
    const promise = new Promise<OpenAssetResult | null>((resolve) => {
      this.pending.set(id, {
        assetId,
        resolve: resolve as (v: unknown) => void,
      });
      try {
        slot.worker.postMessage({
          type: "open",
          id,
          assetId,
          file,
          maxDimension,
        });
      } catch {
        this.pending.delete(id);
        slot.assets.delete(assetId);
        this.assetToSlot.delete(assetId);
        this.openPromises.delete(assetId);
        resolve(null);
      }
    });

    this.openPromises.set(assetId, promise);
    void promise.then((res) => {
      if (!res) {
        slot.assets.delete(assetId);
        if (this.assetToSlot.get(assetId) === slotIdx) {
          this.assetToSlot.delete(assetId);
        }
        if (this.openPromises.get(assetId) === promise) {
          this.openPromises.delete(assetId);
        }
      }
    });
    return promise;
  }

  async readFrame(
    assetId: string,
    sourceTimeUs: number,
    options?: { maxDimension?: number; priority?: "render" | "prefetch" },
  ): Promise<ImageBitmap | null> {
    if (this.disabled) return null;
    const opening = this.openPromises.get(assetId);
    if (!opening) return null;
    const opened = await opening;
    if (!opened || !opened.hasVideo) return null;

    const slotIdx = this.assetToSlot.get(assetId);
    if (slotIdx === undefined) return null;
    const slot = this.slots[slotIdx];
    if (!slot) return null;

    const id = this.nextId++;
    return new Promise<ImageBitmap | null>((resolve) => {
      this.pending.set(id, {
        assetId,
        resolve: resolve as (v: unknown) => void,
      });
      try {
        slot.worker.postMessage({
          type: "read",
          id,
          assetId,
          sourceTimeUs,
          maxDimension: options?.maxDimension,
          priority: options?.priority ?? "render",
        });
      } catch {
        this.pending.delete(id);
        resolve(null);
      }
    });
  }

  cancelPrefetch(assetId?: string): void {
    if (this.disabled) return;
    if (assetId) {
      const slotIdx = this.assetToSlot.get(assetId);
      if (slotIdx === undefined) return;
      try {
        this.slots[slotIdx]?.worker.postMessage({
          type: "cancelPrefetch",
          assetId,
        });
      } catch {
        // ignore
      }
      return;
    }
    for (const slot of this.slots) {
      try {
        slot.worker.postMessage({ type: "cancelPrefetch" });
      } catch {
        // ignore
      }
    }
  }

  closeAsset(assetId: string): void {
    const slotIdx = this.assetToSlot.get(assetId);
    this.assetToSlot.delete(assetId);
    this.openPromises.delete(assetId);

    if (slotIdx !== undefined) {
      const slot = this.slots[slotIdx];
      if (slot) {
        slot.assets.delete(assetId);
        try {
          slot.worker.postMessage({ type: "close", assetId });
        } catch {
          // ignore
        }
      }
    }

    // Resolve any pending requests for this asset immediately so callers don't hang.
    for (const [id, req] of this.pending.entries()) {
      if (req.assetId === assetId) {
        this.pending.delete(id);
        req.resolve(null);
      }
    }
  }

  dispose(): void {
    this.disabled = true;
    for (const req of this.pending.values()) req.resolve(null);
    this.pending.clear();
    this.assetToSlot.clear();
    this.openPromises.clear();
    for (const slot of this.slots) {
      try {
        slot.worker.terminate();
      } catch {
        // ignore
      }
    }
    this.slots = [];
  }

  // -------------------------------------------------------------------------
  // Internals
  // -------------------------------------------------------------------------

  private pickOrSpawnSlot(): number | null {
    // Prefer an idle existing worker first.
    let bestIdx = -1;
    let bestLoad = Infinity;
    for (let i = 0; i < this.slots.length; i++) {
      const load = this.slots[i].assets.size;
      if (load === 0) return i;
      if (load < bestLoad) {
        bestLoad = load;
        bestIdx = i;
      }
    }

    // Spawn a new worker up to maxWorkers so distinct layers run in parallel.
    if (this.slots.length < this.maxWorkers) {
      try {
        const worker = this.factory();
        const slotIndex = this.slots.length;
        worker.onmessage = (ev) => this.handleMessage(ev.data);
        worker.onerror = () => this.handleWorkerFailure(slotIndex);
        this.slots.push({ worker, assets: new Set() });
        return slotIndex;
      } catch {
        if (this.slots.length === 0) {
          this.disabled = true;
          return null;
        }
      }
    }

    return bestIdx >= 0 ? bestIdx : null;
  }

  private handleMessage(msg: DecodeWorkerResponse): void {
    const req = this.pending.get(msg.id);
    if (!req) {
      // Request was already cancelled or asset was closed — dispose transferred
      // bitmap explicitly so native memory never leaks (INV-RES-003).
      if (msg.type === "frame" && msg.bitmap) {
        msg.bitmap.close();
      }
      return;
    }
    this.pending.delete(msg.id);

    if (msg.type === "opened") {
      req.resolve({ hasVideo: msg.hasVideo, frameStepUs: msg.frameStepUs });
      return;
    }
    if (msg.type === "frame") {
      if (msg.bitmap && !this.assetToSlot.has(msg.assetId)) {
        msg.bitmap.close();
        req.resolve(null);
        return;
      }
      req.resolve(msg.bitmap);
      return;
    }
    // type === "error"
    const slotIdx = this.assetToSlot.get(msg.assetId);
    if (slotIdx !== undefined) {
      this.slots[slotIdx]?.assets.delete(msg.assetId);
      this.assetToSlot.delete(msg.assetId);
    }
    this.openPromises.delete(msg.assetId);
    req.resolve(null);
  }

  private handleWorkerFailure(slotIndex: number): void {
    const slot = this.slots[slotIndex];
    if (!slot) return;
    const affected = new Set(slot.assets);
    slot.assets.clear();
    for (const assetId of affected) {
      this.assetToSlot.delete(assetId);
      this.openPromises.delete(assetId);
    }
    for (const [id, req] of this.pending.entries()) {
      if (affected.has(req.assetId)) {
        this.pending.delete(id);
        req.resolve(null);
      }
    }
    // Disable pool cleanly so MediaEngine falls back to main-thread decoding.
    this.dispose();
  }
}
