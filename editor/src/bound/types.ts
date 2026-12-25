/**
 * The interface between the editor and a host that owns the note document.
 * See editor/BINDING.md. The editor holds no merge state: it shows blocks,
 * sends small edits, and is told small changes.
 *
 * The JSON of an edit is the JSON of `sprite_notes::Edit` in the hub, with
 * these additions: `id` on insert_block, `marks` on insert_block, the two
 * mark edits, and where a removed or moved block was (`was`, `from`) and
 * where a joined block's text went (`into`). All offsets and lengths are UTF-16 units, as in JavaScript
 * strings.
 */

/** The note document's block kinds. */
export type BlockKind = "paragraph" | "heading" | "list_item" | "task" | "quote" | "code";

export type MarkValue = string | number | boolean;

/** Formatting over [start, end) of a block's text. */
export interface Mark {
  name: string;
  value: MarkValue;
  start: number;
  end: number;
}

/** One block as the host gives it to the editor. */
export interface NoteBlock {
  id: string;
  kind: BlockKind;
  /** Heading level (1 to 6) or list indent; 0 otherwise. */
  level: number;
  /** Only meaningful for tasks. */
  checked: boolean;
  text: string;
  marks: Mark[];
}

/** Where a new or moved block goes. */
export type Place = "start" | "end" | { after: string } | { before: string };

export type Edit =
  | { op: "insert_text"; block: string; offset: number; text: string }
  | { op: "delete_text"; block: string; offset: number; len: number }
  | { op: "set_mark"; block: string; start: number; end: number; name: string; value: MarkValue }
  | { op: "clear_mark"; block: string; start: number; end: number; name: string }
  | {
      op: "insert_block";
      at: Place;
      /** The new block's id. The side that makes the block names it. */
      id: string;
      kind: BlockKind;
      level: number;
      checked: boolean;
      text: string;
      marks?: Mark[];
    }
  | {
      op: "delete_block";
      block: string;
      /** Where the block was: "start" or after the block before it. */
      was?: Place;
      /** A join: the block's text was put into this block, starting at this offset, by the edits before this one. */
      into?: { block: string; offset: number };
    }
  | {
      op: "move_block";
      block: string;
      /** Where it goes, read with the block already taken out. */
      at: Place;
      /** Where the block was: "start" or after the block before it. */
      from?: Place;
    }
  | { op: "set_kind"; block: string; kind: BlockKind; level: number }
  | { op: "set_checked"; block: string; checked: boolean };

/**
 * What the editor needs from whoever owns the note. On the desktop this is a
 * Tauri command each way; in a browser it is the in-memory stand-in.
 */
export interface NoteHost {
  /** The note as it is now. Called once, before anything else. */
  open(): NoteBlock[] | Promise<NoteBlock[]>;
  /**
   * Edits the person just made, in order. The editor has already drawn them
   * and does not wait for the answer.
   */
  apply(edits: Edit[]): void | Promise<void>;
  /**
   * Changes made by other writers, already merged by the host, in the order
   * they must be applied to what the editor shows. Returns "stop listening".
   */
  subscribe(listener: (changes: Edit[]) => void): () => void;
}
