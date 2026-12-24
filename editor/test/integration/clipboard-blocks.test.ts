import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { Editor } from "@/editor";
import { AttributedString } from "@/attributed-string";
import { extractBlocksFromHtml, copyBlocksToClipboard } from "@/clipboard";
import type { Block, BlockJSON } from "@/types";

/** Read text from a Blob (works in jsdom where Blob.text() may not exist) */
async function readBlobText(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = reject;
    reader.readAsText(blob);
  });
}

describe("Clipboard Block Operations", () => {
  let root: HTMLElement;
  let editor: Editor;
  let writtenItems: any[] = [];

  function makeBlock(
    text: string,
    type = "paragraph",
    metadata: Record<string, unknown> = {},
  ): Block {
    return {
      id: `b-${Math.random().toString(36).slice(2, 8)}`,
      type,
      content: AttributedString.fromPlain(text),
      metadata,
    };
  }

  function threeBlocks() {
    return [
      makeBlock("Alpha"),
      makeBlock("Beta"),
      makeBlock("Gamma"),
    ];
  }

  function dispatchKeyDown(key: string, opts: Partial<KeyboardEventInit> = {}) {
    const event = new KeyboardEvent("keydown", {
      key,
      bubbles: true,
      cancelable: true,
      ...opts,
    });
    document.dispatchEvent(event);
  }

  function enterNormalMode(blockId: string) {
    editor.bus.emit("block:enterBlockSelect", { blockId });
  }

  function getSelectedBlockIds(): string[] {
    const selected = root.querySelectorAll(".blx-block-selected");
    return Array.from(selected).map((el) => (el as HTMLElement).dataset.blockId!);
  }

  beforeEach(() => {
    root = document.createElement("div");
    document.body.appendChild(root);
    writtenItems = [];

    globalThis.ClipboardItem = class {
      types: string[];
      items: Record<string, Blob>;
      constructor(items: Record<string, Blob>) {
        this.items = items;
        this.types = Object.keys(items);
      }
    } as any;

    Object.defineProperty(navigator, "clipboard", {
      value: {
        write: vi.fn(async (items: any[]) => {
          writtenItems = items;
        }),
        read: vi.fn().mockResolvedValue([]),
        writeText: vi.fn().mockResolvedValue(undefined),
      },
      writable: true,
      configurable: true,
    });
  });

  afterEach(() => {
    editor.destroy();
    root.remove();
    vi.restoreAllMocks();
  });

  // ── Cmd/Ctrl+C in block selection mode ──────────────────────────

  describe("Cmd/Ctrl+C copy in block selection mode", () => {
    it("copies selected blocks to clipboard", async () => {
      const blocks = threeBlocks();
      editor = new Editor(root, { initialBlocks: blocks });

      enterNormalMode(blocks[0].id);
      expect(getSelectedBlockIds()).toHaveLength(1);

      // Press Ctrl+C
      dispatchKeyDown("c", { ctrlKey: true });

      // Allow async clipboard write to complete
      await vi.waitFor(() => {
        expect(writtenItems.length).toBeGreaterThan(0);
      });
    });

    it("copies multiple selected blocks in visual mode", async () => {
      const blocks = threeBlocks();
      editor = new Editor(root, { initialBlocks: blocks });

      // Enter normal mode on first block, then extend selection
      enterNormalMode(blocks[0].id);
      // Extend to second block (Shift+ArrowDown)
      dispatchKeyDown("ArrowDown", { shiftKey: true });
      expect(getSelectedBlockIds()).toHaveLength(2);

      // Press Ctrl+C
      dispatchKeyDown("c", { ctrlKey: true });

      await vi.waitFor(() => {
        expect(writtenItems.length).toBeGreaterThan(0);
      });
    });
  });

  // ── Cmd/Ctrl+X cut in block selection mode ──────────────────────

  describe("Cmd/Ctrl+X cut in block selection mode", () => {
    it("copies and deletes selected block", async () => {
      const blocks = threeBlocks();
      editor = new Editor(root, { initialBlocks: blocks });

      const originalCount = editor.getBlockCount();
      enterNormalMode(blocks[0].id);

      // Press Ctrl+X
      dispatchKeyDown("x", { ctrlKey: true });

      // Should have copied
      await vi.waitFor(() => {
        expect(writtenItems.length).toBeGreaterThan(0);
      });
      // Should have deleted the block
      expect(editor.getBlockCount()).toBeLessThan(originalCount);
    });
  });

  // ── extractBlocksFromHtml round-trip ────────────────────────────

  describe("clipboard round-trip via HTML", () => {
    it("round-trips blocks through HTML encoding", async () => {
      const blocks = threeBlocks();
      editor = new Editor(root, { initialBlocks: blocks });

      // Copy blocks directly
      await copyBlocksToClipboard(blocks);

      const clipItem = writtenItems[0];
      const htmlBlob = clipItem.items["text/html"];
      const html = await readBlobText(htmlBlob);

      // Extract should return the same blocks
      const extracted = extractBlocksFromHtml(html);
      expect(extracted).not.toBeNull();
      expect(extracted).toHaveLength(3);
      expect(extracted![0].type).toBe("paragraph");
      expect(extracted![0].content.spans[0].text).toBe("Alpha");
      expect(extracted![1].content.spans[0].text).toBe("Beta");
      expect(extracted![2].content.spans[0].text).toBe("Gamma");
    });
  });

  // ── pasteBlocks integration ─────────────────────────────────────

  describe("pasteBlocks with clipboard data", () => {
    it("pastes blocks into editor", () => {
      editor = new Editor(root, {
        initialBlocks: [makeBlock("Existing")],
      });

      const blocksToPaste: BlockJSON[] = [
        {
          id: "paste-1",
          type: "paragraph",
          content: { spans: [{ text: "Pasted", attributes: {} }] },
          metadata: {},
        },
      ];

      const created = editor.pasteBlocks(blocksToPaste);
      expect(created.length).toBeGreaterThanOrEqual(0);
      // Total block count should have increased
      expect(editor.getBlockCount()).toBeGreaterThan(1);
    });
  });

  // ── Vim y (yank) keybinding ─────────────────────────────────────

  describe("Vim y (yank block) keybinding", () => {
    it("copies the current block with y", async () => {
      const blocks = threeBlocks();
      editor = new Editor(root, { initialBlocks: blocks });

      enterNormalMode(blocks[1].id);

      // Press y once to yank the current block
      dispatchKeyDown("y");

      // Clipboard should have been written
      await vi.waitFor(() => {
        expect(writtenItems.length).toBeGreaterThan(0);
      });
    });
  });

  // ── Visual block y (yank selection) keybinding ──────────────────

  describe("Visual block y (yank selection) keybinding", () => {
    it("copies selected blocks with y in visual mode", async () => {
      const blocks = threeBlocks();
      editor = new Editor(root, { initialBlocks: blocks });

      // Enter normal mode and extend to visual block
      enterNormalMode(blocks[0].id);
      dispatchKeyDown("ArrowDown", { shiftKey: true });
      expect(getSelectedBlockIds()).toHaveLength(2);

      // Press y in visual block mode
      dispatchKeyDown("y");

      await vi.waitFor(() => {
        expect(writtenItems.length).toBeGreaterThan(0);
      });
    });
  });

  // ── Context menu ────────────────────────────────────────────────

  describe("right-click context menu", () => {
    it("context menu appears on right-click on a block", () => {
      const blocks = threeBlocks();
      editor = new Editor(root, { initialBlocks: blocks });

      const blockEl = root.querySelector(
        `[data-block-id="${blocks[0].id}"]`,
      ) as HTMLElement;
      expect(blockEl).toBeTruthy();

      const event = new MouseEvent("contextmenu", {
        clientX: 50,
        clientY: 50,
        bubbles: true,
        cancelable: true,
      });

      blockEl.dispatchEvent(event);

      // A context menu element should be appended
      const menuEl = root.querySelector(".blx-context-menu");
      expect(menuEl).toBeTruthy();
    });
  });
});
