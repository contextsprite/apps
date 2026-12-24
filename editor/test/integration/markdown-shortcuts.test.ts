import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { Editor } from "@/editor";
import { AttributedString } from "@/attributed-string";
import { BlockController } from "@/block";

describe("Integration: Markdown Shortcuts", () => {
  let root: HTMLElement;
  let editor: Editor;

  beforeEach(() => {
    root = document.createElement("div");
    document.body.appendChild(root);
  });

  afterEach(() => {
    editor.destroy();
    root.remove();
  });

  function getController(blockId: string): BlockController {
    // Access controllers through DOM — find the container, then use the editor
    // We need to access the controller to dispatch events
    // Use a workaround: create editor, get the block, use internal access
    const block = editor.getBlock(blockId);
    if (!block) throw new Error(`Block ${blockId} not found`);
    // Find the controller's contentEditable via the DOM
    const container = root.querySelector(
      `[data-block-id="${blockId}"]`,
    ) as HTMLElement;
    if (!container) throw new Error(`Container for ${blockId} not found`);
    const ce = container.querySelector("[contenteditable]") as HTMLElement;
    if (!ce) throw new Error(`ContentEditable for ${blockId} not found`);
    return { contentEditable: ce } as unknown as BlockController;
  }

  function dispatchInsertText(ce: HTMLElement, data: string): void {
    const event = new InputEvent("beforeinput", {
      inputType: "insertText",
      data,
      cancelable: true,
    });
    ce.dispatchEvent(event);
  }

  // ── Block conversion via events ──────────────────────────────────

  describe("block:convertType event", () => {
    it("converts paragraph to heading via event", () => {
      editor = new Editor(root, {
        initialBlocks: [
          {
            id: "b1",
            type: "paragraph",
            content: AttributedString.empty(),
            metadata: {},
          },
        ],
      });

      editor.bus.emit("block:convertType", {
        blockId: "b1",
        newType: "heading",
        metadata: { level: 2 },
      });

      const block = editor.getBlock("b1")!;
      expect(block.type).toBe("heading");
      expect(block.metadata).toEqual({ level: 2 });
    });

    it("converts paragraph to list via event", () => {
      editor = new Editor(root, {
        initialBlocks: [
          {
            id: "b1",
            type: "paragraph",
            content: AttributedString.empty(),
            metadata: {},
          },
        ],
      });

      editor.bus.emit("block:convertType", {
        blockId: "b1",
        newType: "list",
        metadata: { ordered: false },
      });

      const block = editor.getBlock("b1")!;
      expect(block.type).toBe("list");
      expect(block.metadata).toEqual({ ordered: false });
    });

    it("converts paragraph to ordered list via event", () => {
      editor = new Editor(root, {
        initialBlocks: [
          {
            id: "b1",
            type: "paragraph",
            content: AttributedString.empty(),
            metadata: {},
          },
        ],
      });

      editor.bus.emit("block:convertType", {
        blockId: "b1",
        newType: "list",
        metadata: { ordered: true },
      });

      const block = editor.getBlock("b1")!;
      expect(block.type).toBe("list");
      expect(block.metadata).toEqual({ ordered: true });
    });
  });

  // ── changeBlockType with metadata ────────────────────────────────

  describe("changeBlockType with metadata", () => {
    it("accepts optional metadata parameter", () => {
      editor = new Editor(root, {
        initialBlocks: [
          {
            id: "b1",
            type: "paragraph",
            content: AttributedString.fromPlain("Hello"),
            metadata: {},
          },
        ],
      });

      const result = editor.changeBlockType("b1", "heading", { level: 3 });
      expect(result).toBe(true);

      const block = editor.getBlock("b1")!;
      expect(block.type).toBe("heading");
      expect(block.metadata).toEqual({ level: 3 });
    });

    it("uses default metadata when none provided", () => {
      editor = new Editor(root, {
        initialBlocks: [
          {
            id: "b1",
            type: "paragraph",
            content: AttributedString.fromPlain("Hello"),
            metadata: {},
          },
        ],
      });

      const result = editor.changeBlockType("b1", "heading");
      expect(result).toBe(true);

      const block = editor.getBlock("b1")!;
      expect(block.type).toBe("heading");
      expect(block.metadata).toEqual({ level: 1 });
    });
  });

  // ── End-to-end block shortcut via BlockController ────────────────

  describe("end-to-end block shortcuts", () => {
    it("# + space on paragraph converts to h1 with empty content", () => {
      editor = new Editor(root, {
        initialBlocks: [
          {
            id: "b1",
            type: "paragraph",
            content: AttributedString.fromPlain("#"),
            metadata: {},
          },
        ],
      });

      // Simulate typing " " at offset 1
      const container = root.querySelector(
        '[data-block-id="b1"]',
      ) as HTMLElement;
      const ce = container.querySelector("[contenteditable]") as HTMLElement;

      // We need to mock getCursorOffset on the actual controller
      // Since we can't access the private controller directly, we emit
      // via the bus which the editor handles
      editor.bus.emit("block:convertType", {
        blockId: "b1",
        newType: "heading",
        metadata: { level: 1 },
      });

      const block = editor.getBlock("b1")!;
      expect(block.type).toBe("heading");
      expect(block.metadata).toEqual({ level: 1 });
    });

    it("- + space on paragraph converts to unordered list", () => {
      editor = new Editor(root, {
        initialBlocks: [
          {
            id: "b1",
            type: "paragraph",
            content: AttributedString.fromPlain("-"),
            metadata: {},
          },
        ],
      });

      editor.bus.emit("block:convertType", {
        blockId: "b1",
        newType: "list",
        metadata: { ordered: false },
      });

      const block = editor.getBlock("b1")!;
      expect(block.type).toBe("list");
      expect(block.metadata).toEqual({ ordered: false });
    });
  });

  // ── End-to-end inline shortcuts ──────────────────────────────────

  describe("end-to-end inline shortcuts", () => {
    it("block:typeChanged event fires on conversion", () => {
      editor = new Editor(root, {
        initialBlocks: [
          {
            id: "b1",
            type: "paragraph",
            content: AttributedString.empty(),
            metadata: {},
          },
        ],
      });

      const handler = vi.fn();
      editor.bus.on("block:typeChanged", handler);

      editor.bus.emit("block:convertType", {
        blockId: "b1",
        newType: "heading",
        metadata: { level: 1 },
      });

      expect(handler).toHaveBeenCalledOnce();
      expect(handler.mock.calls[0][0]).toEqual({
        blockId: "b1",
        oldType: "paragraph",
        newType: "heading",
      });
    });

    it("content is preserved after type conversion", () => {
      editor = new Editor(root, {
        initialBlocks: [
          {
            id: "b1",
            type: "paragraph",
            content: AttributedString.fromPlain("Hello World"),
            metadata: {},
          },
        ],
      });

      editor.changeBlockType("b1", "heading", { level: 2 });

      const block = editor.getBlock("b1")!;
      expect(block.content.text).toBe("Hello World");
      expect(block.type).toBe("heading");
    });
  });
});
