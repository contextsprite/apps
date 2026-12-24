import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { Editor } from "@/editor";
import { BlockController } from "@/block";
import { EventBus } from "@/event-bus";
import type { EditorEventMap } from "@/event-bus";
import { SelectionManager, isMultiBlockSelection } from "@/selection";
import { AttributedString } from "@/attributed-string";
import { paragraphPlugin } from "@/plugins";
import type { Block } from "@/types";

// ── BlockController: Shift+Arrow emitting block:selectTo ──────────

describe("BlockController — Shift+Arrow block selection", () => {
  let root: HTMLElement;
  let bus: EventBus<EditorEventMap>;

  function makeBlock(content = "", id = "block-1"): Block {
    return {
      id,
      type: "paragraph",
      content: content
        ? AttributedString.fromPlain(content)
        : AttributedString.empty(),
      metadata: {},
    };
  }

  beforeEach(() => {
    root = document.createElement("div");
    document.body.appendChild(root);
    bus = new EventBus<EditorEventMap>();
  });

  afterEach(() => {
    root.remove();
  });

  it("emits block:selectTo on Shift+ArrowDown at last line", () => {
    const ctrl = new BlockController(makeBlock("Hello"), paragraphPlugin, bus);
    ctrl.mount(root);

    vi.spyOn(ctrl, "isCaretOnLastLine").mockReturnValue(true);

    const handler = vi.fn();
    bus.on("block:selectTo", handler);

    const event = new KeyboardEvent("keydown", {
      key: "ArrowDown",
      shiftKey: true,
      cancelable: true,
    });
    ctrl.contentEditable!.dispatchEvent(event);

    expect(handler).toHaveBeenCalledOnce();
    expect(handler.mock.calls[0][0]).toEqual({
      blockId: "block-1",
      direction: "down",
    });
    expect(event.defaultPrevented).toBe(true);
  });

  it("emits block:selectTo on Shift+ArrowUp at first line", () => {
    const ctrl = new BlockController(makeBlock("Hello"), paragraphPlugin, bus);
    ctrl.mount(root);

    vi.spyOn(ctrl, "isCaretOnFirstLine").mockReturnValue(true);

    const handler = vi.fn();
    bus.on("block:selectTo", handler);

    const event = new KeyboardEvent("keydown", {
      key: "ArrowUp",
      shiftKey: true,
      cancelable: true,
    });
    ctrl.contentEditable!.dispatchEvent(event);

    expect(handler).toHaveBeenCalledOnce();
    expect(handler.mock.calls[0][0]).toEqual({
      blockId: "block-1",
      direction: "up",
    });
    expect(event.defaultPrevented).toBe(true);
  });

  it("does NOT emit block:selectTo when not on boundary line", () => {
    const ctrl = new BlockController(makeBlock("Hello world wrap"), paragraphPlugin, bus);
    ctrl.mount(root);

    vi.spyOn(ctrl, "isCaretOnLastLine").mockReturnValue(false);
    vi.spyOn(ctrl, "isCaretOnFirstLine").mockReturnValue(false);

    const selectHandler = vi.fn();
    const focusHandler = vi.fn();
    bus.on("block:selectTo", selectHandler);
    bus.on("block:focus", focusHandler);

    const downEvent = new KeyboardEvent("keydown", {
      key: "ArrowDown",
      shiftKey: true,
      cancelable: true,
    });
    ctrl.contentEditable!.dispatchEvent(downEvent);

    expect(selectHandler).not.toHaveBeenCalled();
    // Should not fall through to plain arrow logic either
    expect(focusHandler).not.toHaveBeenCalled();
    // Should not preventDefault — let browser handle intra-block text selection
    expect(downEvent.defaultPrevented).toBe(false);
  });

  it("isCaretOnLastLine collapses range to end, not start", () => {
    const ctrl = new BlockController(makeBlock("Hello"), paragraphPlugin, bus);
    ctrl.mount(root);

    // Find the actual text node inside the rendered content
    const walker = document.createTreeWalker(ctrl.contentEditable!, NodeFilter.SHOW_TEXT);
    const textNode = walker.nextNode()!;

    const sel = window.getSelection()!;
    const range = document.createRange();
    range.setStart(textNode, 0);
    range.setEnd(textNode, 3);
    sel.removeAllRanges();
    sel.addRange(range);

    const collapseSpy = vi.spyOn(Range.prototype, "collapse");
    ctrl.isCaretOnLastLine();
    // Must collapse to END (false) to check the focus/end of an extended selection
    expect(collapseSpy).toHaveBeenCalledWith(false);
    collapseSpy.mockRestore();
  });

  it("isCaretOnFirstLine collapses range to start", () => {
    const ctrl = new BlockController(makeBlock("Hello"), paragraphPlugin, bus);
    ctrl.mount(root);

    const walker = document.createTreeWalker(ctrl.contentEditable!, NodeFilter.SHOW_TEXT);
    const textNode = walker.nextNode()!;

    const sel = window.getSelection()!;
    const range = document.createRange();
    range.setStart(textNode, 0);
    range.setEnd(textNode, 3);
    sel.removeAllRanges();
    sel.addRange(range);

    const collapseSpy = vi.spyOn(Range.prototype, "collapse");
    ctrl.isCaretOnFirstLine();
    // Must collapse to START (true) to check the anchor/start of the selection
    expect(collapseSpy).toHaveBeenCalledWith(true);
    collapseSpy.mockRestore();
  });

  it("Shift+Arrow does not trigger plain arrow navigation", () => {
    const ctrl = new BlockController(makeBlock("Hello"), paragraphPlugin, bus);
    ctrl.mount(root);

    vi.spyOn(ctrl, "getCursorOffset").mockReturnValue(0);
    vi.spyOn(ctrl, "isCaretOnFirstLine").mockReturnValue(true);

    const focusHandler = vi.fn();
    bus.on("block:focus", focusHandler);

    // Shift+ArrowUp on first line should emit block:selectTo, NOT block:focus
    ctrl.contentEditable!.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "ArrowUp",
        shiftKey: true,
        cancelable: true,
      }),
    );

    expect(focusHandler).not.toHaveBeenCalled();
  });

  it("emits block:selectTo on Shift+ArrowLeft at offset 0", () => {
    const ctrl = new BlockController(makeBlock("Hello"), paragraphPlugin, bus);
    ctrl.mount(root);

    vi.spyOn(ctrl, "getCursorOffset").mockReturnValue(0);

    const handler = vi.fn();
    bus.on("block:selectTo", handler);

    const event = new KeyboardEvent("keydown", {
      key: "ArrowLeft",
      shiftKey: true,
      cancelable: true,
    });
    ctrl.contentEditable!.dispatchEvent(event);

    expect(handler).toHaveBeenCalledOnce();
    expect(handler.mock.calls[0][0]).toEqual({
      blockId: "block-1",
      direction: "up",
    });
    expect(event.defaultPrevented).toBe(true);
  });

  it("emits block:selectTo on Shift+ArrowRight at end of content", () => {
    const ctrl = new BlockController(makeBlock("Hello"), paragraphPlugin, bus);
    ctrl.mount(root);

    vi.spyOn(ctrl, "getCursorOffset").mockReturnValue(5);

    const handler = vi.fn();
    bus.on("block:selectTo", handler);

    const event = new KeyboardEvent("keydown", {
      key: "ArrowRight",
      shiftKey: true,
      cancelable: true,
    });
    ctrl.contentEditable!.dispatchEvent(event);

    expect(handler).toHaveBeenCalledOnce();
    expect(handler.mock.calls[0][0]).toEqual({
      blockId: "block-1",
      direction: "down",
    });
    expect(event.defaultPrevented).toBe(true);
  });

  it("does NOT emit block:selectTo on Shift+ArrowLeft when not at start", () => {
    const ctrl = new BlockController(makeBlock("Hello"), paragraphPlugin, bus);
    ctrl.mount(root);

    vi.spyOn(ctrl, "getCursorOffset").mockReturnValue(3);

    const handler = vi.fn();
    bus.on("block:selectTo", handler);

    const event = new KeyboardEvent("keydown", {
      key: "ArrowLeft",
      shiftKey: true,
      cancelable: true,
    });
    ctrl.contentEditable!.dispatchEvent(event);

    expect(handler).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(false);
  });

  it("does NOT emit block:selectTo on Shift+ArrowRight when not at end", () => {
    const ctrl = new BlockController(makeBlock("Hello"), paragraphPlugin, bus);
    ctrl.mount(root);

    vi.spyOn(ctrl, "getCursorOffset").mockReturnValue(2);

    const handler = vi.fn();
    bus.on("block:selectTo", handler);

    const event = new KeyboardEvent("keydown", {
      key: "ArrowRight",
      shiftKey: true,
      cancelable: true,
    });
    ctrl.contentEditable!.dispatchEvent(event);

    expect(handler).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(false);
  });
});

