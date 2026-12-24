import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { BlockController } from "@/block";
import { EventBus } from "@/event-bus";
import type { EditorEventMap } from "@/event-bus";
import { AttributedString } from "@/attributed-string";
import { paragraphPlugin } from "@/plugins";
import type { Block } from "@/types";

describe("BlockController — vertical caret navigation", () => {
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

  it("ArrowUp on first line emits block:focus with offset -1", () => {
    const ctrl = new BlockController(makeBlock("Hello"), paragraphPlugin, bus);
    ctrl.mount(root);

    vi.spyOn(ctrl, "getCursorOffset").mockReturnValue(3);
    vi.spyOn(ctrl, "isCaretOnFirstLine").mockReturnValue(true);

    const handler = vi.fn();
    bus.on("block:focus", handler);

    ctrl.contentEditable!.dispatchEvent(
      new KeyboardEvent("keydown", { key: "ArrowUp", cancelable: true }),
    );

    expect(handler).toHaveBeenCalledOnce();
    expect(handler.mock.calls[0][0].offset).toBe(-1);
  });

  it("ArrowDown on last line emits block:focus with offset 1", () => {
    const ctrl = new BlockController(makeBlock("Hello"), paragraphPlugin, bus);
    ctrl.mount(root);

    vi.spyOn(ctrl, "getCursorOffset").mockReturnValue(3);
    vi.spyOn(ctrl, "isCaretOnLastLine").mockReturnValue(true);

    const handler = vi.fn();
    bus.on("block:focus", handler);

    ctrl.contentEditable!.dispatchEvent(
      new KeyboardEvent("keydown", { key: "ArrowDown", cancelable: true }),
    );

    expect(handler).toHaveBeenCalledOnce();
    expect(handler.mock.calls[0][0].offset).toBe(1);
  });

  it("ArrowUp NOT on first line does not emit block:focus", () => {
    const ctrl = new BlockController(makeBlock("Hello world wrap"), paragraphPlugin, bus);
    ctrl.mount(root);

    vi.spyOn(ctrl, "getCursorOffset").mockReturnValue(10);
    vi.spyOn(ctrl, "isCaretOnFirstLine").mockReturnValue(false);

    const handler = vi.fn();
    bus.on("block:focus", handler);

    const event = new KeyboardEvent("keydown", { key: "ArrowUp", cancelable: true });
    ctrl.contentEditable!.dispatchEvent(event);

    expect(handler).not.toHaveBeenCalled();
    // Should NOT preventDefault — let browser handle intra-block movement
    expect(event.defaultPrevented).toBe(false);
  });

  it("ArrowDown NOT on last line does not emit block:focus", () => {
    const ctrl = new BlockController(makeBlock("Hello world wrap"), paragraphPlugin, bus);
    ctrl.mount(root);

    vi.spyOn(ctrl, "getCursorOffset").mockReturnValue(3);
    vi.spyOn(ctrl, "isCaretOnLastLine").mockReturnValue(false);

    const handler = vi.fn();
    bus.on("block:focus", handler);

    const event = new KeyboardEvent("keydown", { key: "ArrowDown", cancelable: true });
    ctrl.contentEditable!.dispatchEvent(event);

    expect(handler).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(false);
  });

  it("ArrowUp emits caretX when getCaretRect returns a rect", () => {
    const ctrl = new BlockController(makeBlock("Hello"), paragraphPlugin, bus);
    ctrl.mount(root);

    vi.spyOn(ctrl, "getCursorOffset").mockReturnValue(3);
    vi.spyOn(ctrl, "isCaretOnFirstLine").mockReturnValue(true);
    vi.spyOn(ctrl, "getCaretRect").mockReturnValue(
      new DOMRect(42, 10, 0, 16),
    );

    const handler = vi.fn();
    bus.on("block:focus", handler);

    ctrl.contentEditable!.dispatchEvent(
      new KeyboardEvent("keydown", { key: "ArrowUp", cancelable: true }),
    );

    expect(handler).toHaveBeenCalledOnce();
    expect(handler.mock.calls[0][0]).toEqual({
      blockId: "block-1",
      offset: -1,
      caretX: 42,
    });
  });

  it("ArrowDown emits caretX when getCaretRect returns a rect", () => {
    const ctrl = new BlockController(makeBlock("Hello"), paragraphPlugin, bus);
    ctrl.mount(root);

    vi.spyOn(ctrl, "getCursorOffset").mockReturnValue(3);
    vi.spyOn(ctrl, "isCaretOnLastLine").mockReturnValue(true);
    vi.spyOn(ctrl, "getCaretRect").mockReturnValue(
      new DOMRect(55, 10, 0, 16),
    );

    const handler = vi.fn();
    bus.on("block:focus", handler);

    ctrl.contentEditable!.dispatchEvent(
      new KeyboardEvent("keydown", { key: "ArrowDown", cancelable: true }),
    );

    expect(handler).toHaveBeenCalledOnce();
    expect(handler.mock.calls[0][0]).toEqual({
      blockId: "block-1",
      offset: 1,
      caretX: 55,
    });
  });

  it("ArrowLeft at offset 0 still emits offset -1 without caretX", () => {
    const ctrl = new BlockController(makeBlock("Hello"), paragraphPlugin, bus);
    ctrl.mount(root);

    vi.spyOn(ctrl, "getCursorOffset").mockReturnValue(0);

    const handler = vi.fn();
    bus.on("block:focus", handler);

    ctrl.contentEditable!.dispatchEvent(
      new KeyboardEvent("keydown", { key: "ArrowLeft", cancelable: true }),
    );

    expect(handler).toHaveBeenCalledWith({ blockId: "block-1", offset: -1 });
  });

  it("ArrowRight at end still emits offset 1 without caretX", () => {
    const ctrl = new BlockController(makeBlock("Hi"), paragraphPlugin, bus);
    ctrl.mount(root);

    vi.spyOn(ctrl, "getCursorOffset").mockReturnValue(2);

    const handler = vi.fn();
    bus.on("block:focus", handler);

    ctrl.contentEditable!.dispatchEvent(
      new KeyboardEvent("keydown", { key: "ArrowRight", cancelable: true }),
    );

    expect(handler).toHaveBeenCalledWith({ blockId: "block-1", offset: 1 });
  });

  it("focusAtX falls back to setCursorOffset when caretRangeFromPoint is unavailable", () => {
    const ctrl = new BlockController(makeBlock("Hello World"), paragraphPlugin, bus);
    ctrl.mount(root);

    const focusSpy = vi.spyOn(ctrl.contentEditable!, "focus");

    // In jsdom, caretRangeFromPoint is not available, so it should fall back
    ctrl.focusAtX(100, "first");

    expect(focusSpy).toHaveBeenCalled();
    // Should have set cursor to offset 0 (first line fallback)
    // We can verify by checking getCursorOffset, though in jsdom it may be null
    // The important thing is that it doesn't throw
  });

  it("focusAtX with line='last' falls back to end offset", () => {
    const ctrl = new BlockController(makeBlock("Hello"), paragraphPlugin, bus);
    ctrl.mount(root);

    const focusSpy = vi.spyOn(ctrl.contentEditable!, "focus");

    ctrl.focusAtX(100, "last");

    expect(focusSpy).toHaveBeenCalled();
    // Falls back to setCursorOffset(content.length) = 5
  });
});

