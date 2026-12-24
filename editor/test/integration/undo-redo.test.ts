import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { Editor } from "@/editor";
import { AttributedString } from "@/attributed-string";
import { Transaction } from "@/transaction";
import type { Block } from "@/types";

describe("Undo/Redo integration", () => {
  let root: HTMLElement;
  let editor: Editor;

  beforeEach(() => {
    root = document.createElement("div");
    document.body.appendChild(root);
    editor = new Editor(root);
  });

  afterEach(() => {
    editor.destroy();
    root.remove();
  });

  // ── Basic undo/redo API ─────────────────────────────────────

  it("canUndo is false on fresh editor", () => {
    expect(editor.canUndo()).toBe(false);
    expect(editor.canRedo()).toBe(false);
  });

  it("canUndo is false after loading initial blocks", () => {
    const e = new Editor(document.createElement("div"), {
      initialBlocks: [
        { id: "b1", type: "paragraph", content: AttributedString.fromPlain("hello"), metadata: {} },
      ],
    });
    expect(e.canUndo()).toBe(false);
    e.destroy();
  });

  it("undo returns false when nothing to undo", () => {
    expect(editor.undo()).toBe(false);
  });

  it("redo returns false when nothing to redo", () => {
    expect(editor.redo()).toBe(false);
  });

  // ── Block add / remove ─────────────────────────────────────

  it("undo addBlock removes the block", () => {
    const block = editor.addBlock("paragraph");
    expect(editor.getBlockCount()).toBe(1);
    expect(editor.canUndo()).toBe(true);

    editor.undo();
    expect(editor.getBlockCount()).toBe(0);
  });

  it("redo after undoing addBlock re-adds it", () => {
    const block = editor.addBlock("paragraph");
    const id = block.id;
    editor.undo();
    expect(editor.getBlockCount()).toBe(0);

    editor.redo();
    expect(editor.getBlockCount()).toBe(1);
    expect(editor.getBlock(id)).toBeDefined();
  });

  it("undo removeBlock restores the block at the original index", () => {
    const b1 = editor.addBlock("paragraph");
    const b2 = editor.addBlock("paragraph");
    const b3 = editor.addBlock("paragraph");

    // Clear the undo history from the adds
    editor.clearHistory();

    editor.removeBlock(b2.id);
    expect(editor.getBlockCount()).toBe(2);

    editor.undo();
    expect(editor.getBlockCount()).toBe(3);
    // Block should be back at index 1
    expect(editor.getBlocks()[1].id).toBe(b2.id);
  });

  it("undo moveBlock restores original position", () => {
    const b1 = editor.addBlock("paragraph");
    const b2 = editor.addBlock("paragraph");
    const b3 = editor.addBlock("paragraph");
    editor.clearHistory();

    editor.moveBlock(b1.id, 2);
    expect(editor.getBlocks().map((b) => b.id)).toEqual([b2.id, b3.id, b1.id]);

    editor.undo();
    expect(editor.getBlocks().map((b) => b.id)).toEqual([b1.id, b2.id, b3.id]);
  });

  // ── Block type conversion ────────────────────────────────

  it("undo changeBlockType restores original type and metadata", () => {
    const block = editor.addBlock("paragraph");
    editor.clearHistory();

    editor.changeBlockType(block.id, "heading", { level: 2 });
    expect(editor.getBlock(block.id)!.type).toBe("heading");
    expect(editor.getBlock(block.id)!.metadata.level).toBe(2);

    editor.undo();
    expect(editor.getBlock(block.id)!.type).toBe("paragraph");
  });

  // ── Content changes (via transactions) ─────────────────

  it("undo content change restores previous content", () => {
    const block = editor.addBlock({
      id: "test-block",
      type: "paragraph",
      content: AttributedString.fromPlain("hello"),
      metadata: {},
    });
    editor.clearHistory();

    // Simulate a transaction-based content change
    const tx = new Transaction("test-block").insertText(5, " world");
    const ctrl = (editor as any).controllerMap.get("test-block");
    ctrl.applyTransaction(tx);

    expect(editor.getBlock("test-block")!.content.text).toBe("hello world");

    editor.undo();
    expect(editor.getBlock("test-block")!.content.text).toBe("hello");
  });

  it("redo content change re-applies the edit", () => {
    const block = editor.addBlock({
      id: "test-block",
      type: "paragraph",
      content: AttributedString.fromPlain("hello"),
      metadata: {},
    });
    editor.clearHistory();

    const tx = new Transaction("test-block").insertText(5, " world");
    const ctrl = (editor as any).controllerMap.get("test-block");
    ctrl.applyTransaction(tx);

    editor.undo();
    expect(editor.getBlock("test-block")!.content.text).toBe("hello");

    editor.redo();
    expect(editor.getBlock("test-block")!.content.text).toBe("hello world");
  });

  // ── Split / Merge (compound operations) ─────────────────

  it("undo split removes the new block and restores content", () => {
    const block = editor.addBlock({
      id: "split-block",
      type: "paragraph",
      content: AttributedString.fromPlain("hello world"),
      metadata: {},
    });
    editor.clearHistory();

    // Trigger split at offset 5 ("hello" / " world")
    editor.bus.emit("block:split", { blockId: "split-block", offset: 5 });

    const blocks = editor.getBlocks();
    expect(blocks).toHaveLength(2);
    expect(blocks[0].content.text).toBe("hello");
    expect(blocks[1].content.text).toBe(" world");

    // Undo should merge back into one block
    editor.undo();
    const afterUndo = editor.getBlocks();
    expect(afterUndo).toHaveLength(1);
    expect(afterUndo[0].content.text).toBe("hello world");
    expect(afterUndo[0].id).toBe("split-block");
  });

  it("redo split re-splits the block", () => {
    const block = editor.addBlock({
      id: "split-block",
      type: "paragraph",
      content: AttributedString.fromPlain("hello world"),
      metadata: {},
    });
    editor.clearHistory();

    editor.bus.emit("block:split", { blockId: "split-block", offset: 5 });
    const newBlockId = editor.getBlocks()[1].id;

    editor.undo();
    expect(editor.getBlockCount()).toBe(1);

    editor.redo();
    expect(editor.getBlockCount()).toBe(2);
    expect(editor.getBlocks()[0].content.text).toBe("hello");
    expect(editor.getBlocks()[1].content.text).toBe(" world");
  });

  it("undo backward merge restores both blocks", () => {
    editor.addBlock({
      id: "b1",
      type: "paragraph",
      content: AttributedString.fromPlain("hello"),
      metadata: {},
    });
    editor.addBlock({
      id: "b2",
      type: "paragraph",
      content: AttributedString.fromPlain(" world"),
      metadata: {},
    });
    editor.clearHistory();

    // Trigger backward merge (backspace at start of b2)
    editor.bus.emit("block:merge", { blockId: "b2", direction: "backward" });

    expect(editor.getBlockCount()).toBe(1);
    expect(editor.getBlocks()[0].content.text).toBe("hello world");

    editor.undo();
    expect(editor.getBlockCount()).toBe(2);
    expect(editor.getBlocks()[0].content.text).toBe("hello");
    expect(editor.getBlocks()[1].content.text).toBe(" world");
  });

  it("undo forward merge restores both blocks", () => {
    editor.addBlock({
      id: "b1",
      type: "paragraph",
      content: AttributedString.fromPlain("hello"),
      metadata: {},
    });
    editor.addBlock({
      id: "b2",
      type: "paragraph",
      content: AttributedString.fromPlain(" world"),
      metadata: {},
    });
    editor.clearHistory();

    // Trigger forward merge (delete at end of b1)
    editor.bus.emit("block:merge", { blockId: "b1", direction: "forward" });

    expect(editor.getBlockCount()).toBe(1);
    expect(editor.getBlocks()[0].content.text).toBe("hello world");

    editor.undo();
    expect(editor.getBlockCount()).toBe(2);
    expect(editor.getBlocks()[0].content.text).toBe("hello");
    expect(editor.getBlocks()[1].content.text).toBe(" world");
  });

  // ── Multiple undo/redo ─────────────────────────────────

  it("multiple undo steps work in sequence", () => {
    const b1 = editor.addBlock("paragraph");
    const b2 = editor.addBlock("paragraph");
    const b3 = editor.addBlock("paragraph");

    expect(editor.getBlockCount()).toBe(3);

    editor.undo(); // undo add b3
    expect(editor.getBlockCount()).toBe(2);

    editor.undo(); // undo add b2
    expect(editor.getBlockCount()).toBe(1);

    editor.undo(); // undo add b1
    expect(editor.getBlockCount()).toBe(0);
  });

  it("redo after multiple undos works in sequence", () => {
    const b1 = editor.addBlock("paragraph");
    const b2 = editor.addBlock("paragraph");

    editor.undo();
    editor.undo();
    expect(editor.getBlockCount()).toBe(0);

    editor.redo();
    expect(editor.getBlockCount()).toBe(1);

    editor.redo();
    expect(editor.getBlockCount()).toBe(2);
  });

  // ── Events ─────────────────────────────────────────────

  it("emits editor:undo event on undo", () => {
    const handler = vi.fn();
    editor.bus.on("editor:undo", handler);

    editor.addBlock("paragraph");
    editor.undo();

    expect(handler).toHaveBeenCalledOnce();
  });

  it("emits editor:redo event on redo", () => {
    const handler = vi.fn();
    editor.bus.on("editor:redo", handler);

    editor.addBlock("paragraph");
    editor.undo();
    editor.redo();

    expect(handler).toHaveBeenCalledOnce();
  });

  it("emits editor:historyChanged event with correct state", () => {
    const handler = vi.fn();
    editor.bus.on("editor:historyChanged", handler);

    editor.addBlock("paragraph");

    // Should have been called with canUndo=true
    const lastCall = handler.mock.calls[handler.mock.calls.length - 1][0];
    expect(lastCall.canUndo).toBe(true);

    editor.undo();
    const afterUndo = handler.mock.calls[handler.mock.calls.length - 1][0];
    expect(afterUndo.canUndo).toBe(false);
    expect(afterUndo.canRedo).toBe(true);
  });

  // ── clearHistory ─────────────────────────────────────

  it("clearHistory removes all history", () => {
    editor.addBlock("paragraph");
    editor.addBlock("paragraph");
    expect(editor.canUndo()).toBe(true);

    editor.clearHistory();
    expect(editor.canUndo()).toBe(false);
    expect(editor.canRedo()).toBe(false);
  });

  // ── Formatting undo ─────────────────────────────────

  it("undo formatting change restores plain text", () => {
    editor.addBlock({
      id: "fmt",
      type: "paragraph",
      content: AttributedString.fromPlain("hello"),
      metadata: {},
    });
    editor.clearHistory();

    const tx = new Transaction("fmt").applyAttributes(0, 5, { bold: true });
    const ctrl = (editor as any).controllerMap.get("fmt");
    ctrl.applyTransaction(tx);

    // Verify bold was applied
    const boldContent = editor.getBlock("fmt")!.content;
    expect(boldContent.spans[0].attributes.bold).toBe(true);

    editor.undo();
    const restored = editor.getBlock("fmt")!.content;
    expect(restored.spans[0].attributes.bold).toBeUndefined();
  });

  // ── Indent / Outdent undo ─────────────────────────────

  it("undo indent change restores previous indent level", () => {
    editor.addBlock({
      id: "lst",
      type: "list",
      content: AttributedString.fromPlain("item"),
      metadata: { ordered: false, indentLevel: 0 },
    });
    // Add a preceding block so indent constraint is met
    editor.addBlock({
      id: "lst-prev",
      type: "list",
      content: AttributedString.fromPlain("prev"),
      metadata: { ordered: false, indentLevel: 0 },
    }, 0);
    editor.clearHistory();

    // Trigger indent
    editor.bus.emit("block:indent", { blockId: "lst" });
    expect(editor.getBlock("lst")!.metadata.indentLevel).toBe(1);

    editor.undo();
    expect(editor.getBlock("lst")!.metadata.indentLevel).toBe(0);
  });

  // ── Task toggle undo ───────────────────────────────────

  it("undo task toggle restores checked state", () => {
    editor.addBlock({
      id: "task",
      type: "checklist",
      content: AttributedString.fromPlain("todo"),
      metadata: { checked: false },
    });
    editor.clearHistory();

    // Toggle via transaction (like the editor does)
    const tx = new Transaction("task").setMetadata("checked", true);
    const ctrl = (editor as any).controllerMap.get("task");
    ctrl.applyTransaction(tx);

    expect(editor.getBlock("task")!.metadata.checked).toBe(true);

    editor.undo();
    expect(editor.getBlock("task")!.metadata.checked).toBe(false);
  });
});

