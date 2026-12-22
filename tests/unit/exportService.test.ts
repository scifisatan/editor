/**
 * Cancel must work from the first moment of an export. → INV-EXPORT-003
 *
 * Symptom guarded: "Mixing audio…" runs before the worker exists, so Cancel
 * had nothing to post to. The press was ignored and the render went ahead.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

let finishMix!: () => void;
vi.mock("@/lib/media/export/prepareTimelineAudio", () => ({
  prepareTimelineAudio: vi.fn(() => new Promise((resolve) => { finishMix = () => resolve(null); })),
}));

import { ExportService } from "@/lib/media/export/ExportService";
import { createEmptyProject } from "@/lib/editor/model/defaults";

const settings = { width: 720, height: 1280, fps: 30, quality: "standard" } as const;
let workers: Array<{ posted: Array<{ type: string }> }>;

beforeEach(() => {
  workers = [];
  vi.stubGlobal("Worker", class {
    posted: Array<{ type: string }> = [];
    constructor() { workers.push(this); }
    addEventListener() {}
    removeEventListener() {}
    postMessage(m: { type: string }) { this.posted.push(m); }
    terminate() {}
  });
});
afterEach(() => vi.unstubAllGlobals());

const run = (s: ExportService) => s.run(createEmptyProject(), {}, settings, () => {}, () => {});

describe("cancelling an export", () => {
  it("stops during the audio mix, before any worker starts", async () => {
    const service = new ExportService();
    const running = run(service);
    service.cancel();
    await expect(running).rejects.toMatchObject({ name: "ExportCancelledError" });
    finishMix();
    await Promise.resolve();
    expect(workers).toHaveLength(0);
  });

  it("asks the worker to wind down once rendering has begun", async () => {
    const service = new ExportService();
    const running = run(service);
    finishMix();
    await vi.waitFor(() => expect(workers).toHaveLength(1));
    service.cancel();
    expect(workers[0].posted.map((m) => m.type)).toEqual(["export", "cancel"]);
    service.terminate();
    await expect(running).rejects.toMatchObject({ name: "ExportCancelledError" });
  });
});
