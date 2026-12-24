import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { Editor } from "@/editor";
import { SelectionManager, isInlineSelection, isMultiBlockSelection } from "@/selection";
import { AttributedString } from "@/attributed-string";
import type { Block } from "@/types";

describe("SelectionManager", () => {
  let root: HTMLElement;
  let editor: Editor;
  let selMgr: SelectionManager;

  function makeBlocks(): Block[] {
    return [
      {
        id: "b1",
        type: "paragraph",
        content: AttributedString.fromPlain("Hello"),
        metadata: {},
      },
      {
        id: "b2",
        type: "paragraph",
        content: AttributedString.fromPlain("World"),
        metadata: {},
      },
      {
        id: "b3",
        type: "paragraph",
        content: AttributedString.fromPlain("Foo"),
        metadata: {},
      },
    ];
  }

  beforeEach(() => {
    root = document.createElement("div");
    document.body.appendChild(root);
    editor = new Editor(root, { initialBlocks: makeBlocks() });
    selMgr = new SelectionManager(editor);
  });

  afterEach(() => {
    selMgr.destroy();
    editor.destroy();
    root.remove();
  });

  it("starts with null selection", () => {
    expect(selMgr.getSelection()).toBeNull();
  });

  it("setSelection sets inline selection", () => {
    selMgr.setSelection({ blockId: "b1", start: 0, end: 3 });
    const sel = selMgr.getSelection();
    expect(isInlineSelection(sel)).toBe(true);
    if (isInlineSelection(sel)) {
      expect(sel.blockId).toBe("b1");
      expect(sel.start).toBe(0);
      expect(sel.end).toBe(3);
    }
  });

  it("setSelection sets multi-block selection", () => {
    selMgr.setSelection({
      anchorBlockId: "b1",
      anchorOffset: 2,
      focusBlockId: "b3",
      focusOffset: 1,
      selectedBlockIds: ["b1", "b2", "b3"],
    });
    const sel = selMgr.getSelection();
    expect(isMultiBlockSelection(sel)).toBe(true);
  });

  it("setSelection emits selection:changed", () => {
    const handler = vi.fn();
    editor.bus.on("selection:changed", handler);
    selMgr.setSelection({ blockId: "b1", start: 1, end: 4 });
    expect(handler).toHaveBeenCalledWith({ blockId: "b1", start: 1, end: 4 });
  });

  it("setSelection(null) emits null blockId", () => {
    const handler = vi.fn();
    editor.bus.on("selection:changed", handler);
    selMgr.setSelection(null);
    expect(handler).toHaveBeenCalledWith({ blockId: null, start: 0, end: 0 });
  });

  // ── deleteSelection: inline ─────────────────────────────────────

  it("deleteSelection removes selected text in a single block", () => {
    selMgr.setSelection({ blockId: "b1", start: 1, end: 4 });
    selMgr.deleteSelection();
    expect(editor.getBlock("b1")!.content.text).toBe("Ho");
  });

  it("deleteSelection is no-op for collapsed selection", () => {
    selMgr.setSelection({ blockId: "b1", start: 2, end: 2 });
    selMgr.deleteSelection();
    expect(editor.getBlock("b1")!.content.text).toBe("Hello");
  });

  it("deleteSelection is no-op for null selection", () => {
    selMgr.deleteSelection(); // should not throw
    expect(editor.getBlockCount()).toBe(3);
  });

  // ── deleteSelection: multi-block ────────────────────────────────

  it("deleteSelection handles multi-block", () => {
    selMgr.setSelection({
      anchorBlockId: "b1",
      anchorOffset: 3,
      focusBlockId: "b3",
      focusOffset: 2,
      selectedBlockIds: ["b1", "b2", "b3"],
    });
    selMgr.deleteSelection();

    // b1 should have "Helo" — "Hel" (before anchor) + "o" (after focus in b3)
    expect(editor.getBlockCount()).toBe(1);
    expect(editor.getBlock("b1")!.content.text).toBe("Helo");
  });

  it("deleteSelection with two adjacent blocks", () => {
    selMgr.setSelection({
      anchorBlockId: "b1",
      anchorOffset: 2,
      focusBlockId: "b2",
      focusOffset: 3,
      selectedBlockIds: ["b1", "b2"],
    });
    selMgr.deleteSelection();

    expect(editor.getBlockCount()).toBe(2); // b1 merged, b3 remains
    expect(editor.getBlock("b1")!.content.text).toBe("Held");
  });

  // ── formatSelection: inline ─────────────────────────────────────

  it("formatSelection applies attributes to inline selection", () => {
    selMgr.setSelection({ blockId: "b1", start: 0, end: 5 });
    selMgr.formatSelection({ bold: true });

    const block = editor.getBlock("b1")!;
    expect(block.content.attributesAt(0)).toEqual({ bold: true });
  });

  it("formatSelection is no-op for collapsed selection", () => {
    selMgr.setSelection({ blockId: "b1", start: 2, end: 2 });
    selMgr.formatSelection({ bold: true });
    expect(editor.getBlock("b1")!.content.attributesAt(0)).toEqual({});
  });

  // ── formatSelection: multi-block ────────────────────────────────

  it("formatSelection applies across multiple blocks", () => {
    selMgr.setSelection({
      anchorBlockId: "b1",
      anchorOffset: 2,
      focusBlockId: "b2",
      focusOffset: 3,
      selectedBlockIds: ["b1", "b2"],
    });
    selMgr.formatSelection({ italic: true });

    const b1 = editor.getBlock("b1")!;
    const b2 = editor.getBlock("b2")!;

    // b1: chars 2-5 should be italic
    expect(b1.content.attributesAt(0)).toEqual({});
    expect(b1.content.attributesAt(2)).toEqual({ italic: true });

    // b2: chars 0-3 should be italic
    expect(b2.content.attributesAt(0)).toEqual({ italic: true });
    expect(b2.content.attributesAt(4)).toEqual({});
  });

  // ── destroy ─────────────────────────────────────────────────────

  it("destroy clears selection", () => {
    selMgr.setSelection({ blockId: "b1", start: 0, end: 3 });
    selMgr.destroy();
    expect(selMgr.getSelection()).toBeNull();
  });
});
