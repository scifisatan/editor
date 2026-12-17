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

  it("evicts by byte-weight budget while keeping the newly inserted entry alive", () => {
    const disposed: string[] = [];
    const cache = new LruCache<{ id: string; bytes: number }>(
      100,
      (v) => disposed.push(v.id),
      (v) => v.bytes,
    );
    cache.set("a:0", { id: "f1", bytes: 40 });
    cache.set("a:1", { id: "f2", bytes: 40 });
    expect(cache.weight).toBe(80);

    // Adding 40 bytes pushes total to 120 > 100 → evicts oldest ("f1").
    cache.set("a:2", { id: "f3", bytes: 40 });
    expect(disposed).toEqual(["f1"]);
    expect(cache.weight).toBe(80);

    // A single frame larger than capacity evicts older frames but never closes itself.
    cache.set("a:3", { id: "huge", bytes: 200 });
    expect(disposed).toEqual(["f1", "f2", "f3"]);
    expect(cache.get("a:3")?.id).toBe("huge");
  });

  it("deleteByPrefix evicts only the target asset without wiping other layers", () => {
    const disposed: string[] = [];
    const cache = new LruCache<{ id: string }>(10, (v) => disposed.push(v.id));
    cache.set("layer1:0", { id: "l1-0" });
    cache.set("layer1:33333", { id: "l1-1" });
    cache.set("layer2:0", { id: "l2-0" });

    cache.deleteByPrefix("layer1:");

    expect(disposed).toEqual(["l1-0", "l1-1"]);
    expect(cache.has("layer1:0")).toBe(false);
    expect(cache.get("layer2:0")?.id).toBe("l2-0");
  });
});
