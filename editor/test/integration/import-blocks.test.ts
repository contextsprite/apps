import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { Editor } from "@/editor";
import { AttributedString } from "@/attributed-string";
import type { Block, BlockJSON } from "@/types";

describe("importBlocks", () => {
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

  it("imports multiple blocks and they appear in the editor", () => {
    const blocks: BlockJSON[] = [
      {
        id: "imp-1",
        type: "heading",
        content: { spans: [{ text: "Imported Title", attributes: {} }] },
        metadata: { level: 1 },
      },
      {
        id: "imp-2",
        type: "paragraph",
        content: { spans: [{ text: "First paragraph", attributes: {} }] },
        metadata: {},
      },
      {
        id: "imp-3",
        type: "paragraph",
        content: { spans: [{ text: "Second paragraph", attributes: {} }] },
        metadata: {},
      },
    ];

    const created = editor.importBlocks(blocks);

    expect(created).toHaveLength(3);
    expect(editor.getBlockCount()).toBe(3);
    expect(editor.getBlocks()[0].content.text).toBe("Imported Title");
    expect(editor.getBlocks()[0].type).toBe("heading");
    expect(editor.getBlocks()[1].content.text).toBe("First paragraph");
    expect(editor.getBlocks()[2].content.text).toBe("Second paragraph");
  });

  it("import is a single undo entry — undo once removes all imported blocks", () => {
    const blocks: BlockJSON[] = [
      {
        id: "u-1",
        type: "paragraph",
        content: { spans: [{ text: "Block A", attributes: {} }] },
        metadata: {},
      },
      {
        id: "u-2",
        type: "paragraph",
        content: { spans: [{ text: "Block B", attributes: {} }] },
        metadata: {},
      },
      {
        id: "u-3",
        type: "paragraph",
        content: { spans: [{ text: "Block C", attributes: {} }] },
        metadata: {},
      },
    ];

    editor.importBlocks(blocks);
    expect(editor.getBlockCount()).toBe(3);

    // A single undo should remove all three blocks
    editor.undo();
    expect(editor.getBlockCount()).toBe(0);
  });

  it("importing into a non-empty editor appends after existing blocks", () => {
    // Add an existing block first
    editor.addBlock({
      id: "existing",
      type: "heading",
      content: AttributedString.fromPlain("Existing Title"),
      metadata: { level: 1 },
    });
    editor.clearHistory();

    const blocks: BlockJSON[] = [
      {
        id: "app-1",
        type: "paragraph",
        content: { spans: [{ text: "Appended block", attributes: {} }] },
        metadata: {},
      },
    ];

    editor.importBlocks(blocks);

    expect(editor.getBlockCount()).toBe(2);
    expect(editor.getBlocks()[0].content.text).toBe("Existing Title");
    expect(editor.getBlocks()[1].content.text).toBe("Appended block");

    // Undo should only remove the imported block, not the existing one
    editor.undo();
    expect(editor.getBlockCount()).toBe(1);
    expect(editor.getBlocks()[0].content.text).toBe("Existing Title");
  });

  it("empty import array is a no-op", () => {
    const created = editor.importBlocks([]);

    expect(created).toHaveLength(0);
    expect(editor.getBlockCount()).toBe(0);
    expect(editor.canUndo()).toBe(false);
  });

  it("returns the created Block instances", () => {
    const blocks: BlockJSON[] = [
      {
        id: "ret-1",
        type: "list",
        content: { spans: [{ text: "Item 1", attributes: {} }] },
        metadata: { ordered: false },
      },
      {
        id: "ret-2",
        type: "list",
        content: { spans: [{ text: "Item 2", attributes: {} }] },
        metadata: { ordered: false },
      },
    ];

    const created = editor.importBlocks(blocks);

    expect(created[0].id).toBe("ret-1");
    expect(created[0].type).toBe("list");
    expect(created[1].id).toBe("ret-2");
  });
});

