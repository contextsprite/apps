import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { Editor } from "@/editor";
import { AttributedString } from "@/attributed-string";
import type { Block } from "@/types";
import { generateId } from "@/util/id";

describe("Ordered list indices (B4)", () => {
  let root: HTMLElement;
  let editor: Editor;

  function makeListBlock(ordered: boolean, text: string, indentLevel = 0): Block {
    return {
      id: generateId(),
      type: "list",
      content: AttributedString.fromPlain(text),
      metadata: { ordered, ...(indentLevel > 0 ? { indentLevel } : {}) },
    };
  }

  function makeParagraphBlock(text: string): Block {
    return {
      id: generateId(),
      type: "paragraph",
      content: AttributedString.fromPlain(text),
      metadata: {},
    };
  }

  function getOlStart(blockIndex: number): number | null {
    const blocks = root.querySelectorAll(".blx-block");
    const block = blocks[blockIndex];
    if (!block) return null;
    const ol = block.querySelector("ol");
    return ol ? Number(ol.getAttribute("start")) : null;
  }

  beforeEach(() => {
    root = document.createElement("div");
    document.body.appendChild(root);
  });

  afterEach(() => {
    editor.destroy();
    root.remove();
  });

  it("consecutive ordered lists show sequential numbers", () => {
    editor = new Editor(root, {
      initialBlocks: [
        makeListBlock(true, "First"),
        makeListBlock(true, "Second"),
        makeListBlock(true, "Third"),
      ],
    });

    expect(getOlStart(0)).toBe(1);
    expect(getOlStart(1)).toBe(2);
    expect(getOlStart(2)).toBe(3);
  });

  it("non-list block breaks the sequence", () => {
    editor = new Editor(root, {
      initialBlocks: [
        makeListBlock(true, "First"),
        makeListBlock(true, "Second"),
        makeParagraphBlock("Break"),
        makeListBlock(true, "New first"),
        makeListBlock(true, "New second"),
      ],
    });

    expect(getOlStart(0)).toBe(1);
    expect(getOlStart(1)).toBe(2);
    // After paragraph, numbering resets
    expect(getOlStart(3)).toBe(1);
    expect(getOlStart(4)).toBe(2);
  });

  it("unordered list breaks the ordered sequence", () => {
    editor = new Editor(root, {
      initialBlocks: [
        makeListBlock(true, "First"),
        makeListBlock(false, "Bullet"),
        makeListBlock(true, "New first"),
      ],
    });

    expect(getOlStart(0)).toBe(1);
    // After unordered list, numbering resets
    expect(getOlStart(2)).toBe(1);
  });

  it("nested lists have independent counters per indent level", () => {
    editor = new Editor(root, {
      initialBlocks: [
        makeListBlock(true, "Top 1", 0),
        makeListBlock(true, "Nested 1", 1),
        makeListBlock(true, "Nested 2", 1),
        makeListBlock(true, "Top 2", 0),
      ],
    });

    expect(getOlStart(0)).toBe(1);
    expect(getOlStart(1)).toBe(1);
    expect(getOlStart(2)).toBe(2);
    expect(getOlStart(3)).toBe(2);
  });

  it("adding a block updates indices", () => {
    editor = new Editor(root, {
      initialBlocks: [
        makeListBlock(true, "First"),
        makeListBlock(true, "Second"),
      ],
    });

    expect(getOlStart(0)).toBe(1);
    expect(getOlStart(1)).toBe(2);

    // Insert a new ordered list block in the middle
    editor.addBlock(makeListBlock(true, "Inserted"), 1);

    expect(getOlStart(0)).toBe(1);
    expect(getOlStart(1)).toBe(2);
    expect(getOlStart(2)).toBe(3);
  });

  it("removing a block updates indices", () => {
    const blocks = [
      makeListBlock(true, "First"),
      makeListBlock(true, "Second"),
      makeListBlock(true, "Third"),
    ];
    editor = new Editor(root, { initialBlocks: blocks });

    expect(getOlStart(2)).toBe(3);

    // Remove the second block
    editor.removeBlock(blocks[1].id);

    expect(getOlStart(0)).toBe(1);
    expect(getOlStart(1)).toBe(2);
  });

  it("moving a block updates indices", () => {
    const blocks = [
      makeListBlock(true, "First"),
      makeListBlock(true, "Second"),
      makeListBlock(true, "Third"),
    ];
    editor = new Editor(root, { initialBlocks: blocks });

    // Move last to first
    editor.moveBlock(blocks[2].id, 0);

    // All should still be sequential
    expect(getOlStart(0)).toBe(1);
    expect(getOlStart(1)).toBe(2);
    expect(getOlStart(2)).toBe(3);
  });

  it("type conversion updates indices", () => {
    const blocks = [
      makeListBlock(true, "First"),
      makeParagraphBlock("Middle"),
      makeListBlock(true, "Second"),
    ];
    editor = new Editor(root, { initialBlocks: blocks });

    expect(getOlStart(0)).toBe(1);
    expect(getOlStart(2)).toBe(1); // Reset after paragraph

    // Convert the paragraph to an ordered list
    editor.changeBlockType(blocks[1].id, "list", { ordered: true });

    expect(getOlStart(0)).toBe(1);
    expect(getOlStart(1)).toBe(2);
    expect(getOlStart(2)).toBe(3);
  });

  it("indent level change creates independent counters", () => {
    // Simulate: top-level(1), indent-1(a), indent-1(b), top-level(2)
    editor = new Editor(root, {
      initialBlocks: [
        makeListBlock(true, "Item 1", 0),
        makeListBlock(true, "Sub-item a", 1),
        makeListBlock(true, "Sub-item b", 1),
        makeListBlock(true, "Item 2", 0),
      ],
    });

    // Top-level items: 1, 2
    expect(getOlStart(0)).toBe(1);
    expect(getOlStart(3)).toBe(2);
    // Indented items: 1, 2
    expect(getOlStart(1)).toBe(1);
    expect(getOlStart(2)).toBe(2);
  });

  it("mixed ordered and unordered at different levels", () => {
    editor = new Editor(root, {
      initialBlocks: [
        makeListBlock(true, "Ordered 1", 0),
        makeListBlock(false, "Bullet (nested)", 1),
        makeListBlock(true, "Ordered 2", 0),
      ],
    });

    // Unordered nested list shouldn't break top-level ordered sequence
    // because it's at a different indent level
    expect(getOlStart(0)).toBe(1);
    expect(getOlStart(2)).toBe(2);
  });

  it("single ordered list block shows start=1", () => {
    editor = new Editor(root, {
      initialBlocks: [makeListBlock(true, "Only one")],
    });

    expect(getOlStart(0)).toBe(1);
  });

  it("split maintains correct indices", () => {
    const block1 = makeListBlock(true, "FirstSecond");
    editor = new Editor(root, {
      initialBlocks: [block1, makeListBlock(true, "Third")],
    });

    // Simulate a split at offset 5
    editor.bus.emit("block:split", { blockId: block1.id, offset: 5 });

    // Should now have 3 ordered list blocks: First, Second, Third
    expect(editor.getBlockCount()).toBe(3);
    expect(getOlStart(0)).toBe(1);
    expect(getOlStart(1)).toBe(2);
    expect(getOlStart(2)).toBe(3);
  });
});