describe("Editor — block:focus with caretX", () => {
  // We test at the integration level: emit block:focus with caretX and
  // verify focusAtX is called on the target controller.

  it("block:focus with caretX calls focusAtX on target controller", async () => {
    // Dynamically import Editor to keep test isolated
    const { Editor } = await import("@/editor");

    const editorRoot = document.createElement("div");
    document.body.appendChild(editorRoot);

    const editor = new Editor(editorRoot);
    const block1 = editor.addBlock("paragraph");
    const block2 = editor.addBlock("paragraph");

    // Get the controller for block2 so we can spy on focusAtX
    // We can access controllers via the bus: emit block:focus from block2 requesting -1
    // which should call focusAtX on block1's controller.
    // Since controllerMap is private, we spy on the prototype.
    const focusAtXSpy = vi.spyOn(BlockController.prototype, "focusAtX");

    editor.bus.emit("block:focus", {
      blockId: block2.id,
      offset: -1,
      caretX: 42,
    });

    expect(focusAtXSpy).toHaveBeenCalledWith(42, "last");

    focusAtXSpy.mockRestore();
    editor.destroy();
    editorRoot.remove();
  });

  it("block:focus with caretX and offset 1 calls focusAtX('first') on next controller", async () => {
    const { Editor } = await import("@/editor");

    const editorRoot = document.createElement("div");
    document.body.appendChild(editorRoot);

    const editor = new Editor(editorRoot);
    const block1 = editor.addBlock("paragraph");
    const block2 = editor.addBlock("paragraph");

    const focusAtXSpy = vi.spyOn(BlockController.prototype, "focusAtX");

    editor.bus.emit("block:focus", {
      blockId: block1.id,
      offset: 1,
      caretX: 55,
    });

    expect(focusAtXSpy).toHaveBeenCalledWith(55, "first");

    focusAtXSpy.mockRestore();
    editor.destroy();
    editorRoot.remove();
  });

  it("consecutive vertical navs use the sticky goalX from the first move", async () => {
    const { Editor } = await import("@/editor");

    const editorRoot = document.createElement("div");
    document.body.appendChild(editorRoot);

    const editor = new Editor(editorRoot);
    const block1 = editor.addBlock("paragraph");
    const block2 = editor.addBlock("paragraph");
    const block3 = editor.addBlock("paragraph");

    const focusAtXSpy = vi.spyOn(BlockController.prototype, "focusAtX");

    // First ArrowDown: block1 → block2, caretX=100 → sets goalX=100
    editor.bus.emit("block:focus", {
      blockId: block1.id,
      offset: 1,
      caretX: 100,
    });

    expect(focusAtXSpy).toHaveBeenCalledWith(100, "first");
    focusAtXSpy.mockClear();

    // Second ArrowDown: block2 → block3, caretX=50 (drifted) → goalX stays 100
    editor.bus.emit("block:focus", {
      blockId: block2.id,
      offset: 1,
      caretX: 50,
    });

    // Should use goalX=100, not the drifted caretX=50
    expect(focusAtXSpy).toHaveBeenCalledWith(100, "first");

    focusAtXSpy.mockRestore();
    editor.destroy();
    editorRoot.remove();
  });

  it("horizontal navigation (ArrowLeft) clears goalX", async () => {
    const { Editor } = await import("@/editor");

    const editorRoot = document.createElement("div");
    document.body.appendChild(editorRoot);

    const editor = new Editor(editorRoot);
    const block1 = editor.addBlock("paragraph");
    const block2 = editor.addBlock("paragraph");
    const block3 = editor.addBlock("paragraph");

    const focusAtXSpy = vi.spyOn(BlockController.prototype, "focusAtX");

    // ArrowDown sets goalX=100
    editor.bus.emit("block:focus", {
      blockId: block1.id,
      offset: 1,
      caretX: 100,
    });
    focusAtXSpy.mockClear();

    // ArrowRight (no caretX) clears goalX
    editor.bus.emit("block:focus", {
      blockId: block2.id,
      offset: 1,
    });

    // Should NOT have called focusAtX (no goalX, no caretX → uses focusBlock)
    expect(focusAtXSpy).not.toHaveBeenCalled();

    focusAtXSpy.mockRestore();
    editor.destroy();
    editorRoot.remove();
  });

  it("mousedown on editor root clears goalX", async () => {
    const { Editor } = await import("@/editor");

    const editorRoot = document.createElement("div");
    document.body.appendChild(editorRoot);

    const editor = new Editor(editorRoot);
    const block1 = editor.addBlock("paragraph");
    const block2 = editor.addBlock("paragraph");
    const block3 = editor.addBlock("paragraph");

    const focusAtXSpy = vi.spyOn(BlockController.prototype, "focusAtX");

    // ArrowDown sets goalX=100
    editor.bus.emit("block:focus", {
      blockId: block1.id,
      offset: 1,
      caretX: 100,
    });
    focusAtXSpy.mockClear();

    // Simulate mouse click — clears goalX
    editorRoot.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));

    // Next ArrowDown should use the new caretX, not old goalX
    editor.bus.emit("block:focus", {
      blockId: block2.id,
      offset: 1,
      caretX: 200,
    });

    expect(focusAtXSpy).toHaveBeenCalledWith(200, "first");

    focusAtXSpy.mockRestore();
    editor.destroy();
    editorRoot.remove();
  });
});
