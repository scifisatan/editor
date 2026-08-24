/**
 * Command-based undo/redo. Commands describe reversible project mutations.
 * The store executes commands and maintains history stacks.
 */
import type { EditorProject } from "./model/types";

export interface EditorCommand {
  readonly label: string;
  /** Apply the mutation to a fresh draft of the project. Mutates the draft. */
  apply(draft: EditorProject): void;
}

export function createCommand(
  label: string,
  apply: (draft: EditorProject) => void,
): EditorCommand {
  return { label, apply };
}
