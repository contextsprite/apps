import type { UndoAction, CursorState } from "../undo/types";
import type { BlockJSON } from "../types";
import type { CrdtOperation, CrdtLogSnapshot } from "./types";

/**
 * Append-only operation log for CRDT-style change tracking.
 *
 * Captures an initial editor snapshot and every subsequent edit as an
 * immutable operation entry. Supports compound grouping (e.g., block split
 * = content change + block add) so multi-action edits replay atomically.
 *
 * Each operation is tagged with a `peerId` to identify which collaborating
 * peer authored the change.
 */
export class CrdtLog {
  private initialState: BlockJSON[] = [];
  private operations: CrdtOperation[] = [];
  private nextId = 0;

  /** The local peer ID attached to new operations */
  private _localPeerId: string | null = null;

  // Compound grouping state
  private _grouping = false;
  private _groupActions: UndoAction[] = [];
  private _groupBeforeCursor: CursorState | null = null;

  /** Set the local peer ID for subsequent operations */
  setLocalPeerId(peerId: string): void {
    this._localPeerId = peerId;
  }

  /** Get the current local peer ID */
  getLocalPeerId(): string | null {
    return this._localPeerId;
  }

  /** Capture the initial editor state */
  setInitialState(blocks: BlockJSON[]): void {
    this.initialState = blocks.map((b) => ({
      ...b,
      content: { ...b.content },
      metadata: { ...b.metadata },
    }));
  }

  /** Start grouping actions into a single atomic operation */
  beginGroup(beforeCursor: CursorState | null): void {
    this._grouping = true;
    this._groupActions = [];
    this._groupBeforeCursor = beforeCursor;
  }

  /** Whether a compound group is currently active */
  get isGrouping(): boolean {
    return this._grouping;
  }

  /**
   * Record an action. If a compound group is active, the action is
   * buffered until `endGroup()` is called.
   */
  record(
    action: UndoAction,
    beforeCursor: CursorState | null,
    afterCursor: CursorState | null,
  ): void {
    if (this._grouping) {
      this._groupActions.push(action);
      return;
    }

    this.operations.push({
      id: this.nextId++,
      timestamp: Date.now(),
      peerId: this._localPeerId,
      actions: [action],
      beforeCursor,
      afterCursor,
    });
  }

  /**
   * Append an externally-built operation (e.g. from a remote peer).
   * Assigns a new sequential ID but preserves the original peerId.
   */
  appendRemote(op: Omit<CrdtOperation, "id">): void {
    this.operations.push({
      ...op,
      id: this.nextId++,
    });
  }

  /** End compound group and push as a single atomic operation */
  endGroup(afterCursor: CursorState | null): void {
    if (!this._grouping) return;
    const actions = this._groupActions;
    this._grouping = false;
    this._groupActions = [];

    if (actions.length > 0) {
      this.operations.push({
        id: this.nextId++,
        timestamp: Date.now(),
        peerId: this._localPeerId,
        actions,
        beforeCursor: this._groupBeforeCursor,
        afterCursor,
      });
    }
    this._groupBeforeCursor = null;
  }

  /** Total number of operations in the log */
  getOperationCount(): number {
    return this.operations.length;
  }

  /** Get a specific operation by index */
  getOperation(index: number): CrdtOperation | undefined {
    return this.operations[index];
  }

  /** Get the initial editor state */
  getInitialState(): BlockJSON[] {
    return this.initialState;
  }

  /** Get all operations */
  getOperations(): readonly CrdtOperation[] {
    return this.operations;
  }

  /** Clear all recorded operations (keeps initial state) */
  clear(): void {
    this.operations = [];
    this.nextId = 0;
    this._grouping = false;
    this._groupActions = [];
    this._groupBeforeCursor = null;
  }

  /** Serialize the log */
  toJSON(): CrdtLogSnapshot {
    return {
      initialState: this.initialState,
      operations: [...this.operations],
    };
  }
}
