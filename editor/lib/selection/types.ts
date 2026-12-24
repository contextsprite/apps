/** Selection within a single block */
export interface InlineSelection {
  blockId: string;
  start: number;
  end: number;
}

/** Selection spanning multiple blocks */
export interface MultiBlockSelection {
  anchorBlockId: string;
  anchorOffset: number;
  focusBlockId: string;
  focusOffset: number;
  selectedBlockIds: string[];
}

/** Current selection state — either inline, multi-block, or null */
export type SelectionState = InlineSelection | MultiBlockSelection | null;

/** Type guard for MultiBlockSelection */
export function isMultiBlockSelection(
  sel: SelectionState,
): sel is MultiBlockSelection {
  return sel !== null && "selectedBlockIds" in sel;
}

/** Type guard for InlineSelection */
export function isInlineSelection(
  sel: SelectionState,
): sel is InlineSelection {
  return sel !== null && !("selectedBlockIds" in sel);
}
