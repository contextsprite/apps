import type { UndoAction, UndoEntry, CursorState } from "./types";

export interface UndoManagerOptions {
  /** Maximum entries in the undo stack (default 200) */
  maxEntries?: number;
  /** Max ms between content changes on the same block to merge them (default 500) */
  mergeWindow?: number;
}

/**
 * Transaction-aware undo/redo history manager.
 *
 * Records individual actions or compound groups (e.g., block split = content
 * change + block add). Consecutive content changes on the same block within
 * `mergeWindow` ms are automatically coalesced into a single entry.
 */
export class UndoManager {
  private undoStack: UndoEntry[] = [];
  private redoStack: UndoEntry[] = [];
  private readonly maxEntries: number;
  private readonly mergeWindow: number;

  // Compound grouping state
  private compoundActions: UndoAction[] | null = null;
  private compoundBeforeCursor: CursorState | null = null;

  constructor(options?: UndoManagerOptions) {
    this.maxEntries = options?.maxEntries ?? 200;
    this.mergeWindow = options?.mergeWindow ?? 500;
  }

  /** Start grouping actions into a single compound entry */
  beginGroup(beforeCursor: CursorState | null): void {
    this.compoundActions = [];
    this.compoundBeforeCursor = beforeCursor;
  }

  /** Whether a compound group is currently active */
  get isGrouping(): boolean {
    return this.compoundActions !== null;
  }

  /**
   * Record an undoable action.
   *
   * If a compound group is active, the action is appended to the group.
   * Otherwise, consecutive content changes on the same block within
   * `mergeWindow` are merged into the last entry.
   */
  record(
    action: UndoAction,
    beforeCursor: CursorState | null,
    afterCursor: CursorState | null,
  ): void {
    if (this.compoundActions !== null) {
      this.compoundActions.push(action);
      return;
    }

    // Try to merge consecutive content changes on the same block
    if (action.type === "contentChange" && this.undoStack.length > 0) {
      const last = this.undoStack[this.undoStack.length - 1];
      if (
        last.actions.length === 1 &&
        last.actions[0].type === "contentChange" &&
        last.actions[0].blockId === action.blockId &&
        Date.now() - last.timestamp < this.mergeWindow
      ) {
        // Merge: keep the original `before`, update the `after`
        last.actions[0] = {
          ...last.actions[0],
          after: action.after,
        };
        last.afterCursor = afterCursor;
        last.timestamp = Date.now();
        this.redoStack = [];
        return;
      }
    }

    this.pushEntry({
      actions: [action],
      beforeCursor,
      afterCursor,
      timestamp: Date.now(),
    });
  }

  /** End compound group and push as a single entry */
  endGroup(afterCursor: CursorState | null): void {
    if (this.compoundActions === null) return;
    const actions = this.compoundActions;
    this.compoundActions = null;
    if (actions.length > 0) {
      this.pushEntry({
        actions,
        beforeCursor: this.compoundBeforeCursor,
        afterCursor,
        timestamp: Date.now(),
      });
    }
    this.compoundBeforeCursor = null;
  }

  private pushEntry(entry: UndoEntry): void {
    this.undoStack.push(entry);
    if (this.undoStack.length > this.maxEntries) {
      this.undoStack.shift();
    }
    this.redoStack = [];
  }

  /** Pop the last undo entry. Returns null if nothing to undo. */
  popUndo(): UndoEntry | null {
    const entry = this.undoStack.pop() ?? null;
    if (entry) {
      this.redoStack.push(entry);
    }
    return entry;
  }

  /** Pop the last redo entry. Returns null if nothing to redo. */
  popRedo(): UndoEntry | null {
    const entry = this.redoStack.pop() ?? null;
    if (entry) {
      this.undoStack.push(entry);
    }
    return entry;
  }

  canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  clear(): void {
    this.undoStack = [];
    this.redoStack = [];
    this.compoundActions = null;
    this.compoundBeforeCursor = null;
  }

  get undoSize(): number {
    return this.undoStack.length;
  }

  get redoSize(): number {
    return this.redoStack.length;
  }
}