// ── Editor: Block selection orchestration ───────────────────────

describe("Editor — block selection", () => {
  let root: HTMLElement;
  let editor: Editor;

  function makeBlocks(): Block[] {
    return [
      {
        id: "b1",
        type: "paragraph",
        content: AttributedString.fromPlain("Alpha"),
        metadata: {},
      },
      {
        id: "b2",
        type: "paragraph",
        content: AttributedString.fromPlain("Beta"),
        metadata: {},
      },
      {
        id: "b3",
        type: "paragraph",
        content: AttributedString.fromPlain("Gamma"),
        metadata: {},
      },
      {
        id: "b4",
        type: "paragraph",
        content: AttributedString.fromPlain("Delta"),
        metadata: {},
      },
    ];
  }

  beforeEach(() => {
    // jsdom doesn't implement scrollIntoView — provide a no-op mock
    if (!HTMLElement.prototype.scrollIntoView) {
      HTMLElement.prototype.scrollIntoView = vi.fn();
    }
    root = document.createElement("div");
    document.body.appendChild(root);
    editor = new Editor(root, { initialBlocks: makeBlocks() });
  });

  afterEach(() => {
    editor.destroy();
    root.remove();
  });

  it("initial Shift+Arrow selects exactly 2 blocks, not 3 (no double-extend from bubbling)", () => {
    // Simulate the real flow: a defaultPrevented keydown event on the contenteditable
    // bubbles up to document. handleEditorKeyDown must skip it.
    const event = new KeyboardEvent("keydown", {
      key: "ArrowUp",
      shiftKey: true,
      cancelable: true,
      bubbles: true,
    });
    event.preventDefault(); // BlockController would have done this

    // Enter block selection as BlockController would
    editor.bus.emit("block:selectTo", { blockId: "b3", direction: "up" });
    expect(editor.isBlockSelecting).toBe(true);

    // Now the same event bubbles to document — should be ignored
    document.dispatchEvent(event);

    // Should still be just b2+b3, NOT b1+b2+b3
    const containers = root.querySelectorAll(".blx-block-selected");
    expect(containers).toHaveLength(2);
  });

  it("enters block selection on block:selectTo — correct CSS classes", () => {
    editor.bus.emit("block:selectTo", { blockId: "b2", direction: "down" });

    expect(editor.isBlockSelecting).toBe(true);

    // b2 and b3 should be selected
    const containers = root.querySelectorAll(".blx-block");
    expect(containers[1].classList.contains("blx-block-selected")).toBe(true);
    expect(containers[2].classList.contains("blx-block-selected")).toBe(true);
    // b1 and b4 should not
    expect(containers[0].classList.contains("blx-block-selected")).toBe(false);
    expect(containers[3].classList.contains("blx-block-selected")).toBe(false);
  });

  it("extends selection on repeated Shift+Arrow", () => {
    editor.bus.emit("block:selectTo", { blockId: "b1", direction: "down" });

    // Now b1 and b2 are selected. Extend downward via document keydown.
    document.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "ArrowDown",
        shiftKey: true,
        cancelable: true,
        bubbles: true,
      }),
    );

    // b1, b2, and b3 should be selected
    const containers = root.querySelectorAll(".blx-block");
    expect(containers[0].classList.contains("blx-block-selected")).toBe(true);
    expect(containers[1].classList.contains("blx-block-selected")).toBe(true);
    expect(containers[2].classList.contains("blx-block-selected")).toBe(true);
    expect(containers[3].classList.contains("blx-block-selected")).toBe(false);
  });

  it("contracts selection with opposite Shift+Arrow", () => {
    // Select b1 → b3
    editor.bus.emit("block:selectTo", { blockId: "b1", direction: "down" });
    document.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "ArrowDown",
        shiftKey: true,
        cancelable: true,
        bubbles: true,
      }),
    );

    // Now contract: Shift+ArrowUp should shrink focus from b3 to b2
    document.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "ArrowUp",
        shiftKey: true,
        cancelable: true,
        bubbles: true,
      }),
    );

    const containers = root.querySelectorAll(".blx-block");
    expect(containers[0].classList.contains("blx-block-selected")).toBe(true);
    expect(containers[1].classList.contains("blx-block-selected")).toBe(true);
    expect(containers[2].classList.contains("blx-block-selected")).toBe(false);
  });

  it("contracting to single block stays in visual block mode", () => {
    // Select b2 → b3 (anchor=b2, focus=b3)
    editor.bus.emit("block:selectTo", { blockId: "b2", direction: "down" });

    // Contract: Shift+ArrowUp moves focus to b2 (== anchor)
    document.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "ArrowUp",
        shiftKey: true,
        cancelable: true,
        bubbles: true,
      }),
    );

    // Still in visual block with single block selected (focus == anchor)
    expect(editor.isBlockSelecting).toBe(true);
    expect(editor.mode).toBe("visualBlock");
    const containers = root.querySelectorAll(".blx-block-selected");
    expect(containers).toHaveLength(1);
  });

  it("bare ArrowDown collapses transient visual block and moves to next block", () => {
    // Select b2+b3 via shift-arrow (transient visual block, focus=b3)
    editor.bus.emit("block:selectTo", { blockId: "b2", direction: "down" });
    expect(editor.isBlockSelecting).toBe(true);
    expect(editor.mode).toBe("visualBlock");

    document.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "ArrowDown",
        cancelable: true,
        bubbles: true,
      }),
    );

    // Collapses selection and moves one block past focus → b4
    expect(editor.isBlockSelecting).toBe(true);
    expect(editor.mode).toBe("normal");
    const selected = root.querySelectorAll(".blx-block-selected");
    expect(selected).toHaveLength(1);
    expect(selected[0].getAttribute("data-block-id")).toBe("b4");
  });

  it("bare ArrowUp collapses transient visual block and moves to previous block", () => {
    // Select b2+b3 via shift-arrow (transient visual block, focus=b3)
    editor.bus.emit("block:selectTo", { blockId: "b2", direction: "down" });
    expect(editor.isBlockSelecting).toBe(true);

    document.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "ArrowUp",
        cancelable: true,
        bubbles: true,
      }),
    );

    // Collapses to focus (b3), then moves up → b2
    expect(editor.isBlockSelecting).toBe(true);
    expect(editor.mode).toBe("normal");
    const selected = root.querySelectorAll(".blx-block-selected");
    expect(selected).toHaveLength(1);
    expect(selected[0].getAttribute("data-block-id")).toBe("b2");
  });

  it("Shift+ArrowDown always extends selection in transient visual block", () => {
    // Select b2+b3 via shift-arrow (transient visual block)
    editor.bus.emit("block:selectTo", { blockId: "b2", direction: "down" });
    expect(editor.mode).toBe("visualBlock");

    document.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "ArrowDown",
        shiftKey: true,
        cancelable: true,
        bubbles: true,
      }),
    );

    // Shift+ArrowDown always extends, even in transient mode
    expect(editor.mode).toBe("visualBlock");
    const selected = root.querySelectorAll(".blx-block-selected");
    expect(selected).toHaveLength(3);
  });

  it("bare ArrowDown extends selection in sticky (vim v) visual block", () => {
    // Enter normal mode first (Escape)
    editor.bus.emit("block:enterBlockSelect", { blockId: "b2" });
    expect(editor.mode).toBe("normal");

    // Enter sticky visual block via v key
    document.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "v",
        cancelable: true,
        bubbles: true,
      }),
    );
    expect(editor.mode).toBe("visualBlock");

    // Bare ArrowDown extends in sticky visual block
    document.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "ArrowDown",
        cancelable: true,
        bubbles: true,
      }),
    );

    expect(editor.mode).toBe("visualBlock");
    const selected = root.querySelectorAll(".blx-block-selected");
    expect(selected).toHaveLength(2);
  });

  it("ArrowDown on last block in transient visual block collapses to last block", () => {
    // Select b3+b4 (bottom of document) — transient, focus=b4
    editor.bus.emit("block:selectTo", { blockId: "b3", direction: "down" });
    expect(editor.isBlockSelecting).toBe(true);

    document.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "ArrowDown",
        cancelable: true,
        bubbles: true,
      }),
    );

    // Collapses to b4 (focus), tries to move down but can't — stays on b4
    expect(editor.isBlockSelecting).toBe(true);
    expect(editor.mode).toBe("normal");
    const selected = root.querySelectorAll(".blx-block-selected");
    expect(selected).toHaveLength(1);
    expect(selected[0].getAttribute("data-block-id")).toBe("b4");
  });

  it("unrecognized keys do not exit block selection (reserved for future ops)", () => {
    editor.bus.emit("block:selectTo", { blockId: "b1", direction: "down" });
    expect(editor.isBlockSelecting).toBe(true);

    document.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "ArrowRight",
        cancelable: true,
        bubbles: true,
      }),
    );

    expect(editor.isBlockSelecting).toBe(true);
  });

  it("Escape from visual block exits to normal mode", () => {
    editor.bus.emit("block:selectTo", { blockId: "b1", direction: "down" });
    expect(editor.isBlockSelecting).toBe(true);
    expect(editor.mode).toBe("visualBlock");

    document.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "Escape",
        cancelable: true,
        bubbles: true,
      }),
    );

    // Escape from visual → normal (single block)
    expect(editor.isBlockSelecting).toBe(true);
    expect(editor.mode).toBe("normal");
    const selected = root.querySelectorAll(".blx-block-selected");
    expect(selected).toHaveLength(1);
  });

  it("mousedown exits block selection", () => {
    editor.bus.emit("block:selectTo", { blockId: "b1", direction: "down" });
    expect(editor.isBlockSelecting).toBe(true);

    root.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));

    expect(editor.isBlockSelecting).toBe(false);
    const containers = root.querySelectorAll(".blx-block-selected");
    expect(containers).toHaveLength(0);
  });

  it("Shift+ArrowDown on last block is a no-op", () => {
    editor.bus.emit("block:selectTo", { blockId: "b4", direction: "down" });
    // Should not enter block selection (no neighbor below)
    expect(editor.isBlockSelecting).toBe(false);
  });

  it("Shift+ArrowUp on first block is a no-op", () => {
    editor.bus.emit("block:selectTo", { blockId: "b1", direction: "up" });
    expect(editor.isBlockSelecting).toBe(false);
  });

  it("Backspace during block selection removes selected blocks entirely", () => {
    // Select b2 and b3
    editor.bus.emit("block:selectTo", { blockId: "b2", direction: "down" });
    expect(editor.isBlockSelecting).toBe(true);

    document.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "Backspace",
        cancelable: true,
        bubbles: true,
      }),
    );

    // b2 and b3 are fully removed; b4 (next block after selection) gets selected
    expect(editor.isBlockSelecting).toBe(true);
    expect(editor.getBlockCount()).toBe(2); // b1, b4
    expect(editor.getBlock("b1")!.content.text).toBe("Alpha");
    expect(editor.getBlock("b4")!.content.text).toBe("Delta");
    expect(editor.getBlock("b2")).toBeUndefined();
    expect(editor.getBlock("b3")).toBeUndefined();
  });

  it("Delete during block selection removes selected blocks entirely", () => {
    // Select b1, b2, and b3
    editor.bus.emit("block:selectTo", { blockId: "b1", direction: "down" });
    document.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "ArrowDown",
        shiftKey: true,
        cancelable: true,
        bubbles: true,
      }),
    );

    document.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "Delete",
        cancelable: true,
        bubbles: true,
      }),
    );

    // b1, b2, b3 fully removed; b4 (next block after selection) gets selected
    expect(editor.isBlockSelecting).toBe(true);
    expect(editor.getBlockCount()).toBe(1); // b4
    expect(editor.getBlock("b4")!.content.text).toBe("Delta");
  });

  it("scrolls the focus block into view during block selection", () => {
    const scrollSpy = vi.spyOn(HTMLElement.prototype, "scrollIntoView");

    editor.bus.emit("block:selectTo", { blockId: "b2", direction: "down" });

    // scrollIntoView should have been called on the focus block's container (b3)
    // The viewport calls instant first, then defers a smooth correction
    expect(scrollSpy).toHaveBeenCalled();
    const lastCall = scrollSpy.mock.instances[scrollSpy.mock.instances.length - 1] as HTMLElement;
    // The focus block is b3
    expect(lastCall.dataset.blockId).toBe("b3");
    expect(scrollSpy).toHaveBeenCalledWith({ behavior: "instant", block: "nearest" });

    scrollSpy.mockRestore();
  });

  it("emits selection:blockSelect with MultiBlockSelection state", () => {
    const handler = vi.fn();
    editor.bus.on("selection:blockSelect", handler);

    editor.bus.emit("block:selectTo", { blockId: "b2", direction: "down" });

    expect(handler).toHaveBeenCalledOnce();
    const { state } = handler.mock.calls[0][0];
    expect(state).not.toBeNull();
    expect(state.anchorBlockId).toBe("b2");
    expect(state.focusBlockId).toBe("b3");
    expect(state.selectedBlockIds).toEqual(["b2", "b3"]);
  });

  it("emits selection:blockSelect on Escape (visual → normal)", () => {
    editor.bus.emit("block:selectTo", { blockId: "b2", direction: "down" });

    const handler = vi.fn();
    editor.bus.on("selection:blockSelect", handler);

    // First Escape: visual → normal (single block, non-null state)
    document.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "Escape",
        cancelable: true,
        bubbles: true,
      }),
    );

    expect(handler).toHaveBeenCalled();
    const { state } = handler.mock.calls[0][0];
    expect(state).not.toBeNull();
    expect(state.selectedBlockIds).toHaveLength(1);

    handler.mockClear();

    // Second Escape: normal → insert (null state)
    document.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "Escape",
        cancelable: true,
        bubbles: true,
      }),
    );

    expect(handler).toHaveBeenCalledWith({ state: null });
  });
});

