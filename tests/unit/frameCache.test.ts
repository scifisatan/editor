import { describe, expect, it } from "vitest";
import { LruCache } from "@/lib/media/FrameCache";

/**
 * INV-RES-003: every bitmap that leaves the cache is disposed explicitly.
 * The preview cached the clone it served for a frame AND, a few frames
 * later, the buffered original evicted for the same timestamp — same key.
 * Replacing silently dropped the first bitmap with no close(), so playback
 * leaked full-resolution GPU bitmaps per clip and slowed as it ran.
 */
describe("LruCache — playback does not leak replaced frames", () => {
  it("disposes the previous value when a key is overwritten", () => {
    const disposed: string[] = [];
    const cache = new LruCache<{ id: string }>(4, (v) => disposed.push(v.id));
    cache.set("a:0", { id: "clone" });
    cache.set("a:0", { id: "evicted" });
    expect(disposed).toEqual(["clone"]);
    expect(cache.get("a:0")?.id).toBe("evicted");
  });

  it("does not dispose a value re-set under its own key", () => {
    const disposed: string[] = [];
    const cache = new LruCache<{ id: string }>(4, (v) => disposed.push(v.id));
    const v = { id: "same" };
    cache.set("a:0", v);
    cache.set("a:0", v);
    expect(disposed).toEqual([]);
    expect(cache.get("a:0")).toBe(v);
  });

  it("disposes the least-recently-used value past capacity", () => {
    const disposed: string[] = [];
    const cache = new LruCache<{ id: string }>(2, (v) => disposed.push(v.id));
    cache.set("1", { id: "1" });
    cache.set("2", { id: "2" });
    cache.get("1");
    cache.set("3", { id: "3" });
    expect(disposed).toEqual(["2"]);
  });
});
