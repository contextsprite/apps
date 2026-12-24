import type { UndoAction, CursorState } from "../undo/types";
import type { BlockJSON } from "../types";

/** Identity and display info for a collaborating peer */
export interface CrdtPeer {
  /** Unique peer identifier */
  id: string;
  /** Display name shown on cursor labels */
  displayName: string;
  /** CSS color for cursor and selection highlights */
  color: string;
}

/** A single CRDT operation entry in the log */
export interface CrdtOperation {
  /** Sequential operation ID */
  id: number;
  /** Timestamp of the operation */
  timestamp: number;
  /** Peer who authored this operation (null = local before peers were set up) */
  peerId: string | null;
  /** One or more actions forming an atomic unit (compound ops like split) */
  actions: UndoAction[];
  /** Cursor state before the operation */
  beforeCursor: CursorState | null;
  /** Cursor state after the operation */
  afterCursor: CursorState | null;
}

/** A remote peer's cursor position, optionally with a selection range */
export interface RemoteCursor {
  peerId: string;
  displayName: string;
  color: string;
  blockId: string;
  offset: number;
  /** If set, the peer has a selection from offset..endOffset */
  endOffset?: number;
  /** If set, the selection spans into this block (multi-block selection) */
  endBlockId?: string;
  /** Timestamp of last cursor update (ms since epoch) */
  lastUpdated?: number;
}

/** Serializable snapshot of a CRDT log */
export interface CrdtLogSnapshot {
  initialState: BlockJSON[];
  operations: CrdtOperation[];
}

/** Default peer colors for multiplayer (soft, distinct hues) */
export const PEER_COLORS = [
  "#e06c75", // red
  "#61afef", // blue
  "#e5c07b", // yellow
  "#98c379", // green
  "#c678dd", // purple
  "#d19a66", // orange
  "#56b6c2", // cyan
  "#be5046", // rust
] as const;