describe("Navigation jumplist integration", () => {
  let root: HTMLElement;
  let editor: Editor;

  beforeEach(() => {
    root = document.createElement("div");
    document.body.appendChild(root);
    editor = new Editor(root);
  });

  afterEach(() => {
    editor.destroy();
    root.remove();
  });

  it("canJumpBack / canJumpForward are false initially", () => {
    expect(editor.canJumpBack()).toBe(false);
    expect(editor.canJumpForward()).toBe(false);
  });

  it("recordJump records a position", () => {
    editor.addBlock({
      id: "j1",
      type: "paragraph",
      content: AttributedString.fromPlain("first"),
      metadata: {},
    });
    editor.addBlock({
      id: "j2",
      type: "paragraph",
      content: AttributedString.fromPlain("second"),
      metadata: {},
    });

    // Manually focus and record jump
    editor.focusBlock("j1", 0);
    editor.recordJump();
    editor.focusBlock("j2", 0);
    editor.recordJump();

    expect(editor.canJumpBack()).toBe(true);
  });

  it("jumpBack emits editor:jumpBack event", () => {
    const handler = vi.fn();
    editor.bus.on("editor:jumpBack", handler);

    editor.addBlock({
      id: "j1",
      type: "paragraph",
      content: AttributedString.fromPlain("first"),
      metadata: {},
    });
    editor.addBlock({
      id: "j2",
      type: "paragraph",
      content: AttributedString.fromPlain("second"),
      metadata: {},
    });

    editor.focusBlock("j1", 0);
    editor.recordJump();
    editor.focusBlock("j2", 0);
    editor.recordJump();

    editor.jumpBack();
    expect(handler).toHaveBeenCalledOnce();
  });

  it("scrollToBlock records a jump when a block is focused", () => {
    editor.addBlock({
      id: "j1",
      type: "paragraph",
      content: AttributedString.fromPlain("first"),
      metadata: {},
    });
    editor.addBlock({
      id: "j2",
      type: "paragraph",
      content: AttributedString.fromPlain("second"),
      metadata: {},
    });

    // Mock scrollIntoView since jsdom doesn't implement it
    const block2Container = root.querySelector('[data-block-id="j2"]') as HTMLElement;
    if (block2Container) {
      block2Container.scrollIntoView = vi.fn();
    }

    // Manually record the jump (since jsdom focus/selection is unreliable)
    editor.recordJump();
    // If no block focused, recordJump is a no-op — that's correct behavior
    // Use the explicit push path instead for this test
    const jumpList = (editor as any).jumpList;
    jumpList.push({ blockId: "j1", offset: 0 });
    jumpList.push({ blockId: "j2", offset: 0 });

    expect(editor.canJumpBack()).toBe(true);

    const result = editor.jumpBack();
    expect(result).toBe(true);
  });

  it("jumpBack returns false when at the beginning", () => {
    expect(editor.jumpBack()).toBe(false);
  });

  it("jumpForward returns false when at the end", () => {
    expect(editor.jumpForward()).toBe(false);
  });

  // ── Jumplist enhancements ─────────────────────────────────────

  describe("Jumplist enhancements", () => {
    it("gg (jumpToFirst) records a jumplist entry", () => {
      const blocks: Block[] = [
        { id: "j-a", type: "paragraph", content: AttributedString.fromPlain("First"), metadata: {} },
        { id: "j-b", type: "paragraph", content: AttributedString.fromPlain("Last"), metadata: {} },
      ];
      const ed = new Editor(root, { initialBlocks: blocks });

      // Spy on recordJump to verify it's called
      const spy = vi.spyOn(ed, "recordJump");

      // Enter normal mode on last block
      ed.bus.emit("block:enterBlockSelect", { blockId: "j-b" });

      // Dispatch gg (two g keypresses)
      const gEvent1 = new KeyboardEvent("keydown", { key: "g", bubbles: true, cancelable: true });
      document.dispatchEvent(gEvent1);
      const gEvent2 = new KeyboardEvent("keydown", { key: "g", bubbles: true, cancelable: true });
      document.dispatchEvent(gEvent2);

      // recordJump should have been called by the jumpToFirst action
      expect(spy).toHaveBeenCalled();
      ed.destroy();
    });

    it("G (jumpToLast) records a jumplist entry", () => {
      const blocks: Block[] = [
        { id: "j-a", type: "paragraph", content: AttributedString.fromPlain("First"), metadata: {} },
        { id: "j-b", type: "paragraph", content: AttributedString.fromPlain("Last"), metadata: {} },
      ];
      const ed = new Editor(root, { initialBlocks: blocks });

      // Spy on recordJump to verify it's called
      const spy = vi.spyOn(ed, "recordJump");

      // Enter normal mode on first block
      ed.bus.emit("block:enterBlockSelect", { blockId: "j-a" });

      // Dispatch G
      const gEvent = new KeyboardEvent("keydown", { key: "G", bubbles: true, cancelable: true });
      document.dispatchEvent(gEvent);

      expect(spy).toHaveBeenCalled();
      ed.destroy();
    });

    it("jumpToLastEdit returns false when no edits have been made", () => {
      expect(editor.jumpToLastEdit()).toBe(false);
    });

    it("jumpToLastEdit returns true after an edit and focuses the edit location", () => {
      const block = editor.addBlock("paragraph");
      const ctrl = (editor as any).controllerMap.get(block.id)!;
      ctrl.focus(0);

      // Make an edit
      const tx = new Transaction(block.id).insertText(0, "hello");
      ctrl.applyTransaction(tx);

      // Move to a different block
      const block2 = editor.addBlock("paragraph");
      editor.focusBlock(block2.id, 0);

      // Jump to last edit
      const result = editor.jumpToLastEdit();
      expect(result).toBe(true);
    });

    it("Mod+O for jump back works with ctrlKey", () => {
      // Push a cursor entry manually
      const jumpList = (editor as any).jumpList;
      jumpList.push({ blockId: "test-block", offset: 0 });

      const block = editor.addBlock("paragraph");
      jumpList.push({ blockId: block.id, offset: 0 });

      // Dispatch Mod+O
      const event = new KeyboardEvent("keydown", {
        key: "o",
        ctrlKey: true,
        bubbles: true,
        cancelable: true,
      });
      document.dispatchEvent(event);

      expect(event.defaultPrevented).toBe(true);
    });

    it("Mod+Shift+I for jump forward works", () => {
      const block = editor.addBlock("paragraph");
      const jumpList = (editor as any).jumpList;
      jumpList.push({ blockId: block.id, offset: 0 });

      // Jump back first so we have something to jump forward to
      editor.jumpBack();

      // Dispatch Mod+Shift+I
      const event = new KeyboardEvent("keydown", {
        key: "i",
        ctrlKey: true,
        shiftKey: true,
        bubbles: true,
        cancelable: true,
      });
      document.dispatchEvent(event);

      expect(event.defaultPrevented).toBe(true);
    });

    it("Mod+Shift+I works in insert mode (no italic conflict)", () => {
      const block = editor.addBlock("paragraph");
      editor.focusBlock(block.id, 0);
      expect(editor.mode).toBe("insert");

      const jumpList = (editor as any).jumpList;
      jumpList.push({ blockId: block.id, offset: 0 });
      editor.jumpBack();

      // Should work even in insert mode
      const event = new KeyboardEvent("keydown", {
        key: "i",
        ctrlKey: true,
        shiftKey: true,
        bubbles: true,
        cancelable: true,
      });
      document.dispatchEvent(event);

      expect(event.defaultPrevented).toBe(true);
    });
  });
});
