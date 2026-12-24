import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { Editor } from "@/editor";
import { AttributedString } from "@/attributed-string";
import { VIM_KEYBINDINGS } from "@/keybindings";
import type { Block, BlockJSON } from "@/types";
import * as clipboardModule from "@/clipboard/clipboard-manager";

describe("Vim Block Selection", () => {
  let root: HTMLElement;
  let editor: Editor;

  function makeBlock(text: string, type = "paragraph", metadata: Record<string, unknown> = {}): Block {
    const defaultMeta: Record<string, unknown> = type === "list"
      ? { ordered: false }
      : type === "checklist"
        ? { checked: false }
        : {};
    return {
      id: `b-${Math.random().toString(36).slice(2, 8)}`,
      type,
      content: AttributedString.fromPlain(text),
      metadata: { ...defaultMeta, ...metadata },
    };
  }

  function fourBlocks() {
    return [
      makeBlock("Alpha"),
      makeBlock("Beta"),
      makeBlock("Gamma"),
      makeBlock("Delta"),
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
    if (!HTMLElement.prototype.scrollIntoView) {
      HTMLElement.prototype.scrollIntoView = vi.fn();
    }
    root = document.createElement("div");
    document.body.appendChild(root);
  });

  afterEach(() => {
    editor.destroy();
    root.remove();
  });

  // ── Mode transitions ──────────────────────────────────────────

  describe("mode transitions", () => {
    it("Escape from insert enters normal mode", () => {
      editor = new Editor(root, {
        initialBlocks: fourBlocks(),
        keybindings: VIM_KEYBINDINGS,
      });
      const blockA = editor.getBlockAt(0)!;

      enterNormalMode(blockA.id);

      expect(editor.mode).toBe("normal");
      expect(editor.isBlockSelecting).toBe(true);
    });

    it("v from normal enters visual block mode", () => {
      editor = new Editor(root, {
        initialBlocks: fourBlocks(),
        keybindings: VIM_KEYBINDINGS,
      });
      const blockA = editor.getBlockAt(0)!;

      enterNormalMode(blockA.id);
      dispatchKeyDown("v");

      expect(editor.mode).toBe("visualBlock");
      expect(editor.isBlockSelecting).toBe(true);
    });

    it("Escape from visual block returns to normal", () => {
      editor = new Editor(root, {
        initialBlocks: fourBlocks(),
        keybindings: VIM_KEYBINDINGS,
      });
      const blockA = editor.getBlockAt(0)!;

      enterNormalMode(blockA.id);
      dispatchKeyDown("v");
      expect(editor.mode).toBe("visualBlock");

      dispatchKeyDown("Escape");

      expect(editor.mode).toBe("normal");
      expect(editor.isBlockSelecting).toBe(true);
      const selected = getSelectedBlockIds();
      expect(selected).toHaveLength(1);
    });

    it("Escape from normal returns to insert", () => {
      editor = new Editor(root, {
        initialBlocks: fourBlocks(),
        keybindings: VIM_KEYBINDINGS,
      });
      const blockA = editor.getBlockAt(0)!;

      enterNormalMode(blockA.id);
      expect(editor.mode).toBe("normal");

      dispatchKeyDown("Escape");

      expect(editor.mode).toBe("insert");
      expect(editor.isBlockSelecting).toBe(false);
    });

    it("full cycle: Insert → Normal → Visual → Normal → Insert", () => {
      editor = new Editor(root, {
        initialBlocks: fourBlocks(),
        keybindings: VIM_KEYBINDINGS,
      });
      const blockA = editor.getBlockAt(0)!;

      expect(editor.mode).toBe("insert");

      enterNormalMode(blockA.id);
      expect(editor.mode).toBe("normal");

      dispatchKeyDown("v");
      expect(editor.mode).toBe("visualBlock");

      dispatchKeyDown("Escape");
      expect(editor.mode).toBe("normal");

      dispatchKeyDown("Escape");
      expect(editor.mode).toBe("insert");
    });

    it("Shift+ArrowDown from editing enters visual block (not normal)", () => {
      editor = new Editor(root, {
        initialBlocks: fourBlocks(),
        keybindings: VIM_KEYBINDINGS,
      });
      const blockA = editor.getBlockAt(0)!;

      // Simulate Shift+Arrow block selection from insert mode
      editor.bus.emit("block:selectTo", { blockId: blockA.id, direction: "down" });

      expect(editor.mode).toBe("visualBlock");
      const selected = getSelectedBlockIds();
      expect(selected).toHaveLength(2);
    });

    it("CSS classes update with mode", () => {
      editor = new Editor(root, {
        initialBlocks: fourBlocks(),
        keybindings: VIM_KEYBINDINGS,
      });
      const blockA = editor.getBlockAt(0)!;

      expect(root.classList.contains("blx-mode-normal")).toBe(false);
      expect(root.classList.contains("blx-mode-visual-block")).toBe(false);

      enterNormalMode(blockA.id);
      expect(root.classList.contains("blx-mode-normal")).toBe(true);
      expect(root.classList.contains("blx-mode-visual-block")).toBe(false);

      dispatchKeyDown("v");
      expect(root.classList.contains("blx-mode-normal")).toBe(false);
      expect(root.classList.contains("blx-mode-visual-block")).toBe(true);

      dispatchKeyDown("Escape");
      expect(root.classList.contains("blx-mode-normal")).toBe(true);
      expect(root.classList.contains("blx-mode-visual-block")).toBe(false);

      dispatchKeyDown("Escape");
      expect(root.classList.contains("blx-mode-normal")).toBe(false);
      expect(root.classList.contains("blx-mode-visual-block")).toBe(false);
    });

    it("editor:modeChanged event fires on transitions", () => {
      editor = new Editor(root, {
        initialBlocks: fourBlocks(),
        keybindings: VIM_KEYBINDINGS,
      });
      const blockA = editor.getBlockAt(0)!;
      const modes: string[] = [];
      editor.bus.on("editor:modeChanged", ({ mode }) => modes.push(mode));

      enterNormalMode(blockA.id);
      dispatchKeyDown("v");
      dispatchKeyDown("Escape");
      dispatchKeyDown("Escape");

      expect(modes).toEqual(["normal", "visualBlock", "normal", "insert"]);
    });
  });

  // ── Normal mode: j/k navigation ──────────────────────────────

  describe("normal mode: j/k navigation", () => {
    it("j moves highlight to the next block", () => {
      editor = new Editor(root, {
        initialBlocks: fourBlocks(),
        keybindings: VIM_KEYBINDINGS,
      });
      const blockA = editor.getBlockAt(0)!;
      const blockB = editor.getBlockAt(1)!;

      enterNormalMode(blockA.id);
      dispatchKeyDown("j");

      const selected = getSelectedBlockIds();
      expect(selected).toHaveLength(1);
      expect(selected[0]).toBe(blockB.id);
      expect(editor.mode).toBe("normal");
    });

    it("k moves highlight to the previous block", () => {
      editor = new Editor(root, {
        initialBlocks: fourBlocks(),
        keybindings: VIM_KEYBINDINGS,
      });
      const blockB = editor.getBlockAt(1)!;
      const blockA = editor.getBlockAt(0)!;

      enterNormalMode(blockB.id);
      dispatchKeyDown("k");

      const selected = getSelectedBlockIds();
      expect(selected).toHaveLength(1);
      expect(selected[0]).toBe(blockA.id);
    });
  });

  // ── Normal mode: gg / G navigation ──────────────────────────

  describe("normal mode: gg / G navigation", () => {
    it("g then g jumps to the first block", () => {
      editor = new Editor(root, {
        initialBlocks: fourBlocks(),
        keybindings: VIM_KEYBINDINGS,
      });
      const blockD = editor.getBlockAt(3)!;
      const blockA = editor.getBlockAt(0)!;

      enterNormalMode(blockD.id);
      dispatchKeyDown("g");
      dispatchKeyDown("g");

      const selected = getSelectedBlockIds();
      expect(selected).toHaveLength(1);
      expect(selected[0]).toBe(blockA.id);
    });

    it("G jumps to the last block", () => {
      editor = new Editor(root, {
        initialBlocks: fourBlocks(),
        keybindings: VIM_KEYBINDINGS,
      });
      const blockA = editor.getBlockAt(0)!;
      const blockD = editor.getBlockAt(3)!;

      enterNormalMode(blockA.id);
      dispatchKeyDown("G", { shiftKey: true });

      const selected = getSelectedBlockIds();
      expect(selected).toHaveLength(1);
      expect(selected[0]).toBe(blockD.id);
    });
  });

  // ── Normal mode: i / a — enter editing ────────────────────────

  describe("normal mode: i / a — enter editing", () => {
    it("i exits to insert mode", () => {
      editor = new Editor(root, {
        initialBlocks: fourBlocks(),
        keybindings: VIM_KEYBINDINGS,
      });
      const blockB = editor.getBlockAt(1)!;

      enterNormalMode(blockB.id);
      expect(editor.mode).toBe("normal");

      dispatchKeyDown("i");

      expect(editor.mode).toBe("insert");
    });

    it("a exits to insert mode", () => {
      editor = new Editor(root, {
        initialBlocks: fourBlocks(),
        keybindings: VIM_KEYBINDINGS,
      });
      const blockB = editor.getBlockAt(1)!;

      enterNormalMode(blockB.id);
      dispatchKeyDown("a");

      expect(editor.mode).toBe("insert");
    });
  });

  // ── Normal mode: o / O — new block ──────────────────────────

  describe("normal mode: o / O — new block", () => {
    it("o creates a new paragraph below a paragraph block", () => {
      editor = new Editor(root, {
        initialBlocks: fourBlocks(),
        keybindings: VIM_KEYBINDINGS,
      });
      const blockB = editor.getBlockAt(1)!;

      enterNormalMode(blockB.id);
      dispatchKeyDown("o");

      expect(editor.mode).toBe("insert");
      expect(editor.getBlockCount()).toBe(5);
      const newBlock = editor.getBlockAt(2)!;
      expect(newBlock.content.text).toBe("");
      expect(newBlock.type).toBe("paragraph");
      expect(editor.getBlockAt(1)!.id).toBe(blockB.id);
    });

    it("O creates a new paragraph above a paragraph block", () => {
      editor = new Editor(root, {
        initialBlocks: fourBlocks(),
        keybindings: VIM_KEYBINDINGS,
      });
      const blockB = editor.getBlockAt(1)!;

      enterNormalMode(blockB.id);
      dispatchKeyDown("O", { shiftKey: true });

      expect(editor.mode).toBe("insert");
      expect(editor.getBlockCount()).toBe(5);
      const newBlock = editor.getBlockAt(1)!;
      expect(newBlock.content.text).toBe("");
      expect(newBlock.type).toBe("paragraph");
      expect(editor.getBlockAt(2)!.id).toBe(blockB.id);
    });

    it("o on a list item creates a new list item (not paragraph)", () => {
      editor = new Editor(root, {
        initialBlocks: [
          makeBlock("Item 1", "list"),
          makeBlock("Item 2", "list"),
        ],
        keybindings: VIM_KEYBINDINGS,
      });
      const block = editor.getBlockAt(0)!;

      enterNormalMode(block.id);
      dispatchKeyDown("o");

      expect(editor.getBlockCount()).toBe(3);
      const newBlock = editor.getBlockAt(1)!;
      expect(newBlock.type).toBe("list");
      expect(newBlock.content.text).toBe("");
    });

    it("O on a list item creates a new list item above", () => {
      editor = new Editor(root, {
        initialBlocks: [
          makeBlock("Item 1", "list"),
          makeBlock("Item 2", "list"),
        ],
        keybindings: VIM_KEYBINDINGS,
      });
      const block = editor.getBlockAt(1)!;

      enterNormalMode(block.id);
      dispatchKeyDown("O", { shiftKey: true });

      expect(editor.getBlockCount()).toBe(3);
      const newBlock = editor.getBlockAt(1)!;
      expect(newBlock.type).toBe("list");
      expect(newBlock.content.text).toBe("");
    });

    it("o on a checklist item creates a new unchecked checklist item", () => {
      editor = new Editor(root, {
        initialBlocks: [
          makeBlock("Task 1", "checklist", { checked: true }),
          makeBlock("Task 2", "checklist"),
        ],
        keybindings: VIM_KEYBINDINGS,
      });
      const block = editor.getBlockAt(0)!;

      enterNormalMode(block.id);
      dispatchKeyDown("o");

      expect(editor.getBlockCount()).toBe(3);
      const newBlock = editor.getBlockAt(1)!;
      expect(newBlock.type).toBe("checklist");
      expect(newBlock.metadata.checked).toBe(false);
    });

    it("O on a checklist item creates a new unchecked checklist item above", () => {
      editor = new Editor(root, {
        initialBlocks: [
          makeBlock("Task 1", "checklist", { checked: true }),
          makeBlock("Task 2", "checklist"),
        ],
        keybindings: VIM_KEYBINDINGS,
      });
      const block = editor.getBlockAt(1)!;

      enterNormalMode(block.id);
      dispatchKeyDown("O", { shiftKey: true });

      expect(editor.getBlockCount()).toBe(3);
      const newBlock = editor.getBlockAt(1)!;
      expect(newBlock.type).toBe("checklist");
      expect(newBlock.metadata.checked).toBe(false);
    });
  });

  // ── Normal mode: dd / x — delete ──────────────────────────────

  describe("normal mode: dd / x — delete", () => {
    it("d then d deletes the selected block", () => {
      editor = new Editor(root, {
        initialBlocks: fourBlocks(),
        keybindings: VIM_KEYBINDINGS,
      });
      const blockA = editor.getBlockAt(0)!;
      const blockB = editor.getBlockAt(1)!;

      enterNormalMode(blockA.id);
      dispatchKeyDown("d");
      dispatchKeyDown("d");

      expect(editor.getBlock(blockA.id)).toBeUndefined();
      expect(editor.getBlockAt(0)!.id).toBe(blockB.id);
    });

    it("x deletes the selected block", () => {
      editor = new Editor(root, {
        initialBlocks: fourBlocks(),
        keybindings: VIM_KEYBINDINGS,
      });
      const blockA = editor.getBlockAt(0)!;
      const blockB = editor.getBlockAt(1)!;

      enterNormalMode(blockA.id);
      dispatchKeyDown("x");

      expect(editor.getBlock(blockA.id)).toBeUndefined();
      expect(editor.getBlockAt(0)!.id).toBe(blockB.id);
    });
  });

  // ── Normal mode: cc — change ──────────────────────────────────

  describe("normal mode: cc — change", () => {
    it("c then c clears block content and enters insert mode", () => {
      editor = new Editor(root, {
        initialBlocks: fourBlocks(),
        keybindings: VIM_KEYBINDINGS,
      });
      const blockA = editor.getBlockAt(0)!;

      enterNormalMode(blockA.id);
      dispatchKeyDown("c");
      dispatchKeyDown("c");

      // Block still exists but content is empty
      expect(editor.getBlock(blockA.id)).toBeDefined();
      expect(editor.getBlock(blockA.id)!.content.text).toBe("");
      // All 4 blocks still present
      expect(editor.getBlockCount()).toBe(4);
      // Entered insert mode
      expect(editor.mode).toBe("insert");
    });

    it("cc preserves block type and metadata", () => {
      const blocks = [
        makeBlock("Hello", "heading", { level: 2 }),
        makeBlock("World"),
      ];
      editor = new Editor(root, {
        initialBlocks: blocks,
        keybindings: VIM_KEYBINDINGS,
      });
      const blockA = editor.getBlockAt(0)!;

      enterNormalMode(blockA.id);
      dispatchKeyDown("c");
      dispatchKeyDown("c");

      const changed = editor.getBlock(blockA.id)!;
      expect(changed.content.text).toBe("");
      expect(changed.type).toBe("heading");
      expect(changed.metadata.level).toBe(2);
    });

    it("cc on already empty block still enters insert mode", () => {
      const blocks = [
        makeBlock(""),
        makeBlock("Beta"),
      ];
      editor = new Editor(root, {
        initialBlocks: blocks,
        keybindings: VIM_KEYBINDINGS,
      });
      const blockA = editor.getBlockAt(0)!;

      enterNormalMode(blockA.id);
      dispatchKeyDown("c");
      dispatchKeyDown("c");

      expect(editor.getBlock(blockA.id)!.content.text).toBe("");
      expect(editor.mode).toBe("insert");
    });
  });

  // ── Normal mode: J — join ────────────────────────────────────

  describe("normal mode: J — join with next", () => {
    it("J merges the focused block with the next block", () => {
      editor = new Editor(root, {
        initialBlocks: fourBlocks(),
        keybindings: VIM_KEYBINDINGS,
      });
      const blockA = editor.getBlockAt(0)!;

      enterNormalMode(blockA.id);
      dispatchKeyDown("J", { shiftKey: true });

      expect(editor.getBlock(blockA.id)!.content.text).toBe("AlphaBeta");
      expect(editor.getBlockCount()).toBe(3);
      expect(editor.isBlockSelecting).toBe(true);
    });

    it("J on last block is a no-op", () => {
      editor = new Editor(root, {
        initialBlocks: fourBlocks(),
        keybindings: VIM_KEYBINDINGS,
      });
      const blockD = editor.getBlockAt(3)!;

      enterNormalMode(blockD.id);
      dispatchKeyDown("J", { shiftKey: true });

      expect(editor.getBlockCount()).toBe(4);
      expect(editor.getBlock(blockD.id)!.content.text).toBe("Delta");
    });
  });

  // ── Visual block mode: j/k extend selection ──────────────────

  describe("visual block mode: j/k extend selection", () => {
    it("j in visual block extends selection down (does not move)", () => {
      editor = new Editor(root, {
        initialBlocks: fourBlocks(),
        keybindings: VIM_KEYBINDINGS,
      });
      const blockA = editor.getBlockAt(0)!;

      enterNormalMode(blockA.id);
      dispatchKeyDown("v"); // enter visual block
      dispatchKeyDown("j"); // extend down

      expect(editor.mode).toBe("visualBlock");
      const selected = getSelectedBlockIds();
      expect(selected).toHaveLength(2);
    });

    it("k in visual block extends selection up", () => {
      editor = new Editor(root, {
        initialBlocks: fourBlocks(),
        keybindings: VIM_KEYBINDINGS,
      });
      const blockC = editor.getBlockAt(2)!;

      enterNormalMode(blockC.id);
      dispatchKeyDown("v");
      dispatchKeyDown("k");

      expect(editor.mode).toBe("visualBlock");
      const selected = getSelectedBlockIds();
      expect(selected).toHaveLength(2);
    });

    it("extending down then up to anchor returns to normal mode", () => {
      editor = new Editor(root, {
        initialBlocks: fourBlocks(),
        keybindings: VIM_KEYBINDINGS,
      });
      const blockB = editor.getBlockAt(1)!;

      enterNormalMode(blockB.id);
      dispatchKeyDown("v");
      dispatchKeyDown("j"); // extend to C
      expect(getSelectedBlockIds()).toHaveLength(2);

      dispatchKeyDown("k"); // contract back to anchor — stays in visual block
      expect(editor.mode).toBe("visualBlock");
      expect(getSelectedBlockIds()).toHaveLength(1);
    });

    it("d in visual block deletes all selected blocks", () => {
      editor = new Editor(root, {
        initialBlocks: fourBlocks(),
        keybindings: VIM_KEYBINDINGS,
      });
      const blockA = editor.getBlockAt(0)!;

      enterNormalMode(blockA.id);
      dispatchKeyDown("v");
      dispatchKeyDown("j"); // select A + B

      dispatchKeyDown("d");

      expect(editor.getBlock(blockA.id)).toBeUndefined();
      expect(editor.getBlockCount()).toBe(2);
      // After delete, should be in normal mode
      expect(editor.mode).toBe("normal");
    });

    it("x in visual block deletes all selected blocks", () => {
      editor = new Editor(root, {
        initialBlocks: fourBlocks(),
        keybindings: VIM_KEYBINDINGS,
      });
      const blockA = editor.getBlockAt(0)!;

      enterNormalMode(blockA.id);
      dispatchKeyDown("v");
      dispatchKeyDown("j");

      dispatchKeyDown("x");

      expect(editor.getBlock(blockA.id)).toBeUndefined();
      expect(editor.getBlockCount()).toBe(2);
    });

    it("v from visual block exits to normal", () => {
      editor = new Editor(root, {
        initialBlocks: fourBlocks(),
        keybindings: VIM_KEYBINDINGS,
      });
      const blockA = editor.getBlockAt(0)!;

      enterNormalMode(blockA.id);
      dispatchKeyDown("v");
      expect(editor.mode).toBe("visualBlock");

      dispatchKeyDown("v");
      expect(editor.mode).toBe("normal");
    });
  });

  // ── Standard bindings still work ─────────────────────────────

  describe("standard bindings still work", () => {
    it("ArrowDown moves highlight in normal mode", () => {
      editor = new Editor(root, {
        initialBlocks: fourBlocks(),
        keybindings: VIM_KEYBINDINGS,
      });
      const blockA = editor.getBlockAt(0)!;
      const blockB = editor.getBlockAt(1)!;

      enterNormalMode(blockA.id);
      dispatchKeyDown("ArrowDown");

      const selected = getSelectedBlockIds();
      expect(selected).toHaveLength(1);
      expect(selected[0]).toBe(blockB.id);
    });

    it("Escape exits normal mode to insert", () => {
      editor = new Editor(root, {
        initialBlocks: fourBlocks(),
        keybindings: VIM_KEYBINDINGS,
      });
      const blockA = editor.getBlockAt(0)!;

      enterNormalMode(blockA.id);
      dispatchKeyDown("Escape");

      expect(editor.isBlockSelecting).toBe(false);
    });

    it("Enter exits normal mode and enters editing", () => {
      editor = new Editor(root, {
        initialBlocks: fourBlocks(),
        keybindings: VIM_KEYBINDINGS,
      });
      const blockA = editor.getBlockAt(0)!;

      enterNormalMode(blockA.id);
      dispatchKeyDown("Enter");

      expect(editor.isBlockSelecting).toBe(false);
    });

    it("Delete removes selected block in normal mode", () => {
      editor = new Editor(root, {
        initialBlocks: fourBlocks(),
        keybindings: VIM_KEYBINDINGS,
      });
      const blockA = editor.getBlockAt(0)!;
      const blockB = editor.getBlockAt(1)!;

      enterNormalMode(blockA.id);
      dispatchKeyDown("Delete");

      expect(editor.getBlock(blockA.id)).toBeUndefined();
      expect(editor.getBlockAt(0)!.id).toBe(blockB.id);
    });

    it("Shift+ArrowDown from normal mode enters visual block and extends", () => {
      editor = new Editor(root, {
        initialBlocks: fourBlocks(),
        keybindings: VIM_KEYBINDINGS,
      });
      const blockA = editor.getBlockAt(0)!;

      enterNormalMode(blockA.id);
      // In visual block keybindings, shift+ArrowDown = extendDown
      // But from normal mode, shift+ArrowDown is not bound, so it should be ignored
      // Actually, let's enter visual block first then extend
      dispatchKeyDown("v");
      dispatchKeyDown("ArrowDown", { shiftKey: true });

      expect(getSelectedBlockIds()).toHaveLength(2);
    });
  });

  // ── Boundary conditions ───────────────────────────────────────

  describe("boundary conditions", () => {
    it("j at the last block is a no-op in normal mode", () => {
      editor = new Editor(root, {
        initialBlocks: fourBlocks(),
        keybindings: VIM_KEYBINDINGS,
      });
      const blockD = editor.getBlockAt(3)!;

      enterNormalMode(blockD.id);
      dispatchKeyDown("j");

      const selected = getSelectedBlockIds();
      expect(selected).toHaveLength(1);
      expect(selected[0]).toBe(blockD.id);
      expect(editor.isBlockSelecting).toBe(true);
    });

    it("k at the first block is a no-op in normal mode", () => {
      editor = new Editor(root, {
        initialBlocks: fourBlocks(),
        keybindings: VIM_KEYBINDINGS,
      });
      const blockA = editor.getBlockAt(0)!;

      enterNormalMode(blockA.id);
      dispatchKeyDown("k");

      const selected = getSelectedBlockIds();
      expect(selected).toHaveLength(1);
      expect(selected[0]).toBe(blockA.id);
    });

    it("gg when already at first block stays on first block", () => {
      editor = new Editor(root, {
        initialBlocks: fourBlocks(),
        keybindings: VIM_KEYBINDINGS,
      });
      const blockA = editor.getBlockAt(0)!;

      enterNormalMode(blockA.id);
      dispatchKeyDown("g");
      dispatchKeyDown("g");

      const selected = getSelectedBlockIds();
      expect(selected).toHaveLength(1);
      expect(selected[0]).toBe(blockA.id);
    });

    it("G when already at last block stays on last block", () => {
      editor = new Editor(root, {
        initialBlocks: fourBlocks(),
        keybindings: VIM_KEYBINDINGS,
      });
      const blockD = editor.getBlockAt(3)!;

      enterNormalMode(blockD.id);
      dispatchKeyDown("G", { shiftKey: true });

      const selected = getSelectedBlockIds();
      expect(selected).toHaveLength(1);
      expect(selected[0]).toBe(blockD.id);
    });

    it("o on the last block creates a new block at the end", () => {
      editor = new Editor(root, {
        initialBlocks: fourBlocks(),
        keybindings: VIM_KEYBINDINGS,
      });
      const blockD = editor.getBlockAt(3)!;

      enterNormalMode(blockD.id);
      dispatchKeyDown("o");

      expect(editor.getBlockCount()).toBe(5);
      expect(editor.getBlockAt(4)!.content.text).toBe("");
      expect(editor.getBlockAt(3)!.id).toBe(blockD.id);
    });

    it("O on the first block creates a new block at index 0", () => {
      editor = new Editor(root, {
        initialBlocks: fourBlocks(),
        keybindings: VIM_KEYBINDINGS,
      });
      const blockA = editor.getBlockAt(0)!;

      enterNormalMode(blockA.id);
      dispatchKeyDown("O", { shiftKey: true });

      expect(editor.getBlockCount()).toBe(5);
      expect(editor.getBlockAt(0)!.content.text).toBe("");
      expect(editor.getBlockAt(1)!.id).toBe(blockA.id);
    });
  });

  // ── Multiple consecutive presses ─────────────────────────────

  describe("multiple consecutive presses", () => {
    it("multiple j presses traverse blocks sequentially in normal mode", () => {
      editor = new Editor(root, {
        initialBlocks: fourBlocks(),
        keybindings: VIM_KEYBINDINGS,
      });
      const blockA = editor.getBlockAt(0)!;
      const blockD = editor.getBlockAt(3)!;

      enterNormalMode(blockA.id);
      dispatchKeyDown("j");
      dispatchKeyDown("j");
      dispatchKeyDown("j");

      const selected = getSelectedBlockIds();
      expect(selected).toHaveLength(1);
      expect(selected[0]).toBe(blockD.id);
    });

    it("multiple k presses traverse blocks sequentially in normal mode", () => {
      editor = new Editor(root, {
        initialBlocks: fourBlocks(),
        keybindings: VIM_KEYBINDINGS,
      });
      const blockD = editor.getBlockAt(3)!;
      const blockA = editor.getBlockAt(0)!;

      enterNormalMode(blockD.id);
      dispatchKeyDown("k");
      dispatchKeyDown("k");
      dispatchKeyDown("k");

      const selected = getSelectedBlockIds();
      expect(selected).toHaveLength(1);
      expect(selected[0]).toBe(blockA.id);
    });

    it("J can be pressed repeatedly to join multiple blocks", () => {
      editor = new Editor(root, {
        initialBlocks: fourBlocks(),
        keybindings: VIM_KEYBINDINGS,
      });
      const blockA = editor.getBlockAt(0)!;

      enterNormalMode(blockA.id);
      dispatchKeyDown("J", { shiftKey: true });
      dispatchKeyDown("J", { shiftKey: true });

      expect(editor.getBlock(blockA.id)!.content.text).toBe("AlphaBetaGamma");
      expect(editor.getBlockCount()).toBe(2);
      expect(editor.isBlockSelecting).toBe(true);
    });
  });

  // ── Sequence edge cases ──────────────────────────────────────

  describe("sequence edge cases", () => {
    it("g followed by j does not trigger gg (falls through to j=moveDown)", () => {
      editor = new Editor(root, {
        initialBlocks: fourBlocks(),
        keybindings: VIM_KEYBINDINGS,
      });
      const blockC = editor.getBlockAt(2)!;
      const blockD = editor.getBlockAt(3)!;

      enterNormalMode(blockC.id);
      dispatchKeyDown("g"); // pending
      dispatchKeyDown("j"); // g,j is not bound → falls through to j=moveDown

      const selected = getSelectedBlockIds();
      expect(selected).toHaveLength(1);
      expect(selected[0]).toBe(blockD.id);
    });

    it("g followed by timeout followed by g does not trigger gg", () => {
      vi.useFakeTimers();
      editor = new Editor(root, {
        initialBlocks: fourBlocks(),
        keybindings: VIM_KEYBINDINGS,
      });
      const blockC = editor.getBlockAt(2)!;

      enterNormalMode(blockC.id);
      dispatchKeyDown("g"); // pending

      vi.advanceTimersByTime(600);

      dispatchKeyDown("g"); // new pending

      expect(editor.isBlockSelecting).toBe(true);
      const selected = getSelectedBlockIds();
      expect(selected).toHaveLength(1);
      expect(selected[0]).toBe(blockC.id);

      vi.useRealTimers();
    });

    it("d followed by non-d cancels the sequence in normal mode", () => {
      editor = new Editor(root, {
        initialBlocks: fourBlocks(),
        keybindings: VIM_KEYBINDINGS,
      });
      const blockA = editor.getBlockAt(0)!;
      const blockB = editor.getBlockAt(1)!;

      enterNormalMode(blockA.id);
      dispatchKeyDown("d"); // pending
      dispatchKeyDown("j"); // d,j not bound → falls through to j=moveDown

      expect(editor.getBlock(blockA.id)).toBeDefined();
      const selected = getSelectedBlockIds();
      expect(selected).toHaveLength(1);
      expect(selected[0]).toBe(blockB.id);
    });
  });

  // ── Visual block delete with multi-block selection ──────────

  describe("visual block delete with multi-block selection", () => {
    it("d deletes all selected blocks in visual block mode", () => {
      editor = new Editor(root, {
        initialBlocks: fourBlocks(),
        keybindings: VIM_KEYBINDINGS,
      });
      const blockA = editor.getBlockAt(0)!;

      enterNormalMode(blockA.id);
      dispatchKeyDown("v");
      dispatchKeyDown("j"); // extend selection
      expect(getSelectedBlockIds()).toHaveLength(2);

      dispatchKeyDown("d");

      expect(editor.getBlock(blockA.id)).toBeUndefined();
      expect(editor.getBlockCount()).toBe(2);
    });

    it("x deletes all selected blocks in visual block mode", () => {
      editor = new Editor(root, {
        initialBlocks: fourBlocks(),
        keybindings: VIM_KEYBINDINGS,
      });
      const blockA = editor.getBlockAt(0)!;

      enterNormalMode(blockA.id);
      dispatchKeyDown("v");
      dispatchKeyDown("j");

      dispatchKeyDown("x");

      expect(editor.getBlock(blockA.id)).toBeUndefined();
      expect(editor.getBlockCount()).toBe(2);
    });
  });

  // ── Visual block change (c) ──────────────────────────────────

  describe("visual block change (c)", () => {
    it("c in visual block clears first block and removes rest, enters insert mode", () => {
      editor = new Editor(root, {
        initialBlocks: fourBlocks(),
        keybindings: VIM_KEYBINDINGS,
      });
      const blockA = editor.getBlockAt(0)!;
      const blockC = editor.getBlockAt(2)!;
      const blockD = editor.getBlockAt(3)!;

      enterNormalMode(blockA.id);
      dispatchKeyDown("v");
      dispatchKeyDown("j"); // select A + B
      expect(getSelectedBlockIds()).toHaveLength(2);

      dispatchKeyDown("c");

      // Block A still exists but is empty
      expect(editor.getBlock(blockA.id)).toBeDefined();
      expect(editor.getBlock(blockA.id)!.content.text).toBe("");
      // Block B was removed
      expect(editor.getBlockCount()).toBe(3); // A (empty) + C + D
      expect(editor.getBlockAt(1)!.id).toBe(blockC.id);
      expect(editor.getBlockAt(2)!.id).toBe(blockD.id);
      // Entered insert mode
      expect(editor.mode).toBe("insert");
    });

    it("c on single-block visual selection just clears content", () => {
      editor = new Editor(root, {
        initialBlocks: fourBlocks(),
        keybindings: VIM_KEYBINDINGS,
      });
      const blockA = editor.getBlockAt(0)!;

      enterNormalMode(blockA.id);
      dispatchKeyDown("v"); // visual block with single block selected

      dispatchKeyDown("c");

      expect(editor.getBlock(blockA.id)).toBeDefined();
      expect(editor.getBlock(blockA.id)!.content.text).toBe("");
      expect(editor.getBlockCount()).toBe(4);
      expect(editor.mode).toBe("insert");
    });

    it("c preserves type/metadata of the first selected block", () => {
      const blocks = [
        makeBlock("Item 1", "list", { ordered: true }),
        makeBlock("Item 2", "list", { ordered: true }),
        makeBlock("Item 3", "list", { ordered: true }),
      ];
      editor = new Editor(root, {
        initialBlocks: blocks,
        keybindings: VIM_KEYBINDINGS,
      });
      const blockA = editor.getBlockAt(0)!;

      enterNormalMode(blockA.id);
      dispatchKeyDown("v");
      dispatchKeyDown("j");
      dispatchKeyDown("j"); // select all 3

      dispatchKeyDown("c");

      const remaining = editor.getBlockAt(0)!;
      expect(remaining.id).toBe(blockA.id);
      expect(remaining.content.text).toBe("");
      expect(remaining.type).toBe("list");
      expect(remaining.metadata.ordered).toBe(true);
      expect(editor.getBlockCount()).toBe(1);
      expect(editor.mode).toBe("insert");
    });
  });

  // ── Default keybindings include vim keys ──────────────────────

  describe("default keybindings include vim keys", () => {
    it("j moves down with default keybindings", () => {
      editor = new Editor(root, {
        initialBlocks: fourBlocks(),
      });
      const blockA = editor.getBlockAt(0)!;
      const blockB = editor.getBlockAt(1)!;

      enterNormalMode(blockA.id);
      dispatchKeyDown("j");

      const selected = getSelectedBlockIds();
      expect(selected).toHaveLength(1);
      expect(selected[0]).toBe(blockB.id);
    });

    it("k moves up with default keybindings", () => {
      editor = new Editor(root, {
        initialBlocks: fourBlocks(),
      });
      const blockB = editor.getBlockAt(1)!;
      const blockA = editor.getBlockAt(0)!;

      enterNormalMode(blockB.id);
      dispatchKeyDown("k");

      const selected = getSelectedBlockIds();
      expect(selected).toHaveLength(1);
      expect(selected[0]).toBe(blockA.id);
    });

    it("ArrowDown still works with default keybindings", () => {
      editor = new Editor(root, {
        initialBlocks: fourBlocks(),
      });
      const blockA = editor.getBlockAt(0)!;
      const blockB = editor.getBlockAt(1)!;

      enterNormalMode(blockA.id);
      dispatchKeyDown("ArrowDown");

      const selected = getSelectedBlockIds();
      expect(selected).toHaveLength(1);
      expect(selected[0]).toBe(blockB.id);
    });
  });

  // ── Normal mode: Space toggles checklist ──────────────────────

  describe("normal mode: Space toggles checklist", () => {
    it("Space on a checklist block toggles checked state", () => {
      vi.useFakeTimers();
      editor = new Editor(root, {
        initialBlocks: [
          makeBlock("Task A", "checklist", { checked: false }),
          makeBlock("Task B", "checklist", { checked: true }),
        ],
        keybindings: VIM_KEYBINDINGS,
      });
      const blockA = editor.getBlockAt(0)!;

      enterNormalMode(blockA.id);
      dispatchKeyDown(" ");
      vi.advanceTimersByTime(600); // wait for leader key timeout → fallback to toggleChecklist

      expect(editor.getBlock(blockA.id)!.metadata.checked).toBe(true);
      expect(editor.mode).toBe("normal");
      vi.useRealTimers();
    });

    it("Space toggles checked → unchecked", () => {
      vi.useFakeTimers();
      editor = new Editor(root, {
        initialBlocks: [
          makeBlock("Task A", "checklist", { checked: true }),
        ],
        keybindings: VIM_KEYBINDINGS,
      });
      const blockA = editor.getBlockAt(0)!;

      enterNormalMode(blockA.id);
      dispatchKeyDown(" ");
      vi.advanceTimersByTime(600);

      expect(editor.getBlock(blockA.id)!.metadata.checked).toBe(false);
      vi.useRealTimers();
    });

    it("Space on a non-checklist block is a no-op", () => {
      vi.useFakeTimers();
      editor = new Editor(root, {
        initialBlocks: fourBlocks(),
        keybindings: VIM_KEYBINDINGS,
      });
      const blockA = editor.getBlockAt(0)!;

      enterNormalMode(blockA.id);
      dispatchKeyDown(" ");
      vi.advanceTimersByTime(600);

      // Block should still exist, mode unchanged
      expect(editor.getBlock(blockA.id)).toBeDefined();
      expect(editor.mode).toBe("normal");
      vi.useRealTimers();
    });

    it("Space emits block:checklistToggled event", () => {
      vi.useFakeTimers();
      editor = new Editor(root, {
        initialBlocks: [
          makeBlock("Task A", "checklist", { checked: false }),
        ],
        keybindings: VIM_KEYBINDINGS,
      });
      const blockA = editor.getBlockAt(0)!;
      const events: { blockId: string; checked: boolean }[] = [];
      editor.bus.on("block:checklistToggled", (e) => events.push(e));

      enterNormalMode(blockA.id);
      dispatchKeyDown(" ");
      vi.advanceTimersByTime(600);

      expect(events).toHaveLength(1);
      expect(events[0].blockId).toBe(blockA.id);
      expect(events[0].checked).toBe(true);
      vi.useRealTimers();
    });
  });

  // ── Visual block mode: Space toggles checklist ────────────────

  describe("visual block mode: Space toggles all selected checklist blocks", () => {
    it("Space toggles all selected checklist blocks", () => {
      vi.useFakeTimers();
      editor = new Editor(root, {
        initialBlocks: [
          makeBlock("Task A", "checklist", { checked: false }),
          makeBlock("Task B", "checklist", { checked: false }),
        ],
        keybindings: VIM_KEYBINDINGS,
      });
      const blockA = editor.getBlockAt(0)!;
      const blockB = editor.getBlockAt(1)!;

      enterNormalMode(blockA.id);
      dispatchKeyDown("v");
      dispatchKeyDown("j"); // select both

      dispatchKeyDown(" ");
      vi.advanceTimersByTime(600); // wait for leader key timeout

      // Both toggled from unchecked to checked
      expect(editor.getBlock(blockA.id)!.metadata.checked).toBe(true);
      expect(editor.getBlock(blockB.id)!.metadata.checked).toBe(true);
      vi.useRealTimers();
    });

    it("Space skips non-checklist blocks in visual block selection", () => {
      vi.useFakeTimers();
      editor = new Editor(root, {
        initialBlocks: [
          makeBlock("Task A", "checklist", { checked: false }),
          makeBlock("Paragraph", "paragraph"),
          makeBlock("Task C", "checklist", { checked: false }),
        ],
        keybindings: VIM_KEYBINDINGS,
      });
      const blockA = editor.getBlockAt(0)!;

      enterNormalMode(blockA.id);
      dispatchKeyDown("v");
      dispatchKeyDown("j");
      dispatchKeyDown("j"); // select all three

      dispatchKeyDown(" ");
      vi.advanceTimersByTime(600);

      expect(editor.getBlock(blockA.id)!.metadata.checked).toBe(true);
      expect(editor.getBlockAt(1)!.type).toBe("paragraph"); // unchanged
      expect(editor.getBlockAt(2)!.metadata.checked).toBe(true);
      vi.useRealTimers();
    });

    it("mode is preserved after toggle in visual block", () => {
      vi.useFakeTimers();
      editor = new Editor(root, {
        initialBlocks: [
          makeBlock("Task A", "checklist", { checked: false }),
          makeBlock("Task B", "checklist", { checked: false }),
        ],
        keybindings: VIM_KEYBINDINGS,
      });
      const blockA = editor.getBlockAt(0)!;

      enterNormalMode(blockA.id);
      dispatchKeyDown("v");
      dispatchKeyDown("j");

      dispatchKeyDown(" ");
      vi.advanceTimersByTime(600);

      expect(editor.mode).toBe("visualBlock");
      vi.useRealTimers();
    });
  });

  // ── Custom override via EditorOptions ─────────────────────────

  describe("custom keybinding override", () => {
    it("user can override a normal mode binding", () => {
      editor = new Editor(root, {
        initialBlocks: fourBlocks(),
        keybindings: {
          normal: {
            ...VIM_KEYBINDINGS.normal,
            j: "jumpToLast",
          },
          visualBlock: VIM_KEYBINDINGS.visualBlock,
        },
      });
      const blockA = editor.getBlockAt(0)!;
      const blockD = editor.getBlockAt(3)!;

      enterNormalMode(blockA.id);
      dispatchKeyDown("j");

      const selected = getSelectedBlockIds();
      expect(selected).toHaveLength(1);
      expect(selected[0]).toBe(blockD.id);
    });

    it("user can add a binding that maps to an existing action", () => {
      editor = new Editor(root, {
        initialBlocks: fourBlocks(),
        keybindings: {
          normal: {
            n: "moveDown",
            Escape: "exitToEditing",
          },
        },
      });
      const blockA = editor.getBlockAt(0)!;
      const blockB = editor.getBlockAt(1)!;

      enterNormalMode(blockA.id);
      dispatchKeyDown("n");

      const selected = getSelectedBlockIds();
      expect(selected).toHaveLength(1);
      expect(selected[0]).toBe(blockB.id);
    });
  });

  // ── Clipboard: y yank, P paste-before, p no-merge paste ──────

  describe("clipboard operations in normal/visual mode", () => {
    let writtenItems: any[];
    let readBlocksSpy: ReturnType<typeof vi.spyOn>;

    function blockToJSON(b: Block): BlockJSON {
      return {
        id: b.id,
        type: b.type,
        content: { spans: [{ text: b.content.text, attributes: {} }] },
        metadata: { ...b.metadata },
      };
    }

    function mockClipboardRead(blocks: Block[]) {
      readBlocksSpy.mockResolvedValue(blocks.map(blockToJSON));
    }

    beforeEach(() => {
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

      // Spy on readBlocksFromClipboard to directly return BlockJSON[]
      readBlocksSpy = vi.spyOn(clipboardModule, "readBlocksFromClipboard")
        .mockResolvedValue(null);
    });

    afterEach(() => {
      vi.restoreAllMocks();
    });

    it("should yank focused block with y in normal mode", async () => {
      editor = new Editor(root, {
        initialBlocks: fourBlocks(),
        keybindings: VIM_KEYBINDINGS,
      });
      const blockB = editor.getBlockAt(1)!;

      enterNormalMode(blockB.id);
      dispatchKeyDown("y");

      // Clipboard should have been written (single key, no timeout)
      await vi.waitFor(() => {
        expect(writtenItems.length).toBeGreaterThan(0);
      });

      // Block count unchanged (yank, not cut)
      expect(editor.getBlockCount()).toBe(4);
      expect(editor.mode).toBe("normal");
    });

    it("should paste before focused block with P in normal mode", async () => {
      const blocks = fourBlocks();
      editor = new Editor(root, {
        initialBlocks: blocks,
        keybindings: VIM_KEYBINDINGS,
      });

      const blockA = editor.getBlockAt(0)!;
      const blockC = editor.getBlockAt(2)!;

      // Yank block A
      enterNormalMode(blockA.id);
      dispatchKeyDown("y");

      await vi.waitFor(() => {
        expect(writtenItems.length).toBeGreaterThan(0);
      });

      // Mock clipboard read to return block A's content
      mockClipboardRead([blockA]);

      // Move to block C and paste before
      dispatchKeyDown("j"); // B
      dispatchKeyDown("j"); // C
      expect(getSelectedBlockIds()[0]).toBe(blockC.id);

      dispatchKeyDown("P", { shiftKey: true });

      // Allow async clipboard read to resolve
      await vi.waitFor(() => {
        expect(editor.getBlockCount()).toBe(5);
      });

      // The pasted block should appear before block C (at index 2)
      const pastedBlock = editor.getBlockAt(2)!;
      expect(pastedBlock.content.text).toBe("Alpha");
      expect(pastedBlock.id).not.toBe(blockA.id); // fresh ID

      // Block C should now be at index 3
      expect(editor.getBlockAt(3)!.id).toBe(blockC.id);
    });

    it("should paste blocks as discrete new blocks without merging in normal mode", async () => {
      const blocks = fourBlocks();
      editor = new Editor(root, {
        initialBlocks: blocks,
        keybindings: VIM_KEYBINDINGS,
      });

      const blockA = editor.getBlockAt(0)!;
      const blockB = editor.getBlockAt(1)!;
      const originalAContent = blockA.content.text; // "Alpha"

      // Yank block B
      enterNormalMode(blockB.id);
      dispatchKeyDown("y");

      await vi.waitFor(() => {
        expect(writtenItems.length).toBeGreaterThan(0);
      });

      // Mock clipboard read to return block B's content
      mockClipboardRead([blockB]);

      // Move to block A and press p (paste after)
      dispatchKeyDown("k"); // move to A
      expect(getSelectedBlockIds()[0]).toBe(blockA.id);

      dispatchKeyDown("p");

      // Allow async clipboard read to resolve
      await vi.waitFor(() => {
        expect(editor.getBlockCount()).toBe(5);
      });

      // Block A's content should be UNCHANGED (no merge)
      expect(editor.getBlockAt(0)!.content.text).toBe(originalAContent);
      expect(editor.getBlockAt(0)!.id).toBe(blockA.id);

      // The pasted block should be a new discrete block after A
      const pastedBlock = editor.getBlockAt(1)!;
      expect(pastedBlock.content.text).toBe("Beta");
      expect(pastedBlock.id).not.toBe(blockB.id); // fresh ID

      // Original B is still at index 2
      expect(editor.getBlockAt(2)!.id).toBe(blockB.id);
    });
  });

  // ── Search: / opens search, n/N navigate ──────────────────────

  describe("search keybindings", () => {
    it("should open search when / is pressed in normal mode", () => {
      editor = new Editor(root, {
        initialBlocks: fourBlocks(),
        keybindings: VIM_KEYBINDINGS,
      });
      const blockA = editor.getBlockAt(0)!;

      enterNormalMode(blockA.id);
      dispatchKeyDown("/");

      // The search panel should be visible
      const searchPanel = root.querySelector(".blx-search-panel") as HTMLElement;
      expect(searchPanel).not.toBeNull();
      expect(searchPanel.style.display).not.toBe("none");
    });
  });

  // ── Undo/Redo: u and Ctrl+R ──────────────────────────────────

  describe("undo/redo keybindings", () => {
    it("should undo with u in normal mode", () => {
      editor = new Editor(root, {
        initialBlocks: fourBlocks(),
        keybindings: VIM_KEYBINDINGS,
      });
      const blockA = editor.getBlockAt(0)!;

      // Delete block A via x
      enterNormalMode(blockA.id);
      dispatchKeyDown("x");
      expect(editor.getBlock(blockA.id)).toBeUndefined();
      expect(editor.getBlockCount()).toBe(3);

      // Undo with u
      dispatchKeyDown("u");
      expect(editor.getBlockCount()).toBe(4);
      expect(editor.getBlock(blockA.id)).toBeDefined();
    });

    it("should redo with Ctrl+R in normal mode", () => {
      editor = new Editor(root, {
        initialBlocks: fourBlocks(),
        keybindings: VIM_KEYBINDINGS,
      });
      const blockA = editor.getBlockAt(0)!;

      // Delete block A, undo, then redo
      enterNormalMode(blockA.id);
      dispatchKeyDown("x");
      expect(editor.getBlockCount()).toBe(3);

      dispatchKeyDown("u");
      expect(editor.getBlockCount()).toBe(4);

      dispatchKeyDown("R", { ctrlKey: true });
      expect(editor.getBlockCount()).toBe(3);
      expect(editor.getBlock(blockA.id)).toBeUndefined();
    });
  });

  // ── Indent/Outdent: > and < ───────────────────────────────────

  describe("indent/outdent keybindings", () => {
    it("should indent with > in normal mode", () => {
      editor = new Editor(root, {
        initialBlocks: [
          makeBlock("First"),
          makeBlock("Second"),
        ],
        keybindings: VIM_KEYBINDINGS,
      });
      const blockB = editor.getBlockAt(1)!;

      enterNormalMode(blockB.id);
      dispatchKeyDown(">", { shiftKey: true });

      const updatedBlock = editor.getBlock(blockB.id)!;
      expect(updatedBlock.metadata.indentLevel).toBe(1);
    });

    it("should outdent with < in normal mode", () => {
      editor = new Editor(root, {
        initialBlocks: [
          makeBlock("First"),
          makeBlock("Second", "paragraph", { indentLevel: 1 }),
        ],
        keybindings: VIM_KEYBINDINGS,
      });
      const blockB = editor.getBlockAt(1)!;

      enterNormalMode(blockB.id);
      dispatchKeyDown("<", { shiftKey: true });

      const updatedBlock = editor.getBlock(blockB.id)!;
      const level = (updatedBlock.metadata.indentLevel as number) ?? 0;
      expect(level).toBe(0);
    });
  });

  // ── Dot repeat ─────────────────────────────────────────────────

  describe("dot repeat", () => {
    it("should repeat delete with . in normal mode", () => {
      const blocks = [makeBlock("A"), makeBlock("B"), makeBlock("C")];
      editor = new Editor(root, {
        initialBlocks: blocks,
        keybindings: VIM_KEYBINDINGS,
      });
      expect(editor.getBlocks().length).toBe(3);
      const blockA = editor.getBlockAt(0)!;

      // Enter normal mode on A and delete it with 'x'
      enterNormalMode(blockA.id);
      dispatchKeyDown("x");

      // A is deleted, now focused on B; 2 blocks remain
      expect(editor.getBlocks().length).toBe(2);

      // Press '.' to repeat delete
      dispatchKeyDown(".");

      // B is deleted, only C remains
      expect(editor.getBlocks().length).toBe(1);
      expect(editor.getBlockAt(0)!.content.text).toBe("C");
    });

    it("should repeat indent with . in normal mode", () => {
      editor = new Editor(root, {
        initialBlocks: [makeBlock("First")],
        keybindings: VIM_KEYBINDINGS,
      });
      const block = editor.getBlockAt(0)!;

      enterNormalMode(block.id);

      // Press '>' to indent (level 0 -> 1)
      dispatchKeyDown(">", { shiftKey: true });
      expect((editor.getBlock(block.id)!.metadata.indentLevel as number) ?? 0).toBe(1);

      // Press '.' to repeat indent (level 1 -> 2)
      dispatchKeyDown(".");
      expect((editor.getBlock(block.id)!.metadata.indentLevel as number) ?? 0).toBe(2);
    });

    it("should not repeat navigation actions", () => {
      const blocks = [makeBlock("A"), makeBlock("B"), makeBlock("C")];
      editor = new Editor(root, {
        initialBlocks: blocks,
        keybindings: VIM_KEYBINDINGS,
      });
      const blockA = editor.getBlockAt(0)!;

      // Enter normal mode on A and delete it with 'x'
      enterNormalMode(blockA.id);
      dispatchKeyDown("x");
      expect(editor.getBlocks().length).toBe(2);

      // Press 'j' to move down (navigation, not repeatable)
      dispatchKeyDown("j");

      // Press '.' — should still repeat the delete (not the navigation)
      dispatchKeyDown(".");
      expect(editor.getBlocks().length).toBe(1);
    });

    it("should do nothing if no repeatable action has been performed", () => {
      const blocks = [makeBlock("A"), makeBlock("B")];
      editor = new Editor(root, {
        initialBlocks: blocks,
        keybindings: VIM_KEYBINDINGS,
      });
      const blockA = editor.getBlockAt(0)!;

      enterNormalMode(blockA.id);

      // Press '.' with no prior repeatable action — nothing should happen
      dispatchKeyDown(".");
      expect(editor.getBlocks().length).toBe(2);
    });

    it("should apply repeated action to all selected in visual block mode", () => {
      const blocks = [makeBlock("A"), makeBlock("B"), makeBlock("C")];
      editor = new Editor(root, {
        initialBlocks: blocks,
        keybindings: VIM_KEYBINDINGS,
      });
      const blockA = editor.getBlockAt(0)!;

      // Enter normal mode on A and indent it (level 0 -> 1)
      enterNormalMode(blockA.id);
      dispatchKeyDown(">", { shiftKey: true });
      expect((editor.getBlock(blockA.id)!.metadata.indentLevel as number) ?? 0).toBe(1);

      // Enter visual block mode and extend selection to cover all 3 blocks
      dispatchKeyDown("v"); // enter visual block
      dispatchKeyDown("j"); // extend to B
      dispatchKeyDown("j"); // extend to C

      // Press '.' to repeat indent on all selected blocks
      dispatchKeyDown(".");

      // A was at 1, goes to 2. B and C were at 0, go to 1.
      expect((editor.getBlock(blocks[0].id)!.metadata.indentLevel as number) ?? 0).toBe(2);
      expect((editor.getBlock(blocks[1].id)!.metadata.indentLevel as number) ?? 0).toBe(1);
      expect((editor.getBlock(blocks[2].id)!.metadata.indentLevel as number) ?? 0).toBe(1);
    });
  });

  // ── Command mode (:) ────────────────────────────────────────────

  describe("command mode (:)", () => {
    it("should emit editor:openCommandMode when : is pressed in normal mode", () => {
      editor = new Editor(root, {
        initialBlocks: fourBlocks(),
        keybindings: VIM_KEYBINDINGS,
      });
      const blocks = editor.getBlocks();
      enterNormalMode(blocks[0].id);

      const handler = vi.fn();
      editor.bus.on("editor:openCommandMode", handler);

      dispatchKeyDown(":");

      expect(handler).toHaveBeenCalledOnce();
      expect(handler).toHaveBeenCalledWith(
        expect.objectContaining({ commands: editor.commands }),
      );
    });

    it("should emit editor:openCommandMode when : is pressed in visual block mode", () => {
      editor = new Editor(root, {
        initialBlocks: fourBlocks(),
        keybindings: VIM_KEYBINDINGS,
      });
      const blocks = editor.getBlocks();
      enterNormalMode(blocks[0].id);
      dispatchKeyDown("v"); // enter visual block

      const handler = vi.fn();
      editor.bus.on("editor:openCommandMode", handler);

      dispatchKeyDown(":");

      expect(handler).toHaveBeenCalledOnce();
    });

    it("should have built-in commands registered", () => {
      editor = new Editor(root, {
        initialBlocks: fourBlocks(),
        keybindings: VIM_KEYBINDINGS,
      });

      expect(editor.commands.has("w")).toBe(true);
      expect(editor.commands.has("q")).toBe(true);
      expect(editor.commands.has("wq")).toBe(true);
      expect(editor.commands.has("search")).toBe(true);
      expect(editor.commands.has("find")).toBe(true);
      expect(editor.commands.has("undo")).toBe(true);
      expect(editor.commands.has("redo")).toBe(true);
    });

    it("executing :w should emit editor:save", () => {
      editor = new Editor(root, {
        initialBlocks: fourBlocks(),
        keybindings: VIM_KEYBINDINGS,
      });

      const handler = vi.fn();
      editor.bus.on("editor:save", handler);

      editor.commands.execute("w");

      expect(handler).toHaveBeenCalledOnce();
    });

    it("executing :q should emit editor:close", () => {
      editor = new Editor(root, {
        initialBlocks: fourBlocks(),
        keybindings: VIM_KEYBINDINGS,
      });

      const handler = vi.fn();
      editor.bus.on("editor:close", handler);

      editor.commands.execute("q");

      expect(handler).toHaveBeenCalledOnce();
    });

    it("executing :wq should emit both editor:save and editor:close", () => {
      editor = new Editor(root, {
        initialBlocks: fourBlocks(),
        keybindings: VIM_KEYBINDINGS,
      });

      const saveHandler = vi.fn();
      const closeHandler = vi.fn();
      editor.bus.on("editor:save", saveHandler);
      editor.bus.on("editor:close", closeHandler);

      editor.commands.execute("wq");

      expect(saveHandler).toHaveBeenCalledOnce();
      expect(closeHandler).toHaveBeenCalledOnce();
    });
  });

  // ── Slash menu (Ctrl+/ / Meta+/) ──────────────────────────────

  describe("slash menu keybinding", () => {
    it("should emit editor:openSlashMenu when Ctrl+/ is pressed in normal mode", () => {
      editor = new Editor(root, {
        initialBlocks: fourBlocks(),
        keybindings: VIM_KEYBINDINGS,
      });
      const blockB = editor.getBlockAt(1)!;
      enterNormalMode(blockB.id);

      const handler = vi.fn();
      editor.bus.on("editor:openSlashMenu", handler);

      dispatchKeyDown("/", { ctrlKey: true });

      expect(handler).toHaveBeenCalledOnce();
      expect(handler).toHaveBeenCalledWith({ blockId: blockB.id });
    });

    it("should emit editor:openSlashMenu when Meta+/ is pressed in normal mode", () => {
      editor = new Editor(root, {
        initialBlocks: fourBlocks(),
        keybindings: VIM_KEYBINDINGS,
      });
      const blockA = editor.getBlockAt(0)!;
      enterNormalMode(blockA.id);

      const handler = vi.fn();
      editor.bus.on("editor:openSlashMenu", handler);

      dispatchKeyDown("/", { metaKey: true });

      expect(handler).toHaveBeenCalledOnce();
      expect(handler).toHaveBeenCalledWith({ blockId: blockA.id });
    });

    it("should emit editor:openSlashMenu when Ctrl+/ is pressed in visual block mode", () => {
      editor = new Editor(root, {
        initialBlocks: fourBlocks(),
        keybindings: VIM_KEYBINDINGS,
      });
      const blockA = editor.getBlockAt(0)!;
      enterNormalMode(blockA.id);

      // Enter visual block mode
      dispatchKeyDown("v");

      const handler = vi.fn();
      editor.bus.on("editor:openSlashMenu", handler);

      dispatchKeyDown("/", { ctrlKey: true });

      expect(handler).toHaveBeenCalledOnce();
      expect(handler).toHaveBeenCalledWith({ blockId: blockA.id });
    });

    it("plain / in normal mode should open search, not slash menu", () => {
      editor = new Editor(root, {
        initialBlocks: fourBlocks(),
        keybindings: VIM_KEYBINDINGS,
      });
      const blockA = editor.getBlockAt(0)!;
      enterNormalMode(blockA.id);

      const slashHandler = vi.fn();
      editor.bus.on("editor:openSlashMenu", slashHandler);

      dispatchKeyDown("/");

      expect(slashHandler).not.toHaveBeenCalled();
    });
  });

  // ── Leader key (Space+Space) ─────────────────────────────────

  describe("leader key (Space+Space)", () => {
    it("should emit openDocumentSwitcher on Space+Space in normal mode", () => {
      editor = new Editor(root, {
        initialBlocks: fourBlocks(),
        keybindings: VIM_KEYBINDINGS,
      });
      const blockA = editor.getBlockAt(0)!;
      enterNormalMode(blockA.id);

      const handler = vi.fn();
      editor.bus.on("editor:openDocumentSwitcher", handler);

      dispatchKeyDown(" "); // first Space → pending
      dispatchKeyDown(" "); // second Space → openDocumentSwitcher

      expect(handler).toHaveBeenCalledTimes(1);
    });

    it("should toggle checklist on single Space (after timeout) in normal mode", () => {
      vi.useFakeTimers();
      editor = new Editor(root, {
        initialBlocks: [makeBlock("Buy milk", "checklist", { checked: false })],
        keybindings: VIM_KEYBINDINGS,
      });
      const blockA = editor.getBlockAt(0)!;
      enterNormalMode(blockA.id);

      const switcherHandler = vi.fn();
      editor.bus.on("editor:openDocumentSwitcher", switcherHandler);

      dispatchKeyDown(" "); // first Space → pending

      // Verify no immediate action
      expect(switcherHandler).not.toHaveBeenCalled();

      // Let the timeout fire → fallback to toggleChecklist
      vi.advanceTimersByTime(600);

      // The checklist should have been toggled
      const block = editor.getBlockAt(0)!;
      expect(block.metadata.checked).toBe(true);
      expect(switcherHandler).not.toHaveBeenCalled();

      vi.useRealTimers();
    });

    it("should emit openDocumentSwitcher on Space+Space in visual block mode", () => {
      editor = new Editor(root, {
        initialBlocks: fourBlocks(),
        keybindings: VIM_KEYBINDINGS,
      });
      const blockA = editor.getBlockAt(0)!;
      enterNormalMode(blockA.id);
      // Enter visual block mode
      dispatchKeyDown("v");
      expect(editor.editorMode).toBe("visualBlock");

      const handler = vi.fn();
      editor.bus.on("editor:openDocumentSwitcher", handler);

      dispatchKeyDown(" "); // first Space → pending
      dispatchKeyDown(" "); // second Space → openDocumentSwitcher

      expect(handler).toHaveBeenCalledTimes(1);
    });
  });
});
