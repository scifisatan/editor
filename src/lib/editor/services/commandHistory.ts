/**
 * CommandHistory — framework-free undo/redo engine for EditorProject.
 *
 * Extracted from the Zustand store so history semantics can be tested in
 * isolation. The store stays a thin façade over this service.
 *
 * Contract: `execute` clones the project, applies the command to the clone,
 * stamps `updatedAt`, and pushes the previous state onto the undo stack.
 */
import type { EditorCommand } from "../commands";
import type { EditorProject } from "../model/types";

const HISTORY_LIMIT = 50;

export class CommandHistory {
  private project: EditorProject;
  private past: EditorProject[] = [];
  private future: EditorProject[] = [];
  private lastCoalesceKey: string | undefined = undefined;

  constructor(project: EditorProject) {
    this.project = project;
  }

  get current(): EditorProject {
    return this.project;
  }

  get undoDepth(): number {
    return this.past.length;
  }

  get redoDepth(): number {
    return this.future.length;
  }

  /** Snapshot of the undo stack (oldest first). Useful for debugging/tests. */
  get undoStack(): EditorProject[] {
    return [...this.past];
  }

  /**
   * Every project state undo/redo can still reach, including the current one.
   *
   * Callers use this to decide when an external resource (a media file, a
   * decode session) is finally unreferenced: as long as a snapshot here still
   * names an asset, undo can bring it back and its file must outlive the
   * removal. → INV-RES-004
   */
  get reachableProjects(): EditorProject[] {
    return [...this.past, this.project, ...this.future];
  }

  /** Applies a command; returns the new snapshot fields for the store. */
  execute(command: EditorCommand): {
    project: EditorProject;
    past: EditorProject[];
    future: EditorProject[];
  } {
    const previous = this.project;
    const draft = structuredClone(previous) as EditorProject;
    command.apply(draft);
    draft.updatedAt = Date.now();
    this.project = draft;
    // M2: back-to-back commands with the same coalesceKey (e.g. typing a
    // caption character by character) collapse into ONE history entry —
    // otherwise a paragraph of text evicts 50 real edits from the stack.
    const coalesce =
      command.coalesceKey !== undefined &&
      command.coalesceKey === this.lastCoalesceKey;
    if (!coalesce) {
      // The UNDO stack stores the state we came FROM (most recent last).
      this.past = [...this.past.slice(-(HISTORY_LIMIT - 1)), previous];
    }
    this.lastCoalesceKey = command.coalesceKey;
    this.future = [];
    return this.snapshot();
  }

  undo(): ReturnType<CommandHistory["execute"]> | null {
    this.lastCoalesceKey = undefined;
    if (this.past.length === 0) return null;
    const previous = this.past[this.past.length - 1];
    this.future = [this.project, ...this.future.slice(0, HISTORY_LIMIT - 1)];
    this.past = this.past.slice(0, -1);
    this.project = previous;
    return this.snapshot();
  }

  redo(): ReturnType<CommandHistory["execute"]> | null {
    this.lastCoalesceKey = undefined;
    if (this.future.length === 0) return null;
    const next = this.future[0];
    this.past = [...this.past, this.project];
    this.future = this.future.slice(1);
    this.project = next;
    return this.snapshot();
  }

  /** Replaces the current project without touching history. */
  replace(project: EditorProject): void {
    this.project = project;
  }

  reset(project: EditorProject): void {
    this.project = project;
    this.past = [];
    this.future = [];
    this.lastCoalesceKey = undefined;
  }

  /** Returns the current project plus shallow copies of the undo/redo stacks. */
  snapshot(): {
    project: EditorProject;
    past: EditorProject[];
    future: EditorProject[];
  } {
    return {
      project: this.project,
      past: [...this.past],
      future: [...this.future],
    };
  }
}
