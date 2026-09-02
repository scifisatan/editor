/**
 * CRITICAL INVARIANTS — contextual toolbar (Phase 1.4).
 *
 * The toolbar's whole point is showing ONLY what applies to the selection.
 * These tests pin the impossible combinations: text never offers Split or
 * Volume, captions never offer Volume, video never offers text editing. If
 * the config map drifts, the NLE clutter this exists to remove comes back.
 */
import { describe, expect, it } from "vitest";
import {
  TOOLBAR_ITEMS,
  resolveSelectionKind,
} from "@/components/editor/timeline/toolbarConfig";
import type { SelectionKind } from "@/components/editor/timeline/toolbarConfig";

describe("resolveSelectionKind", () => {
  it("classifies by content first, lane type second", () => {
    expect(
      resolveSelectionKind({ caption: { text: "x", words: [] }, overlay: undefined, assetId: undefined }, "caption"),
    ).toBe("caption");
    expect(
      resolveSelectionKind({ overlay: { text: "x", position: { x: 0.5, y: 0.5 }, style: {} as never } }, "hook"),
    ).toBe("text");
  });

  it("classifies media clips by lane type", () => {
    expect(resolveSelectionKind({ assetId: "a1" }, "video")).toBe("video");
    expect(resolveSelectionKind({ assetId: "a1" }, "audio")).toBe("audio");
  });

  it("falls back to lane type for hook/cta overlay clips without payloads", () => {
    expect(resolveSelectionKind({}, "cta")).toBe("text");
    expect(resolveSelectionKind({}, "hook")).toBe("text");
  });

  it("returns none without a selection", () => {
    expect(resolveSelectionKind(null, "video")).toBe("none");
  });
});

describe("TOOLBAR_ITEMS", () => {
  it("never shows Split or Volume for text elements", () => {
    expect(TOOLBAR_ITEMS.text).not.toContain("split");
    expect(TOOLBAR_ITEMS.text).not.toContain("volume");
  });

  it("never shows Volume for captions (text, not sound)", () => {
    expect(TOOLBAR_ITEMS.caption).not.toContain("volume");
  });

  it("never shows text editing for video or audio clips", () => {
    expect(TOOLBAR_ITEMS.video).not.toContain("edit");
    expect(TOOLBAR_ITEMS.audio).not.toContain("edit");
  });

  it("keeps the cutting tools on media clips", () => {
    expect(TOOLBAR_ITEMS.video).toContain("split");
    expect(TOOLBAR_ITEMS.video).toContain("volume");
    expect(TOOLBAR_ITEMS.audio).toContain("split");
    expect(TOOLBAR_ITEMS.audio).toContain("volume");
  });

  it("gives captions their own editing actions", () => {
    expect(TOOLBAR_ITEMS.caption).toContain("edit");
    expect(TOOLBAR_ITEMS.caption).toContain("merge-captions");
  });

  it("shows a hint (no actions) when nothing is selected", () => {
    expect(TOOLBAR_ITEMS.none).toHaveLength(0);
  });

  it("always offers a way to delete a selected clip", () => {
    const kinds: SelectionKind[] = ["video", "audio", "caption", "text"];
    for (const kind of kinds) expect(TOOLBAR_ITEMS[kind]).toContain("delete");
  });
});