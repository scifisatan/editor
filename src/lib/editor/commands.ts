/**
 * Command-based undo/redo. Commands describe reversible project mutations.
 * The store executes commands and maintains history stacks.
 */
import type { EditorProject } from "./model/types";

export interface EditorCommand {
  readonly label: string;
  /**
   * Consecutive commands sharing a key collapse into a single history entry,
   * so undo steps by edit rather than by keystroke. Omit for atomic actions.
   */
  readonly coalesceKey?: string;
  /**
   * Apply the mutation to a fresh draft of the project. Mutates the draft.
   * Return `false` to reject the command — the draft is discarded and history
   * is left untouched.
   */
  apply(draft: EditorProject): void | boolean;
}

export function createCommand(
  label: string,
  apply: (draft: EditorProject) => void | boolean,
  coalesceKey?: string,
): EditorCommand {
  return { label, apply, coalesceKey };
}