describe("pasteBlocks", () => {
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

  /** Helper: add a paragraph with text and focus it at the given offset. */
  function addAndFocus(text: string, offset: number): Block {
    const block = editor.addBlock({
      id: `b-${text.replace(/\s/g, "-")}`,
      type: "paragraph",
      content: AttributedString.fromPlain(text),
      metadata: {},
    });
    editor.clearHistory();
    editor.focusBlock(block.id, offset);
    return block;
  }

  it("falls back to importBlocks when no block is focused", () => {
    // No block focused — should just append
    const blocks: BlockJSON[] = [
      {
        id: "fb-1",
        type: "paragraph",
        content: { spans: [{ text: "Pasted", attributes: {} }] },
        metadata: {},
      },
    ];

    const created = editor.pasteBlocks(blocks);

    expect(created).toHaveLength(1);
    expect(editor.getBlockCount()).toBe(1);
    expect(editor.getBlocks()[0].content.text).toBe("Pasted");
  });

  it("empty blocks array is a no-op", () => {
    addAndFocus("Hello", 3);
    const created = editor.pasteBlocks([]);

    expect(created).toHaveLength(0);
    expect(editor.getBlockCount()).toBe(1);
    expect(editor.getBlocks()[0].content.text).toBe("Hello");
  });

  it("pastes a single paragraph block — splits and merges", () => {
    addAndFocus("Hello world", 5);

    const blocks: BlockJSON[] = [
      {
        id: "p-1",
        type: "paragraph",
        content: { spans: [{ text: " beautiful", attributes: {} }] },
        metadata: {},
      },
    ];

    editor.pasteBlocks(blocks);

    // Single paragraph merges into "before" portion ("Hello" + " beautiful"),
    // and afterContent " world" creates a new paragraph (or merges depending on logic).
    // Actually: first paragraph merges into before → "Hello beautiful"
    // No remaining blocks to insert.
    // afterContent " world" → last created block was none (all merged into current),
    //   so afterContent creates a new paragraph.
    expect(editor.getBlockCount()).toBe(2);
    expect(editor.getBlocks()[0].content.text).toBe("Hello beautiful");
    expect(editor.getBlocks()[1].content.text).toBe(" world");
  });

  it("pastes multiple paragraph blocks — splits and inserts all", () => {
    addAndFocus("ABCDEF", 3);

    const blocks: BlockJSON[] = [
      {
        id: "mp-1",
        type: "paragraph",
        content: { spans: [{ text: "First", attributes: {} }] },
        metadata: {},
      },
      {
        id: "mp-2",
        type: "paragraph",
        content: { spans: [{ text: "Second", attributes: {} }] },
        metadata: {},
      },
    ];

    editor.pasteBlocks(blocks);

    // First paragraph merges into before: "ABC" + "First" = "ABCFirst"
    // Second paragraph is inserted. afterContent "DEF" merges into last paragraph.
    // → "ABCFirst", "SecondDEF"
    expect(editor.getBlockCount()).toBe(2);
    expect(editor.getBlocks()[0].content.text).toBe("ABCFirst");
    expect(editor.getBlocks()[1].content.text).toBe("SecondDEF");
  });

  it("non-paragraph first block becomes a separate block", () => {
    addAndFocus("Hello world", 5);

    const blocks: BlockJSON[] = [
      {
        id: "h-1",
        type: "heading",
        content: { spans: [{ text: "Title", attributes: {} }] },
        metadata: { level: 1 },
      },
    ];

    editor.pasteBlocks(blocks);

    // Non-paragraph: current block keeps "Hello" (beforeContent),
    // heading is inserted, afterContent " world" creates a new paragraph
    expect(editor.getBlockCount()).toBe(3);
    expect(editor.getBlocks()[0].content.text).toBe("Hello");
    expect(editor.getBlocks()[0].type).toBe("paragraph");
    expect(editor.getBlocks()[1].content.text).toBe("Title");
    expect(editor.getBlocks()[1].type).toBe("heading");
    expect(editor.getBlocks()[2].content.text).toBe(" world");
    expect(editor.getBlocks()[2].type).toBe("paragraph");
  });

  it("merges last paragraph into the after-split portion", () => {
    addAndFocus("StartEnd", 5);

    const blocks: BlockJSON[] = [
      {
        id: "lm-1",
        type: "heading",
        content: { spans: [{ text: "Middle", attributes: {} }] },
        metadata: { level: 2 },
      },
      {
        id: "lm-2",
        type: "paragraph",
        content: { spans: [{ text: "Tail", attributes: {} }] },
        metadata: {},
      },
    ];

    editor.pasteBlocks(blocks);

    // Non-paragraph first: "Start" stays, heading "Middle" inserted,
    // paragraph "Tail" inserted. afterContent "End" merges into "Tail".
    // → "Start", "Middle" (heading), "TailEnd" (paragraph)
    expect(editor.getBlockCount()).toBe(3);
    expect(editor.getBlocks()[0].content.text).toBe("Start");
    expect(editor.getBlocks()[1].content.text).toBe("Middle");
    expect(editor.getBlocks()[1].type).toBe("heading");
    expect(editor.getBlocks()[2].content.text).toBe("TailEnd");
    expect(editor.getBlocks()[2].type).toBe("paragraph");
  });

  it("single undo removes entire paste", () => {
    const block = addAndFocus("Hello world", 5);

    const blocks: BlockJSON[] = [
      {
        id: "undo-1",
        type: "heading",
        content: { spans: [{ text: "Title", attributes: {} }] },
        metadata: { level: 1 },
      },
      {
        id: "undo-2",
        type: "paragraph",
        content: { spans: [{ text: "Body", attributes: {} }] },
        metadata: {},
      },
    ];

    editor.pasteBlocks(blocks);
    expect(editor.getBlockCount()).toBe(3);

    // Single undo should restore original state
    editor.undo();
    expect(editor.getBlockCount()).toBe(1);
    expect(editor.getBlocks()[0].content.text).toBe("Hello world");
  });

  it("paste into empty editor works", () => {
    // Editor starts empty; pasteBlocks with no focus → importBlocks fallback
    const blocks: BlockJSON[] = [
      {
        id: "e-1",
        type: "paragraph",
        content: { spans: [{ text: "First", attributes: {} }] },
        metadata: {},
      },
      {
        id: "e-2",
        type: "paragraph",
        content: { spans: [{ text: "Second", attributes: {} }] },
        metadata: {},
      },
    ];

    const created = editor.pasteBlocks(blocks);

    expect(created).toHaveLength(2);
    expect(editor.getBlockCount()).toBe(2);
    expect(editor.getBlocks()[0].content.text).toBe("First");
    expect(editor.getBlocks()[1].content.text).toBe("Second");
  });

  it("paste at end of block with no afterContent", () => {
    addAndFocus("Hello", 5);

    const blocks: BlockJSON[] = [
      {
        id: "end-1",
        type: "paragraph",
        content: { spans: [{ text: " World", attributes: {} }] },
        metadata: {},
      },
    ];

    editor.pasteBlocks(blocks);

    // Paragraph merges into before → "Hello World", no afterContent
    expect(editor.getBlockCount()).toBe(1);
    expect(editor.getBlocks()[0].content.text).toBe("Hello World");
  });

  it("paste at start of block with no beforeContent", () => {
    addAndFocus("World", 0);

    const blocks: BlockJSON[] = [
      {
        id: "start-1",
        type: "paragraph",
        content: { spans: [{ text: "Hello ", attributes: {} }] },
        metadata: {},
      },
    ];

    editor.pasteBlocks(blocks);

    // Paragraph merges into before (empty) → "Hello "
    // afterContent "World" → no created blocks to merge into,
    //   so a new paragraph "World" is created
    expect(editor.getBlockCount()).toBe(2);
    expect(editor.getBlocks()[0].content.text).toBe("Hello ");
    expect(editor.getBlocks()[1].content.text).toBe("World");
  });
});
