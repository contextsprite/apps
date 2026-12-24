import type { AttributedString } from "../attributed-string";
import type { BlockMetadata } from "../schema";

/** Snapshot of a block's full state for undo/redo */
export interface BlockSnapshot {
  id: string;
  type: string;
  content: AttributedString;
  metadata: BlockMetadata;
}

/** Cursor position within the editor */
export interface CursorState {
  blockId: string;
  offset: number;
}

/** A single reversible action within an undo entry */
export type UndoAction =
  | {
      type: "contentChange";
      blockId: string;
      before: { content: AttributedString; metadata: BlockMetadata; blockType: string };
      after: { content: AttributedString; metadata: BlockMetadata; blockType: string };
    }
  | { type: "addBlock"; block: BlockSnapshot; index: number }
  | { type: "removeBlock"; block: BlockSnapshot; index: number }
  | { type: "moveBlock"; blockId: string; fromIndex: number; toIndex: number };

/** A group of actions that form a single undoable unit */
export interface UndoEntry {
  actions: UndoAction[];
  beforeCursor: CursorState | null;
  afterCursor: CursorState | null;
  timestamp: number;
}
