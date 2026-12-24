import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { Editor } from "@/editor";
import { AttributedString } from "@/attributed-string";
import type { Block } from "@/types";

describe("Keyboard Movement (Feature #21)", () => {
  let root: HTMLElement;
  let editor: Editor;

  function makeBlock(text: string, type = "paragraph"): Block {
    return {
      id: `b-${Math.random().toString(36).slice(2, 8)}`,
      type,
      content: AttributedString.fromPlain(text),
      metadata: type === "paragraph" ? {} : { ordered: false },
    };
  }

  function threeBlocks() {
    return [
      makeBlock("Block A"),
      makeBlock("Block B"),
      makeBlock("Block C"),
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

  beforeEach(() => {
    root = document.createElement("div");
    document.body.appendChild(root);
    // jsdom doesn't implement scrollIntoView
    if (!HTMLElement.prototype.scrollIntoView) {
      HTMLElement.prototype.scrollIntoView = vi.fn();
    }
  });

  afterEach(() => {
    editor.destroy();
    root.remove();
  });

  // ── Escape to enter block-level selection ─────────────────────

  describe("Escape to enter block-level selection", () => {
    it("emits block:enterBlockSelect when Escape is pressed in a block", () => {
      editor = new Editor(root, { initialBlocks: threeBlocks() });
      const handler = vi.fn();
      editor.bus.on("block:enterBlockSelect", handler);

      const block = editor.getBlockAt(1)!;
      // Simulate Escape on the block's contentEditable
      const ctrl = (editor as any).controllerMap.get(block.id)!;
      const event = new KeyboardEvent("keydown", {
        key: "Escape",
        bubbles: true,
        cancelable: true,
      });
      ctrl.contentEditable?.dispatchEvent(event);

      expect(handler).toHaveBeenCalledWith({ blockId: block.id });
    });

    it("enters block selection mode on block:enterBlockSelect event", () => {
      editor = new Editor(root, { initialBlocks: threeBlocks() });
      const block = editor.getBlockAt(1)!;

      editor.bus.emit("block:enterBlockSelect", { blockId: block.id });

      expect(editor.isBlockSelecting).toBe(true);
      // The block should have the selected CSS class
      const ctrl = (editor as any).controllerMap.get(block.id)!;
      expect(ctrl.container.classList.contains("blx-block-selected")).toBe(true);
    });

    it("closes emoji picker before entering block select", () => {
      editor = new Editor(root, { initialBlocks: threeBlocks() });
      const closeHandler = vi.fn();
      editor.bus.on("block:emojiClose", closeHandler);
      const enterBlockSelectHandler = vi.fn();
      editor.bus.on("block:enterBlockSelect", enterBlockSelectHandler);

      const block = editor.getBlockAt(0)!;
      const ctrl = (editor as any).controllerMap.get(block.id)!;

      // Set the internal emoji picker state directly (simulates an active emoji search)
      (ctrl as any).emojiColonOffset = 0;

      // Press Escape — should emit emojiClose before enterBlockSelect
      ctrl.contentEditable?.dispatchEvent(new KeyboardEvent("keydown", {
        key: "Escape",
        bubbles: true,
        cancelable: true,
      }));

      expect(closeHandler).toHaveBeenCalledWith({ blockId: block.id });
      expect(enterBlockSelectHandler).toHaveBeenCalled();
    });

    it("closes slash menu before entering block select", () => {
      editor = new Editor(root, { initialBlocks: threeBlocks() });
      const closeHandler = vi.fn();
      editor.bus.on("block:slashClose", closeHandler);
      const enterBlockSelectHandler = vi.fn();
      editor.bus.on("block:enterBlockSelect", enterBlockSelectHandler);

      const block = editor.getBlockAt(0)!;
      const ctrl = (editor as any).controllerMap.get(block.id)!;

      // Set the internal slash menu state directly (simulates an active slash menu)
      (ctrl as any).slashCommandOffset = 0;

      // Press Escape — should emit slashClose before enterBlockSelect
      ctrl.contentEditable?.dispatchEvent(new KeyboardEvent("keydown", {
        key: "Escape",
        bubbles: true,
        cancelable: true,
      }));

      expect(closeHandler).toHaveBeenCalledWith({ blockId: block.id });
      expect(enterBlockSelectHandler).toHaveBeenCalled();
    });
  });

  // ── Arrow navigation in block selection mode ──────────────────

  describe("Arrow navigation in block selection mode", () => {
    it("ArrowDown moves highlight to the next block", () => {
      editor = new Editor(root, { initialBlocks: threeBlocks() });
      const blockA = editor.getBlockAt(0)!;
      const blockB = editor.getBlockAt(1)!;

      // Enter block selection on block A
      editor.bus.emit("block:enterBlockSelect", { blockId: blockA.id });
      expect(editor.isBlockSelecting).toBe(true);

      // Press ArrowDown
      dispatchKeyDown("ArrowDown");

      // Now block B should be highlighted, block A should not
      const ctrlA = (editor as any).controllerMap.get(blockA.id)!;
      const ctrlB = (editor as any).controllerMap.get(blockB.id)!;
      expect(ctrlA.container.classList.contains("blx-block-selected")).toBe(false);
      expect(ctrlB.container.classList.contains("blx-block-selected")).toBe(true);
    });

    it("ArrowUp moves highlight to the previous block", () => {
      editor = new Editor(root, { initialBlocks: threeBlocks() });
      const blockA = editor.getBlockAt(0)!;
      const blockB = editor.getBlockAt(1)!;

      // Enter block selection on block B
      editor.bus.emit("block:enterBlockSelect", { blockId: blockB.id });

      // Press ArrowUp
      dispatchKeyDown("ArrowUp");

      const ctrlA = (editor as any).controllerMap.get(blockA.id)!;
      const ctrlB = (editor as any).controllerMap.get(blockB.id)!;
      expect(ctrlA.container.classList.contains("blx-block-selected")).toBe(true);
      expect(ctrlB.container.classList.contains("blx-block-selected")).toBe(false);
    });

    it("ArrowDown does nothing at the last block", () => {
      editor = new Editor(root, { initialBlocks: threeBlocks() });
      const blockC = editor.getBlockAt(2)!;

      editor.bus.emit("block:enterBlockSelect", { blockId: blockC.id });

      // Press ArrowDown — should stay on block C
      dispatchKeyDown("ArrowDown");

      const ctrlC = (editor as any).controllerMap.get(blockC.id)!;
      expect(ctrlC.container.classList.contains("blx-block-selected")).toBe(true);
      expect(editor.isBlockSelecting).toBe(true);
    });

    it("ArrowUp does nothing at the first block", () => {
      editor = new Editor(root, { initialBlocks: threeBlocks() });
      const blockA = editor.getBlockAt(0)!;

      editor.bus.emit("block:enterBlockSelect", { blockId: blockA.id });

      // Press ArrowUp — should stay on block A
      dispatchKeyDown("ArrowUp");

      const ctrlA = (editor as any).controllerMap.get(blockA.id)!;
      expect(ctrlA.container.classList.contains("blx-block-selected")).toBe(true);
      expect(editor.isBlockSelecting).toBe(true);
    });
  });

  // ── Enter to exit block selection ─────────────────────────────

  describe("Enter exits block selection and focuses block", () => {
    it("Enter on single selected block exits selection and focuses the block", () => {
      editor = new Editor(root, { initialBlocks: threeBlocks() });
      const blockB = editor.getBlockAt(1)!;

      editor.bus.emit("block:enterBlockSelect", { blockId: blockB.id });
      expect(editor.isBlockSelecting).toBe(true);

      dispatchKeyDown("Enter");

      expect(editor.isBlockSelecting).toBe(false);
      // No block should have the selected CSS class
      const ctrlB = (editor as any).controllerMap.get(blockB.id)!;
      expect(ctrlB.container.classList.contains("blx-block-selected")).toBe(false);
    });
  });

  // ── Home/End in block selection mode ──────────────────────────

  describe("Home/End navigation", () => {
    it("Home jumps to the first block", () => {
      editor = new Editor(root, { initialBlocks: threeBlocks() });
      const blockC = editor.getBlockAt(2)!;
      const blockA = editor.getBlockAt(0)!;

      editor.bus.emit("block:enterBlockSelect", { blockId: blockC.id });

      dispatchKeyDown("Home");

      const ctrlA = (editor as any).controllerMap.get(blockA.id)!;
      const ctrlC = (editor as any).controllerMap.get(blockC.id)!;
      expect(ctrlA.container.classList.contains("blx-block-selected")).toBe(true);
      expect(ctrlC.container.classList.contains("blx-block-selected")).toBe(false);
    });

    it("End jumps to the last block", () => {
      editor = new Editor(root, { initialBlocks: threeBlocks() });
      const blockA = editor.getBlockAt(0)!;
      const blockC = editor.getBlockAt(2)!;

      editor.bus.emit("block:enterBlockSelect", { blockId: blockA.id });

      dispatchKeyDown("End");

      const ctrlA = (editor as any).controllerMap.get(blockA.id)!;
      const ctrlC = (editor as any).controllerMap.get(blockC.id)!;
      expect(ctrlC.container.classList.contains("blx-block-selected")).toBe(true);
      expect(ctrlA.container.classList.contains("blx-block-selected")).toBe(false);
    });
  });

  // ── Shift+Home/End for extended selection ─────────────────────

  describe("Shift+Home/End extends selection", () => {
    it("Shift+Home extends selection from middle to first block", () => {
      editor = new Editor(root, { initialBlocks: threeBlocks() });
      const blockB = editor.getBlockAt(1)!;
      const blockA = editor.getBlockAt(0)!;

      editor.bus.emit("block:enterBlockSelect", { blockId: blockB.id });

      dispatchKeyDown("Home", { shiftKey: true });

      // All blocks from A to B should be selected
      const ctrlA = (editor as any).controllerMap.get(blockA.id)!;
      const ctrlB = (editor as any).controllerMap.get(blockB.id)!;
      expect(ctrlA.container.classList.contains("blx-block-selected")).toBe(true);
      expect(ctrlB.container.classList.contains("blx-block-selected")).toBe(true);
    });

    it("Shift+End extends selection from middle to last block", () => {
      editor = new Editor(root, { initialBlocks: threeBlocks() });
      const blockB = editor.getBlockAt(1)!;
      const blockC = editor.getBlockAt(2)!;

      editor.bus.emit("block:enterBlockSelect", { blockId: blockB.id });

      dispatchKeyDown("End", { shiftKey: true });

      // All blocks from B to C should be selected
      const ctrlB = (editor as any).controllerMap.get(blockB.id)!;
      const ctrlC = (editor as any).controllerMap.get(blockC.id)!;
      expect(ctrlB.container.classList.contains("blx-block-selected")).toBe(true);
      expect(ctrlC.container.classList.contains("blx-block-selected")).toBe(true);
    });
  });

  // ── Escape exits block selection ──────────────────────────────

  describe("Escape exits block selection", () => {
    it("Escape exits block selection mode", () => {
      editor = new Editor(root, { initialBlocks: threeBlocks() });
      const blockB = editor.getBlockAt(1)!;

      editor.bus.emit("block:enterBlockSelect", { blockId: blockB.id });
      expect(editor.isBlockSelecting).toBe(true);

      dispatchKeyDown("Escape");

      expect(editor.isBlockSelecting).toBe(false);
    });
  });

  // ── Block reordering (Alt+Arrow) ──────────────────────────────

  describe("Block reordering with Alt+Arrow", () => {
    it("emits block:moveDown on Alt+ArrowDown in a block", () => {
      editor = new Editor(root, { initialBlocks: threeBlocks() });
      const handler = vi.fn();
      editor.bus.on("block:moveDown", handler);

      const block = editor.getBlockAt(0)!;
      const ctrl = (editor as any).controllerMap.get(block.id)!;
      ctrl.contentEditable?.dispatchEvent(new KeyboardEvent("keydown", {
        key: "ArrowDown",
        altKey: true,
        bubbles: true,
        cancelable: true,
      }));

      expect(handler).toHaveBeenCalledWith({ blockId: block.id });
    });

    it("emits block:moveUp on Alt+ArrowUp in a block", () => {
      editor = new Editor(root, { initialBlocks: threeBlocks() });
      const handler = vi.fn();
      editor.bus.on("block:moveUp", handler);

      const block = editor.getBlockAt(1)!;
      const ctrl = (editor as any).controllerMap.get(block.id)!;
      ctrl.contentEditable?.dispatchEvent(new KeyboardEvent("keydown", {
        key: "ArrowUp",
        altKey: true,
        bubbles: true,
        cancelable: true,
      }));

      expect(handler).toHaveBeenCalledWith({ blockId: block.id });
    });

    it("moves a block down when Alt+ArrowDown is emitted", () => {
      editor = new Editor(root, { initialBlocks: threeBlocks() });
      const blockA = editor.getBlockAt(0)!;
      const blockB = editor.getBlockAt(1)!;

      editor.bus.emit("block:moveDown", { blockId: blockA.id });

      // Block A should now be at index 1
      expect(editor.getBlockAt(0)!.id).toBe(blockB.id);
      expect(editor.getBlockAt(1)!.id).toBe(blockA.id);
    });

    it("moves a block up when Alt+ArrowUp is emitted", () => {
      editor = new Editor(root, { initialBlocks: threeBlocks() });
      const blockA = editor.getBlockAt(0)!;
      const blockB = editor.getBlockAt(1)!;

      editor.bus.emit("block:moveUp", { blockId: blockB.id });

      // Block B should now be at index 0
      expect(editor.getBlockAt(0)!.id).toBe(blockB.id);
      expect(editor.getBlockAt(1)!.id).toBe(blockA.id);
    });

    it("does not move the first block up", () => {
      editor = new Editor(root, { initialBlocks: threeBlocks() });
      const blockA = editor.getBlockAt(0)!;

      editor.bus.emit("block:moveUp", { blockId: blockA.id });

      // Block A should still be at index 0
      expect(editor.getBlockAt(0)!.id).toBe(blockA.id);
    });

    it("does not move the last block down", () => {
      editor = new Editor(root, { initialBlocks: threeBlocks() });
      const blockC = editor.getBlockAt(2)!;

      editor.bus.emit("block:moveDown", { blockId: blockC.id });

      // Block C should still be at index 2
      expect(editor.getBlockAt(2)!.id).toBe(blockC.id);
    });

    it("Alt+Arrow moves selected blocks in block selection mode", () => {
      editor = new Editor(root, { initialBlocks: threeBlocks() });
      const blockA = editor.getBlockAt(0)!;
      const blockB = editor.getBlockAt(1)!;
      const blockC = editor.getBlockAt(2)!;

      // Enter block selection on A, extend to B
      editor.bus.emit("block:enterBlockSelect", { blockId: blockA.id });
      dispatchKeyDown("ArrowDown", { shiftKey: true });

      // Alt+ArrowDown should move A and B below C
      dispatchKeyDown("ArrowDown", { altKey: true });

      expect(editor.getBlockAt(0)!.id).toBe(blockC.id);
      expect(editor.getBlockAt(1)!.id).toBe(blockA.id);
      expect(editor.getBlockAt(2)!.id).toBe(blockB.id);
    });
  });

  // ── Non-text block reordering (Alt+Arrow on image, hr, youtube) ──

  describe("Non-text block reordering with Alt+Arrow", () => {
    function makeImageBlock(): Block {
      return {
        id: `b-${Math.random().toString(36).slice(2, 8)}`,
        type: "image",
        content: AttributedString.empty(),
        metadata: { src: "https://example.com/img.png" },
      };
    }

    it("Alt+ArrowDown moves a focused image block down", () => {
      const blocks = [makeImageBlock(), makeBlock("Text below")];
      editor = new Editor(root, { initialBlocks: blocks });
      const imgBlock = editor.getBlockAt(0)!;
      const textBlock = editor.getBlockAt(1)!;

      // Focus the image block (non-text focus)
      (editor as any).focusNonTextBlock(imgBlock.id);

      // Alt+ArrowDown via document (capture handler)
      const event = new KeyboardEvent("keydown", {
        key: "ArrowDown",
        altKey: true,
        bubbles: true,
        cancelable: true,
      });
      document.dispatchEvent(event);

      expect(editor.getBlockAt(0)!.id).toBe(textBlock.id);
      expect(editor.getBlockAt(1)!.id).toBe(imgBlock.id);
    });

    it("Alt+ArrowUp moves a focused image block up", () => {
      const blocks = [makeBlock("Text above"), makeImageBlock()];
      editor = new Editor(root, { initialBlocks: blocks });
      const textBlock = editor.getBlockAt(0)!;
      const imgBlock = editor.getBlockAt(1)!;

      (editor as any).focusNonTextBlock(imgBlock.id);

      const event = new KeyboardEvent("keydown", {
        key: "ArrowUp",
        altKey: true,
        bubbles: true,
        cancelable: true,
      });
      document.dispatchEvent(event);

      expect(editor.getBlockAt(0)!.id).toBe(imgBlock.id);
      expect(editor.getBlockAt(1)!.id).toBe(textBlock.id);
    });

    it("Alt+ArrowUp does nothing when image is first block", () => {
      const blocks = [makeImageBlock(), makeBlock("Text below")];
      editor = new Editor(root, { initialBlocks: blocks });
      const imgBlock = editor.getBlockAt(0)!;

      (editor as any).focusNonTextBlock(imgBlock.id);

      const event = new KeyboardEvent("keydown", {
        key: "ArrowUp",
        altKey: true,
        bubbles: true,
        cancelable: true,
      });
      document.dispatchEvent(event);

      expect(editor.getBlockAt(0)!.id).toBe(imgBlock.id);
    });

    it("Alt+ArrowDown does nothing when image is last block", () => {
      const blocks = [makeBlock("Text above"), makeImageBlock()];
      editor = new Editor(root, { initialBlocks: blocks });
      const imgBlock = editor.getBlockAt(1)!;

      (editor as any).focusNonTextBlock(imgBlock.id);

      const event = new KeyboardEvent("keydown", {
        key: "ArrowDown",
        altKey: true,
        bubbles: true,
        cancelable: true,
      });
      document.dispatchEvent(event);

      expect(editor.getBlockAt(1)!.id).toBe(imgBlock.id);
    });

    it("plain Arrow keys still navigate away from image (not move)", () => {
      const blocks = [makeImageBlock(), makeBlock("Text below")];
      editor = new Editor(root, { initialBlocks: blocks });
      const imgBlock = editor.getBlockAt(0)!;

      (editor as any).focusNonTextBlock(imgBlock.id);

      // Plain ArrowDown (no Alt) should navigate, not reorder
      const event = new KeyboardEvent("keydown", {
        key: "ArrowDown",
        bubbles: true,
        cancelable: true,
      });
      document.dispatchEvent(event);

      // Image should still be at index 0 (navigated away, not moved)
      expect(editor.getBlockAt(0)!.id).toBe(imgBlock.id);
    });
  });

  // ── Non-text block click-to-focus and ArrowDown at end ────────

  describe("Non-text block click-to-focus and ArrowDown at end", () => {
    function makeImageBlock(): Block {
      return {
        id: `b-${Math.random().toString(36).slice(2, 8)}`,
        type: "image",
        content: AttributedString.empty(),
        metadata: { src: "https://example.com/img.png" },
      };
    }

    it("clicking on a non-text block focuses it", () => {
      const blocks = [makeBlock("Text above"), makeImageBlock()];
      editor = new Editor(root, { initialBlocks: blocks });
      const imgBlock = editor.getBlockAt(1)!;
      const imgCtrl = (editor as any).controllerMap.get(imgBlock.id);

      // Simulate mousedown on the image block's container
      const mouseEvent = new MouseEvent("mousedown", {
        bubbles: true,
        cancelable: true,
      });
      imgCtrl.container.dispatchEvent(mouseEvent);

      // The block should now have the focused class
      expect(imgCtrl.container.classList.contains("blx-block-focused")).toBe(true);
      // And the nonTextKeyHandler should be installed (focusedNonTextBlockId set)
      expect((editor as any).focusedNonTextBlockId).toBe(imgBlock.id);
    });

    it("ArrowDown on last non-text block creates a new paragraph below", () => {
      const blocks = [makeBlock("Text above"), makeImageBlock()];
      editor = new Editor(root, { initialBlocks: blocks });
      const imgBlock = editor.getBlockAt(1)!;

      // Focus the image (non-text focus)
      (editor as any).focusNonTextBlock(imgBlock.id);

      // ArrowDown should create a new paragraph since image is last block
      const event = new KeyboardEvent("keydown", {
        key: "ArrowDown",
        bubbles: true,
        cancelable: true,
      });
      document.dispatchEvent(event);

      // Should now have 3 blocks: text, image, new paragraph
      expect(editor.getBlockCount()).toBe(3);
      expect(editor.getBlockAt(2)!.type).toBe("paragraph");
    });

    it("ArrowRight on last non-text block creates a new paragraph below", () => {
      const blocks = [makeImageBlock()];
      editor = new Editor(root, { initialBlocks: blocks });
      const imgBlock = editor.getBlockAt(0)!;

      (editor as any).focusNonTextBlock(imgBlock.id);

      const event = new KeyboardEvent("keydown", {
        key: "ArrowRight",
        bubbles: true,
        cancelable: true,
      });
      document.dispatchEvent(event);

      expect(editor.getBlockCount()).toBe(2);
      expect(editor.getBlockAt(1)!.type).toBe("paragraph");
    });

    it("ArrowDown on non-text block with blocks below navigates to next block (no new paragraph created)", () => {
      const blocks = [makeImageBlock(), makeBlock("Text below")];
      editor = new Editor(root, { initialBlocks: blocks });
      const imgBlock = editor.getBlockAt(0)!;

      (editor as any).focusNonTextBlock(imgBlock.id);

      const event = new KeyboardEvent("keydown", {
        key: "ArrowDown",
        bubbles: true,
        cancelable: true,
      });
      document.dispatchEvent(event);

      // Should NOT create a new block — just navigate
      expect(editor.getBlockCount()).toBe(2);
    });
  });

  // ── Delete/Backspace in block selection ────────────────────────

  describe("Delete/Backspace in block selection", () => {
    it("Delete removes selected blocks and selects the block after", () => {
      editor = new Editor(root, { initialBlocks: threeBlocks() });
      const blockA = editor.getBlockAt(0)!;
      const blockC = editor.getBlockAt(2)!;

      // Select A and B
      editor.bus.emit("block:enterBlockSelect", { blockId: blockA.id });
      dispatchKeyDown("ArrowDown", { shiftKey: true });

      dispatchKeyDown("Delete");

      // Only block C should remain
      expect(editor.getBlocks()).toHaveLength(1);
      expect(editor.getBlockAt(0)!.id).toBe(blockC.id);
      // Should still be in block selection on block C
      expect(editor.isBlockSelecting).toBe(true);
    });

    it("Backspace removes single selected block and selects block after", () => {
      editor = new Editor(root, { initialBlocks: threeBlocks() });
      const blockA = editor.getBlockAt(0)!;
      const blockB = editor.getBlockAt(1)!;

      // Select only A
      editor.bus.emit("block:enterBlockSelect", { blockId: blockA.id });

      dispatchKeyDown("Backspace");

      // Blocks B and C remain, B is first
      expect(editor.getBlocks()).toHaveLength(2);
      expect(editor.getBlockAt(0)!.id).toBe(blockB.id);
      expect(editor.isBlockSelecting).toBe(true);
    });

    it("Delete selects block above when no block follows", () => {
      editor = new Editor(root, { initialBlocks: threeBlocks() });
      const blockB = editor.getBlockAt(1)!;
      const blockC = editor.getBlockAt(2)!;

      // Select the last block (C)
      editor.bus.emit("block:enterBlockSelect", { blockId: blockC.id });

      dispatchKeyDown("Delete");

      // Blocks A and B remain
      expect(editor.getBlocks()).toHaveLength(2);
      expect(editor.isBlockSelecting).toBe(true);
      expect(editor.getBlockAt(0)!.content.text).toBe("Block A");
      expect(editor.getBlockAt(1)!.content.text).toBe("Block B");
    });

    it("Delete creates empty paragraph when all blocks are deleted", () => {
      editor = new Editor(root, {
        initialBlocks: [makeBlock("Only block")],
      });
      const block = editor.getBlockAt(0)!;

      editor.bus.emit("block:enterBlockSelect", { blockId: block.id });
      dispatchKeyDown("Delete");

      // A new empty paragraph should have been created
      expect(editor.getBlocks()).toHaveLength(1);
      expect(editor.getBlockAt(0)!.content.text).toBe("");
      expect(editor.getBlockAt(0)!.type).toBe("paragraph");
      expect(editor.isBlockSelecting).toBe(true);
    });

    it("Delete removes all selected blocks when entire document is selected", () => {
      editor = new Editor(root, { initialBlocks: threeBlocks() });
      const blockA = editor.getBlockAt(0)!;

      // Select all blocks: A, extend to B, extend to C
      editor.bus.emit("block:enterBlockSelect", { blockId: blockA.id });
      dispatchKeyDown("ArrowDown", { shiftKey: true });
      dispatchKeyDown("ArrowDown", { shiftKey: true });

      dispatchKeyDown("Delete");

      // All removed, new empty paragraph created
      expect(editor.getBlocks()).toHaveLength(1);
      expect(editor.getBlockAt(0)!.content.text).toBe("");
      expect(editor.getBlockAt(0)!.type).toBe("paragraph");
    });
  });

  // ── Shift+Arrow extends selection in block mode ───────────────

  describe("Shift+Arrow extends selection in block mode", () => {
    it("Shift+ArrowDown extends block selection downward", () => {
      editor = new Editor(root, { initialBlocks: threeBlocks() });
      const blockA = editor.getBlockAt(0)!;
      const blockB = editor.getBlockAt(1)!;

      editor.bus.emit("block:enterBlockSelect", { blockId: blockA.id });

      dispatchKeyDown("ArrowDown", { shiftKey: true });

      const ctrlA = (editor as any).controllerMap.get(blockA.id)!;
      const ctrlB = (editor as any).controllerMap.get(blockB.id)!;
      expect(ctrlA.container.classList.contains("blx-block-selected")).toBe(true);
      expect(ctrlB.container.classList.contains("blx-block-selected")).toBe(true);
    });
  });

  // ── Tab/Shift+Tab indent/outdent in block selection mode ──────

  describe("Tab/Shift+Tab indent/outdent in block selection mode", () => {
    it("Tab indents all selected blocks", () => {
      const blocks = [
        makeBlock("Item A", "list"),
        makeBlock("Item B", "list"),
        makeBlock("Item C", "list"),
      ];
      editor = new Editor(root, { initialBlocks: blocks });
      const blockA = editor.getBlockAt(0)!;
      const blockB = editor.getBlockAt(1)!;
      const blockC = editor.getBlockAt(2)!;

      // Enter block selection on A, extend to B
      editor.bus.emit("block:enterBlockSelect", { blockId: blockA.id });
      dispatchKeyDown("ArrowDown", { shiftKey: true });

      // Tab should indent both selected blocks
      dispatchKeyDown("Tab");

      // A and B should be indented, C should not
      expect(editor.getBlock(blockA.id)!.metadata.indentLevel).toBe(1);
      expect(editor.getBlock(blockB.id)!.metadata.indentLevel).toBe(1);
      expect(editor.getBlock(blockC.id)!.metadata.indentLevel ?? 0).toBe(0);

      // Should remain in block selection mode
      expect(editor.isBlockSelecting).toBe(true);
    });

    it("Shift+Tab outdents all selected blocks", () => {
      const blocks = [
        { ...makeBlock("Item A", "list"), metadata: { ordered: false, indentLevel: 1 } },
        { ...makeBlock("Item B", "list"), metadata: { ordered: false, indentLevel: 1 } },
        makeBlock("Item C", "list"),
      ];
      editor = new Editor(root, { initialBlocks: blocks });
      const blockA = editor.getBlockAt(0)!;
      const blockB = editor.getBlockAt(1)!;

      // Enter block selection on A, extend to B
      editor.bus.emit("block:enterBlockSelect", { blockId: blockA.id });
      dispatchKeyDown("ArrowDown", { shiftKey: true });

      // Shift+Tab should outdent both selected blocks
      dispatchKeyDown("Tab", { shiftKey: true });

      expect(editor.getBlock(blockA.id)!.metadata.indentLevel).toBe(0);
      expect(editor.getBlock(blockB.id)!.metadata.indentLevel).toBe(0);

      // Should remain in block selection mode
      expect(editor.isBlockSelecting).toBe(true);
    });

    it("Tab on single selected block indents it", () => {
      const blocks = [
        makeBlock("Item A", "list"),
        makeBlock("Item B", "list"),
      ];
      editor = new Editor(root, { initialBlocks: blocks });
      const blockB = editor.getBlockAt(1)!;

      editor.bus.emit("block:enterBlockSelect", { blockId: blockB.id });

      dispatchKeyDown("Tab");

      expect(editor.getBlock(blockB.id)!.metadata.indentLevel).toBe(1);
      expect(editor.isBlockSelecting).toBe(true);
    });
  });

  // ── Mod+A select all toggle ──────────────────────────────────

  describe("Mod+A select all toggle", () => {
    it("selects all blocks when in normal mode", () => {
      editor = new Editor(root, { initialBlocks: threeBlocks() });
      const blockB = editor.getBlockAt(1)!;

      // Enter normal mode on block B
      editor.bus.emit("block:enterBlockSelect", { blockId: blockB.id });
      expect(editor.mode).toBe("normal");

      // Mod+A — format handler is on root, but the selectAllBlocks path
      // is triggered via handleFormatKeyDown on root
      const event = new KeyboardEvent("keydown", {
        key: "a",
        ctrlKey: true,
        bubbles: true,
        cancelable: true,
      });
      root.dispatchEvent(event);

      // Should be in visualBlock mode with all blocks selected
      expect(editor.mode).toBe("visualBlock");
    });

    it("selects all blocks when text is fully selected (second Mod+A)", () => {
      editor = new Editor(root, { initialBlocks: threeBlocks() });
      const blockA = editor.getBlockAt(0)!;

      // Simulate fully selected text in block A
      const ctrl = (editor as any).controllerMap.get(blockA.id)!;
      ctrl.focus(0);

      // Mock getControllerSelectionRange to return full selection
      vi.spyOn(editor as any, "getControllerSelectionRange").mockReturnValue({
        start: 0,
        end: blockA.content.length,
      });

      // Dispatch Mod+A on the editor root (where formatKeyHandler is attached)
      const event = new KeyboardEvent("keydown", {
        key: "a",
        ctrlKey: true,
        bubbles: true,
        cancelable: true,
      });
      root.dispatchEvent(event);

      expect(editor.mode).toBe("visualBlock");
    });

    it("lets browser handle first Mod+A when text is not fully selected", () => {
      editor = new Editor(root, { initialBlocks: threeBlocks() });
      const blockA = editor.getBlockAt(0)!;

      const ctrl = (editor as any).controllerMap.get(blockA.id)!;
      ctrl.focus(0);

      // Mock getControllerSelectionRange to return partial selection
      vi.spyOn(editor as any, "getControllerSelectionRange").mockReturnValue({
        start: 0,
        end: 3,
      });

      const event = new KeyboardEvent("keydown", {
        key: "a",
        ctrlKey: true,
        bubbles: true,
        cancelable: true,
      });
      root.dispatchEvent(event);

      // Should remain in insert mode — browser handles native select all
      expect(editor.mode).toBe("insert");
      expect(event.defaultPrevented).toBe(false);
    });

    it("selects all blocks from visualBlock mode", () => {
      editor = new Editor(root, { initialBlocks: threeBlocks() });
      const blockA = editor.getBlockAt(0)!;
      const blockB = editor.getBlockAt(1)!;

      // Enter visual block mode with partial selection
      editor.bus.emit("block:selectTo", { blockId: blockA.id, direction: "down" });
      expect(editor.mode).toBe("visualBlock");

      // Mod+A should extend to all blocks
      dispatchKeyDown("a", { ctrlKey: true });

      expect(editor.mode).toBe("visualBlock");
    });
  });

  // ── Mod+Home/End document navigation ───────────────────────────

  describe("Mod+Home/End document navigation", () => {
    it("jumps to first block on block:jumpToDocStart", () => {
      editor = new Editor(root, { initialBlocks: threeBlocks() });
      const blockC = editor.getBlockAt(2)!;

      editor.bus.emit("block:jumpToDocStart", { blockId: blockC.id });

      // First block should now have focus
      const firstBlock = editor.getBlockAt(0)!;
      const ctrl = (editor as any).controllerMap.get(firstBlock.id)!;
      expect(ctrl.contentEditable).toBe(document.activeElement);
    });

    it("jumps to last block on block:jumpToDocEnd", () => {
      editor = new Editor(root, { initialBlocks: threeBlocks() });
      const blockA = editor.getBlockAt(0)!;

      editor.bus.emit("block:jumpToDocEnd", { blockId: blockA.id });

      const lastBlock = editor.getBlockAt(2)!;
      const ctrl = (editor as any).controllerMap.get(lastBlock.id)!;
      expect(ctrl.contentEditable).toBe(document.activeElement);
    });

    it("enters visual block mode from current to first on block:selectToDocStart", () => {
      editor = new Editor(root, { initialBlocks: threeBlocks() });
      const blockC = editor.getBlockAt(2)!;

      editor.bus.emit("block:selectToDocStart", { blockId: blockC.id });

      expect(editor.mode).toBe("visualBlock");
    });

    it("enters visual block mode from current to last on block:selectToDocEnd", () => {
      editor = new Editor(root, { initialBlocks: threeBlocks() });
      const blockA = editor.getBlockAt(0)!;

      editor.bus.emit("block:selectToDocEnd", { blockId: blockA.id });

      expect(editor.mode).toBe("visualBlock");
    });

    it("records jumplist entry before document navigation", () => {
      editor = new Editor(root, { initialBlocks: threeBlocks() });
      const blockC = editor.getBlockAt(2)!;

      // Spy on recordJump to verify it's called by the event handler
      const spy = vi.spyOn(editor, "recordJump");

      editor.bus.emit("block:jumpToDocStart", { blockId: blockC.id });

      expect(spy).toHaveBeenCalled();
    });
  });

  // ── PageUp/PageDown ────────────────────────────────────────────

  describe("PageUp/PageDown navigation", () => {
    it("jumps focus up on block:pageUp", () => {
      const blocks = Array.from({ length: 20 }, (_, i) =>
        makeBlock(`Block ${i}`),
      );
      editor = new Editor(root, { initialBlocks: blocks });

      const lastBlock = editor.getBlockAt(19)!;
      editor.focusBlock(lastBlock.id, 0);

      editor.bus.emit("block:pageUp", { blockId: lastBlock.id });

      // Should have moved focus — exact block depends on viewport calculation,
      // but should no longer be on the last block
      const ctrl = (editor as any).controllerMap.get(lastBlock.id)!;
      expect(ctrl.contentEditable).not.toBe(document.activeElement);
    });

    it("jumps focus down on block:pageDown", () => {
      const blocks = Array.from({ length: 20 }, (_, i) =>
        makeBlock(`Block ${i}`),
      );
      editor = new Editor(root, { initialBlocks: blocks });

      const firstBlock = editor.getBlockAt(0)!;
      editor.focusBlock(firstBlock.id, 0);

      editor.bus.emit("block:pageDown", { blockId: firstBlock.id });

      const ctrl = (editor as any).controllerMap.get(firstBlock.id)!;
      expect(ctrl.contentEditable).not.toBe(document.activeElement);
    });

    it("records jumplist entry before page jump", () => {
      const blocks = Array.from({ length: 20 }, (_, i) =>
        makeBlock(`Block ${i}`),
      );
      editor = new Editor(root, { initialBlocks: blocks });

      const block10 = editor.getBlockAt(10)!;

      // Spy on recordJump to verify it's called by the page jump handler
      const spy = vi.spyOn(editor, "recordJump");

      editor.bus.emit("block:pageDown", { blockId: block10.id });

      expect(spy).toHaveBeenCalled();
    });

    it("clamps to first block on PageUp", () => {
      editor = new Editor(root, { initialBlocks: threeBlocks() });
      const blockB = editor.getBlockAt(1)!;

      editor.bus.emit("block:pageUp", { blockId: blockB.id });

      // Should focus first block
      const firstBlock = editor.getBlockAt(0)!;
      const ctrl = (editor as any).controllerMap.get(firstBlock.id)!;
      expect(ctrl.contentEditable).toBe(document.activeElement);
    });

    it("clamps to last block on PageDown", () => {
      editor = new Editor(root, { initialBlocks: threeBlocks() });
      const blockB = editor.getBlockAt(1)!;

      editor.bus.emit("block:pageDown", { blockId: blockB.id });

      // Should focus last block
      const lastBlock = editor.getBlockAt(2)!;
      const ctrl = (editor as any).controllerMap.get(lastBlock.id)!;
      expect(ctrl.contentEditable).toBe(document.activeElement);
    });
  });
});
