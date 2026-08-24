/**
 * Command-based undo/redo. Commands describe reversible project mutations.
 * The store executes commands and maintains history stacks.
 */
import type { EditorProject } from "./model/types";

export interface EditorCommand {
  readonly label: string;
  /**
   * Commands sharing a coalesceKey that run back-to-back collapse into ONE
   * history entry (e.g. per-keystroke caption text edits). Omit for discrete
   * actions that must each be undoable individually.
   */
  readonly coalesceKey?: string;
  /** Apply the mutation to a fresh draft of the project. Mutates the draft. */
  apply(draft: EditorProject): void;
}
