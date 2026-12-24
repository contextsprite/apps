import type { Editor } from "../editor";
import type { EventBus } from "../event-bus";
import type { EditorEventMap } from "../event-bus";
import type {
  InlineSelection,
  MultiBlockSelection,
  SelectionState,
} from "./types";
import { isMultiBlockSelection, isInlineSelection } from "./types";
import { Transaction } from "../transaction";
import { AttributedString } from "../attributed-string";
import type { Attributes } from "../attributed-string";

/**
 * Tracks the native browser selection and maps it to block-level selection state.
 * Provides cross-block operations: deleteSelection(), formatSelection().
 */
export class SelectionManager {
  private editor: Editor;
  private bus: EventBus<EditorEventMap>;
  private current: SelectionState = null;
  private blockSelectionActive = false;
  private handleSelectionChange: () => void;

  constructor(editor: Editor) {
    this.editor = editor;
    this.bus = editor.bus;

    this.handleSelectionChange = () => {
      this.syncFromDOM();
    };

    document.addEventListener("selectionchange", this.handleSelectionChange);

    this.bus.on("selection:blockSelect", ({ state }) => {
      if (state) {
        this.setBlockSelection(state);
      } else {
        this.clearBlockSelection();
      }
    });
  }

  /** Whether the current selection is a programmatic block selection */
  isBlockSelection(): boolean {
    return this.blockSelectionActive;
  }

  /** Set a programmatic block selection state */
  setBlockSelection(state: MultiBlockSelection): void {
    this.current = state;
    this.blockSelectionActive = true;
    this.bus.emit("selection:changed", {
      blockId: state.anchorBlockId,
      start: state.anchorOffset,
      end: state.focusOffset,
      endBlockId: state.focusBlockId,
    });
  }

  /** Clear the programmatic block selection */
  clearBlockSelection(): void {
    this.blockSelectionActive = false;
    this.current = null;
  }

  /** Get the current selection state */
  getSelection(): SelectionState {
    return this.current;
  }

  /**
   * Delete the current selection.
   * For multi-block: trim first block, remove middle blocks, trim last block,
   * then merge first and last.
   */
  deleteSelection(): void {
    if (!this.current) return;

    if (isInlineSelection(this.current)) {
      const { blockId, start, end } = this.current;
      if (start === end) return;

      const tx = new Transaction(blockId).deleteRange(start, end);
      this.applyToBlock(blockId, tx);
      this.current = { blockId, start, end: start };
    } else if (isMultiBlockSelection(this.current)) {
      const { selectedBlockIds, anchorBlockId, anchorOffset, focusBlockId, focusOffset } =
        this.current;

      if (selectedBlockIds.length === 0) return;

      const blocks = this.editor.getBlocks();
      const blockIds = blocks.map((b) => b.id);

      // Determine which is first and which is last
      const anchorIndex = blockIds.indexOf(anchorBlockId);
      const focusIndex = blockIds.indexOf(focusBlockId);
      const firstId = anchorIndex <= focusIndex ? anchorBlockId : focusBlockId;
      const lastId = anchorIndex <= focusIndex ? focusBlockId : anchorBlockId;
      const firstOffset = anchorIndex <= focusIndex ? anchorOffset : focusOffset;
      const lastOffset = anchorIndex <= focusIndex ? focusOffset : anchorOffset;
      const firstIndex = Math.min(anchorIndex, focusIndex);
      const lastIndex = Math.max(anchorIndex, focusIndex);

      // Trim first block: delete from firstOffset to end
      const firstBlock = this.editor.getBlock(firstId);
      if (firstBlock) {
        const tx = new Transaction(firstId).deleteRange(
          firstOffset,
          firstBlock.content.length,
        );
        this.applyToBlock(firstId, tx);
      }

      // Remove middle blocks
      for (let i = lastIndex - 1; i > firstIndex; i--) {
        this.editor.removeBlock(blockIds[i]);
      }

      // Trim last block: delete from 0 to lastOffset, then merge into first
      if (firstId !== lastId) {
        const lastBlock = this.editor.getBlock(lastId);
        if (lastBlock) {
          const remaining = lastBlock.content.slice(
            lastOffset,
            lastBlock.content.length,
          );

          // Get current first block content and concat
          const updatedFirst = this.editor.getBlock(firstId);
          if (updatedFirst) {
            const merged = updatedFirst.content.concat(remaining);
            const tx = new Transaction(firstId).replaceContent(merged);
            this.applyToBlock(firstId, tx);
          }

          this.editor.removeBlock(lastId);
        }
      }

      this.current = { blockId: firstId, start: firstOffset, end: firstOffset };
      this.editor.focusBlock(firstId, firstOffset);
    }
  }

