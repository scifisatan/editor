/**
 * Who owns a keystroke: the focused form control, or the editor's shortcuts?
 *
 * The rule used to be "any <input> owns every key". That is right for text
 * fields — they have their own undo, and typing "s" must not split a clip —
 * but a range slider is an <input> too. After dragging a volume or zoom
 * slider, focus stays on it, so ⌘Z, Space and every other shortcut silently
 * did nothing until the user happened to click somewhere else.
 *
 * Now: text-entry fields own every key; other controls (sliders, checkboxes,
 * buttons, colour wells) own only the keys they actually respond to.
 *
 * Structural types, not DOM types, so the unit rung can prove it in Node.
 */

export interface FocusTarget {
  tagName?: string;
  /** `HTMLInputElement.type` — the browser normalises unknown types to "text". */
  type?: string;
  isContentEditable?: boolean;
}

export interface KeyLike {
  key: string;
  metaKey: boolean;
  ctrlKey: boolean;
}

const TEXT_ENTRY_TYPES = new Set([
  "text", "search", "email", "url", "tel", "password", "number",
  "date", "time", "datetime-local", "month", "week",
]);

/** Keys a non-text control handles itself (slider steps, toggles, activation). */
const CONTROL_KEYS = new Set([
  "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown",
  "Home", "End", "PageUp", "PageDown", " ", "Enter",
]);

export function isTextEntry(el: FocusTarget | null): boolean {
  if (!el) return false;
  if (el.isContentEditable) return true;
  const tag = el.tagName?.toUpperCase();
  if (tag === "TEXTAREA" || tag === "SELECT") return true;
  return tag === "INPUT" && TEXT_ENTRY_TYPES.has((el.type ?? "text").toLowerCase());
}

/**
 * Keys whose plain shortcut also works with ⌘/Ctrl held. Everything else needs
 * the modifier up: ⌘S used to fall through to "s" and split the clip, and ⌘+ /
 * ⌘− zoomed the timeline instead of the page.
 */
const MODIFIER_TOLERANT_KEYS = new Set([
  "ArrowLeft", "ArrowRight", "Home", "End", "Delete", "Backspace",
]);

/** True when a ⌘/Ctrl chord may still trigger the key's plain shortcut. */
export function chordKeepsPlainShortcut(key: string): boolean {
  return MODIFIER_TOLERANT_KEYS.has(key);
}

/** True when the focused element should receive this key instead of the editor. */
export function fieldOwnsKey(el: FocusTarget | null, e: KeyLike): boolean {
  if (!el) return false;
  if (isTextEntry(el)) return true;
  const tag = el.tagName?.toUpperCase();
  const isControl = tag === "INPUT" || tag === "BUTTON";
  // Modifier chords (⌘Z, ⌘C…) are never a control's own key.
  return isControl && !e.metaKey && !e.ctrlKey && CONTROL_KEYS.has(e.key);
}
