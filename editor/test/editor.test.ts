import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { Editor } from "@/editor";
import { AttributedString } from "@/attributed-string";
import { EventBus } from "@/event-bus";
import type { EditorEventMap } from "@/event-bus";
import type { Block } from "@/types";

describe("Editor", () => {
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

  // ── Initialization ────────────────────────────────────────────────

  it("initializes with blx-editor class", () => {
    expect(root.classList.contains("blx-editor")).toBe(true);
  });

  it("starts with no blocks", () => {
    expect(editor.getBlocks()).toEqual([]);
    expect(editor.getBlockCount()).toBe(0);
  });

  it("registers default plugins", () => {
    expect(editor.schema.has("paragraph")).toBe(true);
    expect(editor.schema.has("heading")).toBe(true);
    expect(editor.schema.has("list")).toBe(true);
  });

  it("can skip default plugins", () => {
    const e = new Editor(document.createElement("div"), {
      defaultPlugins: false,
    });
    expect(e.schema.has("paragraph")).toBe(false);
    e.destroy();
  });

  it("initializes with provided blocks", () => {
    const blocks: Block[] = [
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
    ];
    const e = new Editor(document.createElement("div"), {
      initialBlocks: blocks,
    });
    expect(e.getBlockCount()).toBe(2);
    expect(e.getBlocks()[0].content.text).toBe("Hello");
    expect(e.getBlocks()[1].content.text).toBe("World");
    e.destroy();
  });

  it("emits editor:ready on construction", () => {
    const handler = vi.fn();
    const r = document.createElement("div");
    const bus = new EventBus<EditorEventMap>();
    bus.on("editor:ready", handler);
    const e = new Editor(r, { eventBus: bus });
    expect(handler).toHaveBeenCalledOnce();
    e.destroy();
  });

  // ── Block CRUD ────────────────────────────────────────────────────

  it("adds a block by type string", () => {
    const block = editor.addBlock("paragraph");
    expect(block.type).toBe("paragraph");
    expect(block.content.isEmpty()).toBe(true);
    expect(editor.getBlockCount()).toBe(1);
  });

  it("adds a block at a specific index", () => {
    editor.addBlock("paragraph");
    editor.addBlock("paragraph");
    const middle = editor.addBlock("heading", 1);
    expect(editor.getBlockAt(1)!.id).toBe(middle.id);
    expect(editor.getBlockCount()).toBe(3);
  });

  it("adds a block with explicit Block object", () => {
    const block: Block = {
      id: "custom-id",
      type: "paragraph",
      content: AttributedString.fromPlain("Custom"),
      metadata: {},
    };
    const added = editor.addBlock(block);
    expect(added.id).toBe("custom-id");
    expect(added.content.text).toBe("Custom");
  });

  it("emits block:added", () => {
    const handler = vi.fn();
    editor.bus.on("block:added", handler);
    editor.addBlock("paragraph");
    expect(handler).toHaveBeenCalledOnce();
  });

  it("removes a block", () => {
    const block = editor.addBlock("paragraph");
    expect(editor.removeBlock(block.id)).toBe(true);
    expect(editor.getBlockCount()).toBe(0);
  });

  it("removeBlock returns false for unknown id", () => {
    expect(editor.removeBlock("nonexistent")).toBe(false);
  });

  it("emits block:removed", () => {
    const handler = vi.fn();
    editor.bus.on("block:removed", handler);
    const block = editor.addBlock("paragraph");
    editor.removeBlock(block.id);
    expect(handler).toHaveBeenCalledWith({ blockId: block.id });
  });

  it("moves a block", () => {
    const b1 = editor.addBlock("paragraph");
    const b2 = editor.addBlock("paragraph");
    const b3 = editor.addBlock("paragraph");

    editor.moveBlock(b3.id, 0);
    expect(editor.getBlockAt(0)!.id).toBe(b3.id);
    expect(editor.getBlockAt(1)!.id).toBe(b1.id);
    expect(editor.getBlockAt(2)!.id).toBe(b2.id);
  });

  it("moveBlock returns false for unknown id", () => {
    expect(editor.moveBlock("nonexistent", 0)).toBe(false);
  });

  it("emits block:moved", () => {
    const handler = vi.fn();
    editor.bus.on("block:moved", handler);
    const b1 = editor.addBlock("paragraph");
    editor.addBlock("paragraph");
    editor.moveBlock(b1.id, 1);
    expect(handler).toHaveBeenCalledOnce();
  });

  // ── Block access ──────────────────────────────────────────────────

  it("getBlock returns block by id", () => {
    const added = editor.addBlock("paragraph");
    const block = editor.getBlock(added.id);
    expect(block).toBeDefined();
    expect(block!.id).toBe(added.id);
  });

  it("getBlock returns undefined for unknown id", () => {
    expect(editor.getBlock("nonexistent")).toBeUndefined();
  });

  it("getBlockIndex returns correct index", () => {
    const b1 = editor.addBlock("paragraph");
    const b2 = editor.addBlock("paragraph");
    expect(editor.getBlockIndex(b1.id)).toBe(0);
    expect(editor.getBlockIndex(b2.id)).toBe(1);
  });

  it("getBlockIndex returns -1 for unknown id", () => {
    expect(editor.getBlockIndex("nonexistent")).toBe(-1);
  });

  // ── Change block type ─────────────────────────────────────────────

  it("changes block type", () => {
    const block = editor.addBlock("paragraph");
    editor.changeBlockType(block.id, "heading");
    const updated = editor.getBlock(block.id);
    expect(updated!.type).toBe("heading");
  });

  it("changeBlockType returns false for unknown id", () => {
    expect(editor.changeBlockType("nonexistent", "heading")).toBe(false);
  });

  it("changeBlockType same type is no-op", () => {
    const block = editor.addBlock("paragraph");
    expect(editor.changeBlockType(block.id, "paragraph")).toBe(true);
  });

  it("emits block:typeChanged", () => {
    const handler = vi.fn();
    editor.bus.on("block:typeChanged", handler);
    const block = editor.addBlock("paragraph");
    editor.changeBlockType(block.id, "heading");
    expect(handler).toHaveBeenCalledWith({
      blockId: block.id,
      oldType: "paragraph",
      newType: "heading",
    });
  });

  it("throws for unknown block type", () => {
    expect(() => editor.addBlock("nonexistent")).toThrow(
      'Unknown block type: "nonexistent"',
    );
  });

  // ── Serialization ─────────────────────────────────────────────────

  it("toJSON serializes all blocks", () => {
    editor.addBlock({
      id: "b1",
      type: "paragraph",
      content: AttributedString.fromPlain("Hello"),
      metadata: {},
    });
    editor.addBlock({
      id: "b2",
      type: "heading",
      content: AttributedString.fromPlain("Title"),
      metadata: { level: 1 },
    });

    const json = editor.toJSON();
    expect(json.blocks).toHaveLength(2);
    expect(json.blocks[0].id).toBe("b1");
    expect(json.blocks[0].type).toBe("paragraph");
    expect(json.blocks[1].type).toBe("heading");
  });

  it("fromJSON round-trips", () => {
    editor.addBlock({
      id: "b1",
      type: "paragraph",
      content: AttributedString.fromPlain("Hello"),
      metadata: {},
    });

    const json = editor.toJSON();
    const newRoot = document.createElement("div");
    const restored = Editor.fromJSON(newRoot, json);

    expect(restored.getBlockCount()).toBe(1);
    expect(restored.getBlocks()[0].content.text).toBe("Hello");
    restored.destroy();
  });

  it("fromJSON migrates old task-list blocks to checklist", () => {
    const json = {
      blocks: [
        {
          id: "t1",
          type: "task-list",
          content: { spans: [{ text: "Old task", attributes: {} }] },
          metadata: { checked: false },
        },
        {
          id: "p1",
          type: "paragraph",
          content: { spans: [{ text: "Normal", attributes: {} }] },
          metadata: {},
        },
      ],
    };

    const newRoot = document.createElement("div");
    const restored = Editor.fromJSON(newRoot, json);

    const blocks = restored.getBlocks();
    expect(blocks).toHaveLength(2);
    expect(blocks[0].type).toBe("checklist");
    expect(blocks[0].content.text).toBe("Old task");
    expect(blocks[0].metadata.checked).toBe(false);
    expect(blocks[1].type).toBe("paragraph");

    // On save, the migrated type should persist as "checklist"
    const saved = restored.toJSON();
    expect(saved.blocks[0].type).toBe("checklist");

    restored.destroy();
  });

  // ── Destroy ───────────────────────────────────────────────────────

  it("cleans up on destroy", () => {
    editor.addBlock("paragraph");
    editor.addBlock("paragraph");
    editor.destroy();
    expect(root.innerHTML).toBe("");
    expect(editor.getBlocks()).toEqual([]);
    expect(editor.getBlockCount()).toBe(0);
  });

  // ── Focus ─────────────────────────────────────────────────────────

  it("focusBlock does not throw for unknown id", () => {
    expect(() => editor.focusBlock("nonexistent")).not.toThrow();
  });

  // ── Cross-block: split ────────────────────────────────────────────

  it("handles block:split event", () => {
    const block = editor.addBlock({
      id: "b1",
      type: "paragraph",
      content: AttributedString.fromPlain("HelloWorld"),
      metadata: {},
    });

    editor.bus.emit("block:split", { blockId: "b1", offset: 5 });

    expect(editor.getBlockCount()).toBe(2);
    expect(editor.getBlockAt(0)!.content.text).toBe("Hello");
    expect(editor.getBlockAt(1)!.content.text).toBe("World");
  });

  // ── Cross-block: merge backward ───────────────────────────────────

  it("handles block:merge backward", () => {
    editor.addBlock({
      id: "b1",
      type: "paragraph",
      content: AttributedString.fromPlain("Hello"),
      metadata: {},
    });
    editor.addBlock({
      id: "b2",
      type: "paragraph",
      content: AttributedString.fromPlain(" World"),
      metadata: {},
    });

    editor.bus.emit("block:merge", { blockId: "b2", direction: "backward" });

    expect(editor.getBlockCount()).toBe(1);
    expect(editor.getBlockAt(0)!.content.text).toBe("Hello World");
  });

  it("merge backward at first block is no-op", () => {
    editor.addBlock({
      id: "b1",
      type: "paragraph",
      content: AttributedString.fromPlain("Only"),
      metadata: {},
    });

    editor.bus.emit("block:merge", { blockId: "b1", direction: "backward" });
    expect(editor.getBlockCount()).toBe(1);
  });

  // ── Cross-block: merge forward ────────────────────────────────────

  it("handles block:merge forward", () => {
    editor.addBlock({
      id: "b1",
      type: "paragraph",
      content: AttributedString.fromPlain("Hello"),
      metadata: {},
    });
    editor.addBlock({
      id: "b2",
      type: "paragraph",
      content: AttributedString.fromPlain(" World"),
      metadata: {},
    });

    editor.bus.emit("block:merge", { blockId: "b1", direction: "forward" });

    expect(editor.getBlockCount()).toBe(1);
    expect(editor.getBlockAt(0)!.content.text).toBe("Hello World");
  });

  // ── Register custom block type ────────────────────────────────────

  it("registerBlockType adds to schema", () => {
    const customPlugin = {
      type: "custom",
      label: "Custom",
      hasTextContent: false,
      defaultContent: () => AttributedString.empty(),
      defaultMetadata: () => ({}),
      render: () => null,
    };

    editor.registerBlockType(customPlugin);
    expect(editor.schema.has("custom")).toBe(true);
  });
});
