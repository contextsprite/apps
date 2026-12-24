import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { Editor } from "@/editor";
import { AttributedString } from "@/attributed-string";
import type { Block } from "@/types";

describe("Integration: Serialization", () => {
  let root: HTMLElement;

  beforeEach(() => {
    root = document.createElement("div");
    document.body.appendChild(root);
  });

  afterEach(() => {
    root.remove();
  });

  it("round-trips an empty editor", () => {
    const editor = new Editor(root);
    const json = editor.toJSON();
    editor.destroy();

    const newRoot = document.createElement("div");
    const restored = Editor.fromJSON(newRoot, json);
    expect(restored.getBlockCount()).toBe(0);
    restored.destroy();
  });

  it("round-trips paragraphs with plain text", () => {
    const editor = new Editor(root, {
      initialBlocks: [
        {
          id: "p1",
          type: "paragraph",
          content: AttributedString.fromPlain("Hello"),
          metadata: {},
        },
        {
          id: "p2",
          type: "paragraph",
          content: AttributedString.fromPlain("World"),
          metadata: {},
        },
      ],
    });

    const json = editor.toJSON();
    editor.destroy();

    const newRoot = document.createElement("div");
    const restored = Editor.fromJSON(newRoot, json);
    expect(restored.getBlockCount()).toBe(2);
    expect(restored.getBlocks()[0].content.text).toBe("Hello");
    expect(restored.getBlocks()[1].content.text).toBe("World");
    restored.destroy();
  });

  it("round-trips formatted text", () => {
    const editor = new Editor(root, {
      initialBlocks: [
        {
          id: "f1",
          type: "paragraph",
          content: AttributedString.fromSpans([
            { text: "Bold", attributes: { bold: true } },
            { text: " and ", attributes: {} },
            { text: "italic", attributes: { italic: true } },
          ]),
          metadata: {},
        },
      ],
    });

    const json = editor.toJSON();
    editor.destroy();

    const newRoot = document.createElement("div");
    const restored = Editor.fromJSON(newRoot, json);
    const content = restored.getBlocks()[0].content;
    expect(content.text).toBe("Bold and italic");
    expect(content.attributesAt(0)).toEqual({ bold: true });
    expect(content.attributesAt(5)).toEqual({});
    expect(content.attributesAt(9)).toEqual({ italic: true });
    restored.destroy();
  });

  it("round-trips headings with metadata", () => {
    const editor = new Editor(root, {
      initialBlocks: [
        {
          id: "h1",
          type: "heading",
          content: AttributedString.fromPlain("Chapter 1"),
          metadata: { level: 2 },
        },
      ],
    });

    const json = editor.toJSON();
    editor.destroy();

    const newRoot = document.createElement("div");
    const restored = Editor.fromJSON(newRoot, json);
    const block = restored.getBlocks()[0];
    expect(block.type).toBe("heading");
    expect(block.content.text).toBe("Chapter 1");
    expect(block.metadata.level).toBe(2);
    restored.destroy();
  });

  it("round-trips lists", () => {
    const editor = new Editor(root, {
      initialBlocks: [
        {
          id: "l1",
          type: "list",
          content: AttributedString.fromPlain("Item 1"),
          metadata: { ordered: true },
        },
      ],
    });

    const json = editor.toJSON();
    editor.destroy();

    const newRoot = document.createElement("div");
    const restored = Editor.fromJSON(newRoot, json);
    const block = restored.getBlocks()[0];
    expect(block.type).toBe("list");
    expect(block.content.text).toBe("Item 1");
    expect(block.metadata.ordered).toBe(true);
    restored.destroy();
  });

  it("round-trips mixed block types", () => {
    const editor = new Editor(root, {
      initialBlocks: [
        {
          id: "h",
          type: "heading",
          content: AttributedString.fromPlain("Title"),
          metadata: { level: 1 },
        },
        {
          id: "p",
          type: "paragraph",
          content: AttributedString.fromPlain("Text"),
          metadata: {},
        },
        {
          id: "l",
          type: "list",
          content: AttributedString.fromPlain("Item"),
          metadata: { ordered: false },
        },
      ],
    });

    const json = editor.toJSON();
    editor.destroy();

    const newRoot = document.createElement("div");
    const restored = Editor.fromJSON(newRoot, json);
    expect(restored.getBlockCount()).toBe(3);
    expect(restored.getBlocks()[0].type).toBe("heading");
    expect(restored.getBlocks()[1].type).toBe("paragraph");
    expect(restored.getBlocks()[2].type).toBe("list");
    restored.destroy();
  });

  it("JSON is plain serializable", () => {
    const editor = new Editor(root, {
      initialBlocks: [
        {
          id: "s1",
          type: "paragraph",
          content: AttributedString.fromPlain("Test", { bold: true }),
          metadata: { align: "center" },
        },
      ],
    });

    const json = editor.toJSON();
    const jsonString = JSON.stringify(json);
    const parsed = JSON.parse(jsonString);

    expect(parsed.blocks).toHaveLength(1);
    expect(parsed.blocks[0].content.spans[0].text).toBe("Test");
    expect(parsed.blocks[0].content.spans[0].attributes.bold).toBe(true);
    expect(parsed.blocks[0].metadata.align).toBe("center");
    editor.destroy();
  });

  it("preserves block IDs through serialization", () => {
    const editor = new Editor(root, {
      initialBlocks: [
        {
          id: "keep-this-id",
          type: "paragraph",
          content: AttributedString.fromPlain("Stable"),
          metadata: {},
        },
      ],
    });

    const json = editor.toJSON();
    editor.destroy();

    const newRoot = document.createElement("div");
    const restored = Editor.fromJSON(newRoot, json);
    expect(restored.getBlocks()[0].id).toBe("keep-this-id");
    restored.destroy();
  });
});