// ── SelectionManager: block selection integration ───────────────

describe("SelectionManager — block selection", () => {
  let root: HTMLElement;
  let editor: Editor;
  let selMgr: SelectionManager;

  function makeBlocks(): Block[] {
    return [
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
      {
        id: "b3",
        type: "paragraph",
        content: AttributedString.fromPlain("Foo"),
        metadata: {},
      },
    ];
  }

  beforeEach(() => {
    root = document.createElement("div");
    document.body.appendChild(root);
    editor = new Editor(root, { initialBlocks: makeBlocks() });
    selMgr = new SelectionManager(editor);
  });

  afterEach(() => {
    selMgr.destroy();
    editor.destroy();
    root.remove();
  });

  it("receives block selection state via selection:blockSelect event", () => {
    editor.bus.emit("selection:blockSelect", {
      state: {
        anchorBlockId: "b1",
        anchorOffset: 0,
        focusBlockId: "b2",
        focusOffset: 5,
        selectedBlockIds: ["b1", "b2"],
      },
    });

    expect(selMgr.isBlockSelection()).toBe(true);
    const sel = selMgr.getSelection();
    expect(isMultiBlockSelection(sel)).toBe(true);
  });

  it("clears block selection on null state", () => {
    editor.bus.emit("selection:blockSelect", {
      state: {
        anchorBlockId: "b1",
        anchorOffset: 0,
        focusBlockId: "b2",
        focusOffset: 5,
        selectedBlockIds: ["b1", "b2"],
      },
    });

    editor.bus.emit("selection:blockSelect", { state: null });

    expect(selMgr.isBlockSelection()).toBe(false);
    expect(selMgr.getSelection()).toBeNull();
  });

  it("syncFromDOM is suppressed during block selection", () => {
    editor.bus.emit("selection:blockSelect", {
      state: {
        anchorBlockId: "b1",
        anchorOffset: 0,
        focusBlockId: "b2",
        focusOffset: 5,
        selectedBlockIds: ["b1", "b2"],
      },
    });

    // Trigger a selectionchange event — should not overwrite state
    document.dispatchEvent(new Event("selectionchange"));

    expect(selMgr.isBlockSelection()).toBe(true);
    const sel = selMgr.getSelection();
    expect(isMultiBlockSelection(sel)).toBe(true);
  });
});
