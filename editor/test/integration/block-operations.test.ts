import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { Editor } from "@/editor";
import { AttributedString } from "@/attributed-string";
import type { Block } from "@/types";

describe("Integration: Block Operations", () => {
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

  // ── Split ───────────────────────────────────────────────────────

  describe("split", () => {
    it("splits a block at the middle", () => {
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

      editor.bus.emit("block:split", { blockId: "b1", offset: 5 });

      expect(editor.getBlockCount()).toBe(2);
      expect(editor.getBlockAt(0)!.content.text).toBe("Hello");
      expect(editor.getBlockAt(1)!.content.text).toBe(" World");
    });

    it("splits at the beginning creates empty first block", () => {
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

      editor.bus.emit("block:split", { blockId: "b1", offset: 0 });

      expect(editor.getBlockCount()).toBe(2);
      expect(editor.getBlockAt(0)!.content.text).toBe("");
      expect(editor.getBlockAt(1)!.content.text).toBe("Hello");
    });

    it("splits at the end creates empty second block", () => {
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

      editor.bus.emit("block:split", { blockId: "b1", offset: 5 });

      expect(editor.getBlockCount()).toBe(2);
      expect(editor.getBlockAt(0)!.content.text).toBe("Hello");
      expect(editor.getBlockAt(1)!.content.text).toBe("");
    });

    it("preserves block type on split", () => {
      editor = new Editor(root, {
        initialBlocks: [
          {
            id: "b1",
            type: "heading",
            content: AttributedString.fromPlain("Title"),
            metadata: { level: 2 },
          },
        ],
      });

      editor.bus.emit("block:split", { blockId: "b1", offset: 2 });

      expect(editor.getBlockAt(0)!.type).toBe("heading");
      // Non-list blocks produce a paragraph on split
      expect(editor.getBlockAt(1)!.type).toBe("paragraph");
    });

    it("preserves formatting across split", () => {
      editor = new Editor(root, {
        initialBlocks: [
          {
            id: "b1",
            type: "paragraph",
            content: AttributedString.fromPlain("Hello World", { bold: true }),
            metadata: {},
          },
        ],
      });

      editor.bus.emit("block:split", { blockId: "b1", offset: 5 });

      expect(editor.getBlockAt(0)!.content.attributesAt(0)).toEqual({
        bold: true,
      });
      expect(editor.getBlockAt(1)!.content.attributesAt(0)).toEqual({
        bold: true,
      });
    });

    it("split between blocks inserts correctly", () => {
      editor = new Editor(root, {
        initialBlocks: [
          {
            id: "b1",
            type: "paragraph",
            content: AttributedString.fromPlain("First"),
            metadata: {},
          },
          {
            id: "b2",
            type: "paragraph",
            content: AttributedString.fromPlain("Second"),
            metadata: {},
          },
        ],
      });

      editor.bus.emit("block:split", { blockId: "b1", offset: 3 });

      expect(editor.getBlockCount()).toBe(3);
      expect(editor.getBlockAt(0)!.content.text).toBe("Fir");
      expect(editor.getBlockAt(1)!.content.text).toBe("st");
      expect(editor.getBlockAt(2)!.id).toBe("b2");
    });
  });

  // ── Merge ───────────────────────────────────────────────────────

  describe("merge", () => {
    it("merges backward", () => {
      editor = new Editor(root, {
        initialBlocks: [
          {
            id: "b1",
            type: "paragraph",
            content: AttributedString.fromPlain("Hello"),
            metadata: {},
          },
          {
            id: "b2",
            type: "paragraph",
            content: AttributedString.fromPlain(" World"),
            metadata: {},
          },
        ],
      });

      editor.bus.emit("block:merge", { blockId: "b2", direction: "backward" });

      expect(editor.getBlockCount()).toBe(1);
      expect(editor.getBlockAt(0)!.content.text).toBe("Hello World");
    });

    it("merges forward", () => {
      editor = new Editor(root, {
        initialBlocks: [
          {
            id: "b1",
            type: "paragraph",
            content: AttributedString.fromPlain("Hello"),
            metadata: {},
          },
          {
            id: "b2",
            type: "paragraph",
            content: AttributedString.fromPlain(" World"),
            metadata: {},
          },
        ],
      });

      editor.bus.emit("block:merge", { blockId: "b1", direction: "forward" });

      expect(editor.getBlockCount()).toBe(1);
      expect(editor.getBlockAt(0)!.content.text).toBe("Hello World");
    });

    it("backward merge of first block is no-op", () => {
      editor = new Editor(root, {
        initialBlocks: [
          {
            id: "b1",
            type: "paragraph",
            content: AttributedString.fromPlain("Only"),
            metadata: {},
          },
        ],
      });

      editor.bus.emit("block:merge", { blockId: "b1", direction: "backward" });
      expect(editor.getBlockCount()).toBe(1);
      expect(editor.getBlockAt(0)!.content.text).toBe("Only");
    });

    it("forward merge of last block is no-op", () => {
      editor = new Editor(root, {
        initialBlocks: [
          {
            id: "b1",
            type: "paragraph",
            content: AttributedString.fromPlain("Only"),
            metadata: {},
          },
        ],
      });

      editor.bus.emit("block:merge", { blockId: "b1", direction: "forward" });
      expect(editor.getBlockCount()).toBe(1);
    });

    it("merge preserves formatting from both blocks", () => {
      editor = new Editor(root, {
        initialBlocks: [
          {
            id: "b1",
            type: "paragraph",
            content: AttributedString.fromPlain("Bold", { bold: true }),
            metadata: {},
          },
          {
            id: "b2",
            type: "paragraph",
            content: AttributedString.fromPlain("Italic", { italic: true }),
            metadata: {},
          },
        ],
      });

      editor.bus.emit("block:merge", { blockId: "b2", direction: "backward" });

      const merged = editor.getBlockAt(0)!.content;
      expect(merged.text).toBe("BoldItalic");
      expect(merged.attributesAt(0)).toEqual({ bold: true });
      expect(merged.attributesAt(4)).toEqual({ italic: true });
    });
  });

  // ── Navigation ──────────────────────────────────────────────────

  describe("navigation", () => {
    it("focus event with -1 navigates to previous block", () => {
      editor = new Editor(root, {
        initialBlocks: [
          {
            id: "b1",
            type: "paragraph",
            content: AttributedString.fromPlain("First"),
            metadata: {},
          },
          {
            id: "b2",
            type: "paragraph",
            content: AttributedString.fromPlain("Second"),
            metadata: {},
          },
        ],
      });

      // This should focus b1 — we can't easily test DOM focus in jsdom
      // but we verify no errors
      expect(() => {
        editor.bus.emit("block:focus", { blockId: "b2", offset: -1 });
      }).not.toThrow();
    });

    it("focus event with 1 navigates to next block", () => {
      editor = new Editor(root, {
        initialBlocks: [
          {
            id: "b1",
            type: "paragraph",
            content: AttributedString.fromPlain("First"),
            metadata: {},
          },
          {
            id: "b2",
            type: "paragraph",
            content: AttributedString.fromPlain("Second"),
            metadata: {},
          },
        ],
      });

      expect(() => {
        editor.bus.emit("block:focus", { blockId: "b1", offset: 1 });
      }).not.toThrow();
    });

    it("navigation at boundary does nothing", () => {
      editor = new Editor(root, {
        initialBlocks: [
          {
            id: "b1",
            type: "paragraph",
            content: AttributedString.fromPlain("Only"),
            metadata: {},
          },
        ],
      });

      // Navigating up from first block — should not throw
      expect(() => {
        editor.bus.emit("block:focus", { blockId: "b1", offset: -1 });
      }).not.toThrow();

      // Navigating down from last block — should not throw
      expect(() => {
        editor.bus.emit("block:focus", { blockId: "b1", offset: 1 });
      }).not.toThrow();
    });
  });

  // ── Combined operations ─────────────────────────────────────────

  describe("combined operations", () => {
    it("split then merge restores original", () => {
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

      editor.bus.emit("block:split", { blockId: "b1", offset: 5 });
      expect(editor.getBlockCount()).toBe(2);

      const secondId = editor.getBlockAt(1)!.id;
      editor.bus.emit("block:merge", {
        blockId: secondId,
        direction: "backward",
      });

      expect(editor.getBlockCount()).toBe(1);
      expect(editor.getBlockAt(0)!.content.text).toBe("Hello World");
    });

    it("multiple splits create correct blocks", () => {
      editor = new Editor(root, {
        initialBlocks: [
          {
            id: "b1",
            type: "paragraph",
            content: AttributedString.fromPlain("ABCDEF"),
            metadata: {},
          },
        ],
      });

      editor.bus.emit("block:split", { blockId: "b1", offset: 2 });
      // Now: "AB" | "CDEF"
      const secondId = editor.getBlockAt(1)!.id;
      editor.bus.emit("block:split", { blockId: secondId, offset: 2 });
      // Now: "AB" | "CD" | "EF"

      expect(editor.getBlockCount()).toBe(3);
      expect(editor.getBlockAt(0)!.content.text).toBe("AB");
      expect(editor.getBlockAt(1)!.content.text).toBe("CD");
      expect(editor.getBlockAt(2)!.content.text).toBe("EF");
    });
  });
});
