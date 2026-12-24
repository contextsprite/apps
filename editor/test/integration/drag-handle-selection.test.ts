import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { Editor } from "@/editor";
import { AttributedString } from "@/attributed-string";
import type { Block } from "@/types";

describe("Drag handle respects block selection (B5)", () => {
  let root: HTMLElement;
  let editor: Editor;

  function makeParagraphBlock(id: string, text: string): Block {
    return {
      id,
      type: "paragraph",
      content: AttributedString.fromPlain(text),
      metadata: {},
    };
  }

  beforeEach(() => {
    root = document.createElement("div");
    document.body.appendChild(root);
    editor = new Editor(root, {
      initialBlocks: [
        makeParagraphBlock("b1", "Block 1"),
        makeParagraphBlock("b2", "Block 2"),
        makeParagraphBlock("b3", "Block 3"),
        makeParagraphBlock("b4", "Block 4"),
        makeParagraphBlock("b5", "Block 5"),
      ],
    });
  });

  afterEach(() => {
    editor.destroy();
    root.remove();
  });

  it("moveBlocks moves a group of blocks to a new position", () => {
    // Move blocks b2, b3 to after b4
    // After removing b2,b3: [b1(0), b4(1), b5(2)]. Insert at index 2.
    editor.moveBlocks(["b2", "b3"], 2);

    const blocks = editor.getBlocks();
    expect(blocks.map((b) => b.id)).toEqual(["b1", "b4", "b2", "b3", "b5"]);
  });

  it("moveBlocks moves group to the beginning", () => {
    editor.moveBlocks(["b3", "b4"], 0);

    const blocks = editor.getBlocks();
    expect(blocks.map((b) => b.id)).toEqual(["b3", "b4", "b1", "b2", "b5"]);
  });

  it("moveBlocks moves group to the end", () => {
    editor.moveBlocks(["b1", "b2"], 3);

    const blocks = editor.getBlocks();
    expect(blocks.map((b) => b.id)).toEqual(["b3", "b4", "b5", "b1", "b2"]);
  });

  it("moveBlocks preserves internal order of the group", () => {
    // Even if we pass them in reverse, they should end up in document order
    editor.moveBlocks(["b3", "b2"], 0);

    const blocks = editor.getBlocks();
    // b2 was before b3 in the document, so they keep that order
    expect(blocks[0].id).toBe("b2");
    expect(blocks[1].id).toBe("b3");
  });

  it("moveBlocks emits block:moved events", () => {
    const events: string[] = [];
    editor.bus.on("block:moved", ({ blockId }) => {
      events.push(blockId);
    });

    editor.moveBlocks(["b2", "b3"], 0);

    expect(events).toContain("b2");
    expect(events).toContain("b3");
  });

  it("moveBlocks re-orders DOM elements correctly", () => {
    editor.moveBlocks(["b4", "b5"], 0);

    const domBlockIds = Array.from(root.querySelectorAll(".blx-block"))
      .map((el) => (el as HTMLElement).dataset.blockId);

    expect(domBlockIds).toEqual(["b4", "b5", "b1", "b2", "b3"]);
  });

  it("moveBlocks returns false for empty array", () => {
    expect(editor.moveBlocks([], 0)).toBe(false);
  });

  it("moveBlocks returns false for unknown ids", () => {
    expect(editor.moveBlocks(["nonexistent"], 0)).toBe(false);
  });

  it("moveBlocks triggers list index recomputation", () => {
    // Create an editor with ordered list blocks
    editor.destroy();
    root.remove();
    root = document.createElement("div");
    document.body.appendChild(root);
    editor = new Editor(root, {
      initialBlocks: [
        { id: "l1", type: "list", content: AttributedString.fromPlain("One"), metadata: { ordered: true } },
        { id: "l2", type: "list", content: AttributedString.fromPlain("Two"), metadata: { ordered: true } },
        { id: "l3", type: "list", content: AttributedString.fromPlain("Three"), metadata: { ordered: true } },
        { id: "p1", type: "paragraph", content: AttributedString.fromPlain("Break"), metadata: {} },
        { id: "l4", type: "list", content: AttributedString.fromPlain("Four"), metadata: { ordered: true } },
      ],
    });

    // Move l4 into the first group
    editor.moveBlocks(["l4"], 3);

    // Check all ol elements have correct start attributes
    const ols = root.querySelectorAll("ol");
    const starts = Array.from(ols).map((ol) => Number(ol.getAttribute("start")));
    expect(starts).toEqual([1, 2, 3, 4]);
  });
});
