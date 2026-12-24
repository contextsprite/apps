import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { Editor } from "@/editor";
import { SelectionManager, isInlineSelection } from "@/selection";
import { AttributedString } from "@/attributed-string";
import type { Block } from "@/types";

describe("Integration: Multi-Block Operations", () => {
  let root: HTMLElement;
  let editor: Editor;
  let selMgr: SelectionManager;

  function makeDoc(): Block[] {
    return [
      {
        id: "b1",
        type: "paragraph",
        content: AttributedString.fromPlain("First paragraph"),
        metadata: {},
      },
      {
        id: "b2",
        type: "heading",
        content: AttributedString.fromPlain("Section Title"),
        metadata: { level: 2 },
      },
      {
        id: "b3",
        type: "paragraph",
        content: AttributedString.fromPlain("Second paragraph"),
        metadata: {},
      },
      {
        id: "b4",
        type: "list",
        content: AttributedString.fromPlain("List item"),
        metadata: { ordered: false },
      },
    ];
  }

  beforeEach(() => {
    root = document.createElement("div");
    document.body.appendChild(root);
    editor = new Editor(root, { initialBlocks: makeDoc() });
    selMgr = new SelectionManager(editor);
  });

  afterEach(() => {
    selMgr.destroy();
    editor.destroy();
    root.remove();
  });

  // ── Multi-block delete ──────────────────────────────────────────

  it("deletes across two blocks, merging them", () => {
    selMgr.setSelection({
      anchorBlockId: "b1",
      anchorOffset: 5,
      focusBlockId: "b2",
      focusOffset: 8,
      selectedBlockIds: ["b1", "b2"],
    });

    selMgr.deleteSelection();

    expect(editor.getBlockCount()).toBe(3);
    // b1 should now have "First" + "Title" = "FirstTitle"
    expect(editor.getBlock("b1")!.content.text).toBe("FirstTitle");
    // b2 removed, b3 and b4 still exist
    expect(editor.getBlock("b2")).toBeUndefined();
    expect(editor.getBlock("b3")).toBeDefined();
    expect(editor.getBlock("b4")).toBeDefined();
  });

  it("deletes across three blocks, removing middle entirely", () => {
    selMgr.setSelection({
      anchorBlockId: "b1",
      anchorOffset: 5,
      focusBlockId: "b3",
      focusOffset: 7,
      selectedBlockIds: ["b1", "b2", "b3"],
    });

    selMgr.deleteSelection();

    expect(editor.getBlockCount()).toBe(2);
    expect(editor.getBlock("b1")!.content.text).toBe("Firstparagraph");
    expect(editor.getBlock("b2")).toBeUndefined();
    expect(editor.getBlock("b3")).toBeUndefined();
    expect(editor.getBlock("b4")).toBeDefined();
  });

  it("deletes all content across all blocks", () => {
    selMgr.setSelection({
      anchorBlockId: "b1",
      anchorOffset: 0,
      focusBlockId: "b4",
      focusOffset: 9,
      selectedBlockIds: ["b1", "b2", "b3", "b4"],
    });

    selMgr.deleteSelection();

    // Only b1 remains with empty content
    expect(editor.getBlockCount()).toBe(1);
    expect(editor.getBlock("b1")!.content.text).toBe("");
  });

  // ── Multi-block format ──────────────────────────────────────────

  it("formats across multiple blocks", () => {
    selMgr.setSelection({
      anchorBlockId: "b1",
      anchorOffset: 6,
      focusBlockId: "b2",
      focusOffset: 7,
      selectedBlockIds: ["b1", "b2"],
    });

    selMgr.formatSelection({ bold: true });

    // b1: "First " (plain) + "paragraph" (bold)
    const b1 = editor.getBlock("b1")!;
    expect(b1.content.attributesAt(5)).toEqual({});
    expect(b1.content.attributesAt(6)).toEqual({ bold: true });

    // b2: "Section" (bold) + " Title" (plain)
    const b2 = editor.getBlock("b2")!;
    expect(b2.content.attributesAt(0)).toEqual({ bold: true });
    expect(b2.content.attributesAt(7)).toEqual({});
  });

  // ── Selection state after operations ────────────────────────────

  it("selection collapses after multi-block delete", () => {
    selMgr.setSelection({
      anchorBlockId: "b1",
      anchorOffset: 3,
      focusBlockId: "b2",
      focusOffset: 5,
      selectedBlockIds: ["b1", "b2"],
    });

    selMgr.deleteSelection();

    const sel = selMgr.getSelection();
    expect(sel).not.toBeNull();
    expect(isInlineSelection(sel)).toBe(true);
    if (isInlineSelection(sel)) {
      expect(sel.blockId).toBe("b1");
      expect(sel.start).toBe(3);
      expect(sel.end).toBe(3);
    }
  });

  // ── Block type change with content ──────────────────────────────

  it("changing block type preserves content", () => {
    editor.changeBlockType("b1", "heading");

    const block = editor.getBlock("b1")!;
    expect(block.type).toBe("heading");
    expect(block.content.text).toBe("First paragraph");
  });

  it("changing multiple block types", () => {
    editor.changeBlockType("b1", "heading");
    editor.changeBlockType("b3", "list");

    expect(editor.getBlock("b1")!.type).toBe("heading");
    expect(editor.getBlock("b3")!.type).toBe("list");
  });

  // ── Block reorder + merge ───────────────────────────────────────

  it("move blocks and merge", () => {
    editor.moveBlock("b4", 0);
    // Order now: b4, b1, b2, b3

    expect(editor.getBlockAt(0)!.id).toBe("b4");
    expect(editor.getBlockAt(1)!.id).toBe("b1");

    editor.bus.emit("block:merge", {
      blockId: editor.getBlockAt(1)!.id,
      direction: "backward",
    });

    // b4 content + b1 content merged
    expect(editor.getBlockAt(0)!.content.text).toBe(
      "List itemFirst paragraph",
    );
    expect(editor.getBlockCount()).toBe(3);
  });

  // ── DOM structure ───────────────────────────────────────────────

  it("DOM has correct number of block containers", () => {
    const blocks = root.querySelectorAll(".blx-block");
    expect(blocks).toHaveLength(4);
  });

  it("DOM order matches model order", () => {
    const blocks = root.querySelectorAll(".blx-block");
    expect(blocks[0].getAttribute("data-block-id")).toBe("b1");
    expect(blocks[1].getAttribute("data-block-id")).toBe("b2");
    expect(blocks[2].getAttribute("data-block-id")).toBe("b3");
    expect(blocks[3].getAttribute("data-block-id")).toBe("b4");
  });

  it("DOM updates after add/remove", () => {
    editor.addBlock("paragraph", 1);
    expect(root.querySelectorAll(".blx-block")).toHaveLength(5);

    const newId = editor.getBlockAt(1)!.id;
    editor.removeBlock(newId);
    expect(root.querySelectorAll(".blx-block")).toHaveLength(4);
  });

  it("DOM updates after move", () => {
    editor.moveBlock("b4", 0);
    const blocks = root.querySelectorAll(".blx-block");
    expect(blocks[0].getAttribute("data-block-id")).toBe("b4");
    expect(blocks[1].getAttribute("data-block-id")).toBe("b1");
  });
});
