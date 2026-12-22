/**
 * Shortcuts must not die after touching a slider. → INV-UI-002
 *
 * Symptom guarded: drag a volume or zoom slider, press ⌘Z, nothing happens —
 * focus stayed on the <input type="range"> and every <input> used to swallow
 * every key.
 */
import { describe, expect, it } from "vitest";
import { chordKeepsPlainShortcut, fieldOwnsKey } from "@/components/editor/keyboardFocus";

const key = (k: string, mods: Partial<{ metaKey: boolean; ctrlKey: boolean }> = {}) => ({
  key: k,
  metaKey: false,
  ctrlKey: false,
  ...mods,
});
const slider = { tagName: "INPUT", type: "range" };
const textField = { tagName: "INPUT", type: "text" };

describe("who owns a keystroke", () => {
  it("lets ⌘Z reach the editor while a slider is focused", () => {
    expect(fieldOwnsKey(slider, key("z", { metaKey: true }))).toBe(false);
    expect(fieldOwnsKey(slider, key("z", { ctrlKey: true }))).toBe(false);
  });

  it("lets bare-letter shortcuts through from a slider or a button", () => {
    expect(fieldOwnsKey(slider, key("s"))).toBe(false);
    expect(fieldOwnsKey({ tagName: "BUTTON" }, key("s"))).toBe(false);
  });

  it("leaves a slider its own arrow keys, so nudging volume does not seek", () => {
    expect(fieldOwnsKey(slider, key("ArrowLeft"))).toBe(true);
    expect(fieldOwnsKey(slider, key("Home"))).toBe(true);
  });

  it("leaves a focused button its Space and Enter", () => {
    expect(fieldOwnsKey({ tagName: "BUTTON" }, key(" "))).toBe(true);
    expect(fieldOwnsKey({ tagName: "BUTTON" }, key("Enter"))).toBe(true);
  });

  it("gives text fields every key, including ⌘Z for their own undo", () => {
    expect(fieldOwnsKey(textField, key("s"))).toBe(true);
    expect(fieldOwnsKey(textField, key("z", { metaKey: true }))).toBe(true);
    expect(fieldOwnsKey({ tagName: "TEXTAREA" }, key(" "))).toBe(true);
    expect(fieldOwnsKey({ tagName: "DIV", isContentEditable: true }, key("x"))).toBe(true);
    expect(fieldOwnsKey({ tagName: "INPUT", type: "number" }, key("ArrowUp"))).toBe(true);
  });

  it("owns nothing when nothing is focused", () => {
    expect(fieldOwnsKey(null, key("z", { metaKey: true }))).toBe(false);
  });
});

describe("a ⌘ chord is not its bare letter (INV-UI-005)", () => {
  it("⌘S, ⌘B, ⌘N never run the S, B or N shortcut", () => {
    for (const k of ["s", "b", "n", "q", "w", "m", " "]) expect(chordKeepsPlainShortcut(k)).toBe(false);
  });
  it("navigation and delete keys keep working with a modifier held", () => {
    for (const k of ["ArrowLeft", "ArrowRight", "Home", "End", "Delete", "Backspace"]) expect(chordKeepsPlainShortcut(k)).toBe(true);
  });
});