  /**
   * Apply formatting attributes to the current selection.
   */
  formatSelection(attrs: Attributes): void {
    if (!this.current) return;

    if (isInlineSelection(this.current)) {
      const { blockId, start, end } = this.current;
      if (start === end) return;

      const tx = new Transaction(blockId).applyAttributes(start, end, attrs);
      this.applyToBlock(blockId, tx);
    } else if (isMultiBlockSelection(this.current)) {
      const { selectedBlockIds, anchorBlockId, anchorOffset, focusBlockId, focusOffset } =
        this.current;

      const blocks = this.editor.getBlocks();
      const blockIds = blocks.map((b) => b.id);
      const anchorIndex = blockIds.indexOf(anchorBlockId);
      const focusIndex = blockIds.indexOf(focusBlockId);
      const firstOffset = anchorIndex <= focusIndex ? anchorOffset : focusOffset;
      const lastOffset = anchorIndex <= focusIndex ? focusOffset : anchorOffset;

      for (let i = 0; i < selectedBlockIds.length; i++) {
        const id = selectedBlockIds[i];
        const block = this.editor.getBlock(id);
        if (!block) continue;

        let start = 0;
        let end = block.content.length;

        if (i === 0) start = firstOffset;
        if (i === selectedBlockIds.length - 1) end = lastOffset;

        if (start < end) {
          const tx = new Transaction(id).applyAttributes(start, end, attrs);
          this.applyToBlock(id, tx);
        }
      }
    }
  }

  /** Manually set selection (used by tests or programmatic control) */
  setSelection(sel: SelectionState): void {
    this.current = sel;
    if (sel) {
      const blockId = isMultiBlockSelection(sel) ? sel.anchorBlockId : sel.blockId;
      const start = isMultiBlockSelection(sel) ? sel.anchorOffset : sel.start;
      const end = isMultiBlockSelection(sel) ? sel.focusOffset : sel.end;
      const endBlockId = isMultiBlockSelection(sel) ? sel.focusBlockId : undefined;
      this.bus.emit("selection:changed", { blockId, start, end, endBlockId });
    } else {
      this.bus.emit("selection:changed", { blockId: null, start: 0, end: 0 });
    }
  }

  /** Clean up event listeners */
  destroy(): void {
    document.removeEventListener("selectionchange", this.handleSelectionChange);
    this.current = null;
    this.blockSelectionActive = false;
  }

  // ── Private ─────────────────────────────────────────────────────

  private syncFromDOM(): void {
    if (this.blockSelectionActive) return;

    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0) {
      this.current = null;
      return;
    }

    const range = sel.getRangeAt(0);

    // Find which block(s) the selection belongs to
    const startBlock = this.findBlockFromNode(range.startContainer);
    const endBlock = this.findBlockFromNode(range.endContainer);

    if (!startBlock) {
      this.current = null;
      return;
    }

    if (!endBlock || startBlock === endBlock) {
      // Inline selection — use range (document-ordered) for internal state,
      // but anchor/focus from the Selection for the event (preserves direction).
      const startOffset = this.getOffsetInBlock(startBlock, range.startContainer, range.startOffset);
      const endOffset = this.getOffsetInBlock(startBlock, range.endContainer, range.endOffset);
      this.current = {
        blockId: startBlock,
        start: Math.min(startOffset, endOffset),
        end: Math.max(startOffset, endOffset),
      };
    } else {
      // Multi-block selection
      const blocks = this.editor.getBlocks();
      const blockIds = blocks.map((b) => b.id);
      const startIndex = blockIds.indexOf(startBlock);
      const endIndex = blockIds.indexOf(endBlock);
      const first = Math.min(startIndex, endIndex);
      const last = Math.max(startIndex, endIndex);
      const selectedBlockIds = blockIds.slice(first, last + 1);

      const anchorOffset = this.getOffsetInBlock(startBlock, range.startContainer, range.startOffset);
      const focusOffset = this.getOffsetInBlock(endBlock, range.endContainer, range.endOffset);

      this.current = {
        anchorBlockId: startBlock,
        anchorOffset,
        focusBlockId: endBlock,
        focusOffset,
        selectedBlockIds,
      };
    }

    if (isMultiBlockSelection(this.current)) {
      this.bus.emit("selection:changed", {
        blockId: this.current.anchorBlockId,
        start: this.current.anchorOffset,
        end: this.current.focusOffset,
        endBlockId: this.current.focusBlockId,
      });
    } else {
      // Use anchor/focus from the DOM Selection to preserve direction
      // (start/end in InlineSelection are always ordered for internal use)
      const anchorOff = sel.anchorNode
        ? this.getOffsetInBlock(this.current.blockId, sel.anchorNode, sel.anchorOffset)
        : this.current.start;
      const focusOff = sel.focusNode
        ? this.getOffsetInBlock(this.current.blockId, sel.focusNode, sel.focusOffset)
        : this.current.end;
      this.bus.emit("selection:changed", {
        blockId: this.current.blockId,
        start: anchorOff,
        end: focusOff,
      });
    }
  }

  private findBlockFromNode(node: Node): string | null {
    let el: Node | null = node;
    while (el && el !== this.editor.root) {
      if (el instanceof HTMLElement && el.dataset.blockId) {
        return el.dataset.blockId;
      }
      el = el.parentNode;
    }
    return null;
  }

  private getOffsetInBlock(
    _blockId: string,
    container: Node,
    offset: number,
  ): number {
    // Find the contenteditable ancestor
    let ce: HTMLElement | null = null;
    let el: Node | null = container;
    while (el) {
      if (el instanceof HTMLElement && el.getAttribute("contenteditable") === "true") {
        ce = el;
        break;
      }
      el = el.parentNode;
    }

    if (!ce) return 0;

    const range = document.createRange();
    range.selectNodeContents(ce);
    range.setEnd(container, offset);
    return range.toString().length;
  }

  private applyToBlock(blockId: string, tx: Transaction): void {
    const block = this.editor.getBlock(blockId);
    if (!block) return;

    const result = tx.apply(block.content, block.metadata);
    this.editor.applyTransactionToBlock(blockId, result);
  }
}
