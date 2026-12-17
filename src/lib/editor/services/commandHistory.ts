import type { EditorCommand } from "../commands";
import type { EditorProject } from "../model/types";

const HISTORY_LIMIT = 50;

export class CommandHistory {
  private past: EditorProject[] = [];
  private future: EditorProject[] = [];
  private lastCoalesceKey: string | undefined;

  constructor(private project: EditorProject) {}

  get current() { return this.project; }
  get undoDepth() { return this.past.length; }
  get redoDepth() { return this.future.length; }
  get undoStack() { return [...this.past]; }
  get reachableProjects() { return [...this.past, this.project, ...this.future]; }

  execute(command: EditorCommand) {
    const prev = this.project;
    const draft = structuredClone(prev) as EditorProject;
    command.apply(draft);
    draft.updatedAt = Date.now();
    this.project = draft;
    if (command.coalesceKey === undefined || command.coalesceKey !== this.lastCoalesceKey) {
      this.past = [...this.past.slice(-(HISTORY_LIMIT - 1)), prev];
    }
    this.lastCoalesceKey = command.coalesceKey;
    this.future = [];
    return this.snapshot();
  }

  undo() {
    this.lastCoalesceKey = undefined;
    if (!this.past.length) return null;
    const prev = this.past[this.past.length - 1];
    this.future = [this.project, ...this.future.slice(0, HISTORY_LIMIT - 1)];
    this.past = this.past.slice(0, -1);
    this.project = prev;
    return this.snapshot();
  }

  redo() {
    this.lastCoalesceKey = undefined;
    if (!this.future.length) return null;
    const next = this.future[0];
    this.past = [...this.past, this.project];
    this.future = this.future.slice(1);
    this.project = next;
    return this.snapshot();
  }

  replace(project: EditorProject): void { this.project = project; }
  reset(project: EditorProject): void { this.project = project; this.past = []; this.future = []; this.lastCoalesceKey = undefined; }
  snapshot() { return { project: this.project, past: [...this.past], future: [...this.future] }; }
}
