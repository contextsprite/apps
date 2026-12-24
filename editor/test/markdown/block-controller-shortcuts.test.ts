import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { BlockController } from "@/block";
import { EventBus } from "@/event-bus";
import type { EditorEventMap } from "@/event-bus";
import { AttributedString } from "@/attributed-string";
import { paragraphPlugin } from "@/plugins";
import type { Block } from "@/types";

describe("BlockController — Markdown Shortcuts", () => {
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

  function dispatchInsertText(ctrl: BlockController, data: string): void {
    const event = new InputEvent("beforeinput", {
      inputType: "insertText",
      data,
      cancelable: true,
    });
    ctrl.contentEditable!.dispatchEvent(event);
  }

  beforeEach(() => {
    root = document.createElement("div");
    document.body.appendChild(root);
    bus = new EventBus<EditorEventMap>();
  });

  afterEach(() => {
    root.remove();
  });

  // ── Block shortcuts ──────────────────────────────────────────────

  describe("block shortcuts", () => {
    it("[] + space converts paragraph to checklist", () => {
      const ctrl = new BlockController(makeBlock("[]"), paragraphPlugin, bus);
      ctrl.mount(root);
      vi.spyOn(ctrl, "getCursorOffset").mockReturnValue(2);

      const handler = vi.fn();
      bus.on("block:convertType", handler);

      dispatchInsertText(ctrl, " ");

      expect(handler).toHaveBeenCalledOnce();
      expect(handler.mock.calls[0][0]).toEqual({
        blockId: "block-1",
        newType: "checklist",
        metadata: { checked: false },
      });
      expect(ctrl.getBlock().content.text).toBe("");
    });

    it("typing [ then ] then space converts to checklist", () => {
      const ctrl = new BlockController(makeBlock(""), paragraphPlugin, bus);
      ctrl.mount(root);

      // Type [
      vi.spyOn(ctrl, "getCursorOffset").mockReturnValue(0);
      dispatchInsertText(ctrl, "[");
      expect(ctrl.getBlock().content.text).toBe("[");

      // Type ]
      vi.spyOn(ctrl, "getCursorOffset").mockReturnValue(1);
      dispatchInsertText(ctrl, "]");
      expect(ctrl.getBlock().content.text).toBe("[]");

      // Type space — should trigger checklist shortcut
      vi.spyOn(ctrl, "getCursorOffset").mockReturnValue(2);
      const handler = vi.fn();
      bus.on("block:convertType", handler);
      dispatchInsertText(ctrl, " ");

      expect(handler).toHaveBeenCalledOnce();
      expect(handler.mock.calls[0][0]).toEqual({
        blockId: "block-1",
        newType: "checklist",
        metadata: { checked: false },
      });
    });

    it("#[] + space converts to task heading h1", () => {
      const ctrl = new BlockController(makeBlock("#[]"), paragraphPlugin, bus);
      ctrl.mount(root);
      vi.spyOn(ctrl, "getCursorOffset").mockReturnValue(3);

      const handler = vi.fn();
      bus.on("block:convertType", handler);

      dispatchInsertText(ctrl, " ");

      expect(handler).toHaveBeenCalledOnce();
      expect(handler.mock.calls[0][0]).toEqual({
        blockId: "block-1",
        newType: "heading",
        metadata: { level: 1, taskStatus: "todo" },
      });
    });

    it("##[] + space converts to task heading h2", () => {
      const ctrl = new BlockController(makeBlock("##[]"), paragraphPlugin, bus);
      ctrl.mount(root);
      vi.spyOn(ctrl, "getCursorOffset").mockReturnValue(4);

      const handler = vi.fn();
      bus.on("block:convertType", handler);

      dispatchInsertText(ctrl, " ");

      expect(handler).toHaveBeenCalledOnce();
      expect(handler.mock.calls[0][0]).toEqual({
        blockId: "block-1",
        newType: "heading",
        metadata: { level: 2, taskStatus: "todo" },
      });
    });

    it("# + space converts paragraph to heading", () => {
      const ctrl = new BlockController(makeBlock("#"), paragraphPlugin, bus);
      ctrl.mount(root);
      vi.spyOn(ctrl, "getCursorOffset").mockReturnValue(1);

      const handler = vi.fn();
      bus.on("block:convertType", handler);

      dispatchInsertText(ctrl, " ");

      expect(handler).toHaveBeenCalledOnce();
      expect(handler.mock.calls[0][0]).toEqual({
        blockId: "block-1",
        newType: "heading",
        metadata: { level: 1 },
      });
      // Content should be empty after conversion
      expect(ctrl.getBlock().content.text).toBe("");
    });

    it("## + space converts to h2", () => {
      const ctrl = new BlockController(makeBlock("##"), paragraphPlugin, bus);
      ctrl.mount(root);
      vi.spyOn(ctrl, "getCursorOffset").mockReturnValue(2);

      const handler = vi.fn();
      bus.on("block:convertType", handler);

      dispatchInsertText(ctrl, " ");

      expect(handler).toHaveBeenCalledOnce();
      expect(handler.mock.calls[0][0].metadata).toEqual({ level: 2 });
    });

    it("- + space converts to unordered list", () => {
      const ctrl = new BlockController(makeBlock("-"), paragraphPlugin, bus);
      ctrl.mount(root);
      vi.spyOn(ctrl, "getCursorOffset").mockReturnValue(1);

      const handler = vi.fn();
      bus.on("block:convertType", handler);

      dispatchInsertText(ctrl, " ");

      expect(handler).toHaveBeenCalledOnce();
      expect(handler.mock.calls[0][0]).toEqual({
        blockId: "block-1",
        newType: "list",
        metadata: { ordered: false },
      });
    });

    it("1. + space converts to ordered list", () => {
      const ctrl = new BlockController(makeBlock("1."), paragraphPlugin, bus);
      ctrl.mount(root);
      vi.spyOn(ctrl, "getCursorOffset").mockReturnValue(2);

      const handler = vi.fn();
      bus.on("block:convertType", handler);

      dispatchInsertText(ctrl, " ");

      expect(handler).toHaveBeenCalledOnce();
      expect(handler.mock.calls[0][0]).toEqual({
        blockId: "block-1",
        newType: "list",
        metadata: { ordered: true },
      });
    });

    it("typing three backticks + space creates code block", () => {
      const ctrl = new BlockController(makeBlock(""), paragraphPlugin, bus);
      ctrl.mount(root);

      // Type first backtick
      vi.spyOn(ctrl, "getCursorOffset").mockReturnValue(0);
      dispatchInsertText(ctrl, "`");
      expect(ctrl.getBlock().content.text).toBe("`");

      // Type second backtick
      vi.spyOn(ctrl, "getCursorOffset").mockReturnValue(1);
      dispatchInsertText(ctrl, "`");
      expect(ctrl.getBlock().content.text).toBe("``");

      // Type third backtick — must NOT trigger inline code shortcut
      vi.spyOn(ctrl, "getCursorOffset").mockReturnValue(2);
      dispatchInsertText(ctrl, "`");
      expect(ctrl.getBlock().content.text).toBe("```");

      // Type space — should trigger code block shortcut
      vi.spyOn(ctrl, "getCursorOffset").mockReturnValue(3);
      const handler = vi.fn();
      bus.on("block:convertType", handler);
      dispatchInsertText(ctrl, " ");

      expect(handler).toHaveBeenCalledOnce();
      expect(handler.mock.calls[0][0]).toEqual({
        blockId: "block-1",
        newType: "code",
        metadata: { language: "plain" },
      });
    });

    it("triggers block shortcut when prefix before cursor matches, even with trailing text", () => {
      const ctrl = new BlockController(
        makeBlock("# hello"),
        paragraphPlugin,
        bus,
      );
      ctrl.mount(root);
      vi.spyOn(ctrl, "getCursorOffset").mockReturnValue(1);

      const handler = vi.fn();
      bus.on("block:convertType", handler);

      dispatchInsertText(ctrl, " ");

      expect(handler).toHaveBeenCalledOnce();
      expect(handler.mock.calls[0][0]).toEqual({
        blockId: "block-1",
        newType: "heading",
        metadata: { level: 1 },
      });
      // Content after the prefix should be preserved
      expect(ctrl.getBlock().content.text).toBe(" hello");
    });
  });

  // ── Inline shortcuts ─────────────────────────────────────────────

  describe("inline shortcuts", () => {
    it("typing closing _ applies italic", () => {
      const ctrl = new BlockController(
        makeBlock("_hello"),
        paragraphPlugin,
        bus,
      );
      ctrl.mount(root);
      vi.spyOn(ctrl, "getCursorOffset").mockReturnValue(6);

      dispatchInsertText(ctrl, "_");

      const content = ctrl.getBlock().content;
      // Markers should be stripped, content should be "hello" with italic
      expect(content.text).toBe("hello");
      expect(content.attributesAt(0)).toEqual({ italic: true });
      expect(content.attributesAt(4)).toEqual({ italic: true });
    });

    it("typing closing * after ** applies bold", () => {
      const ctrl = new BlockController(
        makeBlock("**hello*"),
        paragraphPlugin,
        bus,
      );
      ctrl.mount(root);
      vi.spyOn(ctrl, "getCursorOffset").mockReturnValue(8);

      dispatchInsertText(ctrl, "*");

      const content = ctrl.getBlock().content;
      expect(content.text).toBe("hello");
      expect(content.attributesAt(0)).toEqual({ bold: true });
      expect(content.attributesAt(4)).toEqual({ bold: true });
    });

    it("typing closing backtick applies code", () => {
      const ctrl = new BlockController(
        makeBlock("`code"),
        paragraphPlugin,
        bus,
      );
      ctrl.mount(root);
      vi.spyOn(ctrl, "getCursorOffset").mockReturnValue(5);

      dispatchInsertText(ctrl, "`");

      const content = ctrl.getBlock().content;
      expect(content.text).toBe("code");
      expect(content.attributesAt(0)).toEqual({ code: true });
      expect(content.attributesAt(3)).toEqual({ code: true });
    });

    it("preserves text before inline shortcut", () => {
      const ctrl = new BlockController(
        makeBlock("before _italic"),
        paragraphPlugin,
        bus,
      );
      ctrl.mount(root);
      vi.spyOn(ctrl, "getCursorOffset").mockReturnValue(14);

      dispatchInsertText(ctrl, "_");

      const content = ctrl.getBlock().content;
      expect(content.text).toBe("before italic");
      // "before " should have no attributes
      expect(content.attributesAt(0)).toEqual({});
      // "italic" should have italic
      expect(content.attributesAt(7)).toEqual({ italic: true });
    });

    it("falls through to normal insert when no match", () => {
      const ctrl = new BlockController(
        makeBlock("hello"),
        paragraphPlugin,
        bus,
      );
      ctrl.mount(root);
      vi.spyOn(ctrl, "getCursorOffset").mockReturnValue(5);

      dispatchInsertText(ctrl, "!");

      expect(ctrl.getBlock().content.text).toBe("hello!");
    });

    it("text typed after italic shortcut at end of block is NOT italic", () => {
      const ctrl = new BlockController(
        makeBlock("_hello"),
        paragraphPlugin,
        bus,
      );
      ctrl.mount(root);

      // Type closing _ to trigger italic shortcut
      vi.spyOn(ctrl, "getCursorOffset").mockReturnValue(6);
      dispatchInsertText(ctrl, "_");

      // Shortcut applied: content is now "hello" all italic, cursor at 5
      expect(ctrl.getBlock().content.text).toBe("hello");
      expect(ctrl.getBlock().content.attributesAt(0)).toEqual({ italic: true });

      // Now type a plain character — should NOT inherit italic
      vi.spyOn(ctrl, "getCursorOffset").mockReturnValue(5);
      dispatchInsertText(ctrl, "x");

      const content = ctrl.getBlock().content;
      expect(content.text).toBe("hellox");
      expect(content.attributesAt(0)).toEqual({ italic: true });
      expect(content.attributesAt(4)).toEqual({ italic: true });
      // "x" at offset 5 should be plain
      expect(content.attributesAt(5)).toEqual({});
    });

    it("text typed after bold shortcut at end of block is NOT bold", () => {
      const ctrl = new BlockController(
        makeBlock("**hello*"),
        paragraphPlugin,
        bus,
      );
      ctrl.mount(root);

      // Type closing * to trigger bold shortcut
      vi.spyOn(ctrl, "getCursorOffset").mockReturnValue(8);
      dispatchInsertText(ctrl, "*");

      expect(ctrl.getBlock().content.text).toBe("hello");
      expect(ctrl.getBlock().content.attributesAt(0)).toEqual({ bold: true });

      // Now type a plain character — should NOT inherit bold
      vi.spyOn(ctrl, "getCursorOffset").mockReturnValue(5);
      dispatchInsertText(ctrl, "x");

      const content = ctrl.getBlock().content;
      expect(content.text).toBe("hellox");
      expect(content.attributesAt(5)).toEqual({});
    });

    it("text typed after code shortcut at end of block is NOT code", () => {
      const ctrl = new BlockController(
        makeBlock("`code"),
        paragraphPlugin,
        bus,
      );
      ctrl.mount(root);

      // Type closing backtick to trigger code shortcut
      vi.spyOn(ctrl, "getCursorOffset").mockReturnValue(5);
      dispatchInsertText(ctrl, "`");

      expect(ctrl.getBlock().content.text).toBe("code");

      // Now type a plain character — should NOT inherit code
      vi.spyOn(ctrl, "getCursorOffset").mockReturnValue(4);
      dispatchInsertText(ctrl, "x");

      const content = ctrl.getBlock().content;
      expect(content.text).toBe("codex");
      expect(content.attributesAt(4)).toEqual({});
    });

    it("text typed after italic shortcut with preceding text is NOT italic", () => {
      const ctrl = new BlockController(
        makeBlock("before _italic"),
        paragraphPlugin,
        bus,
      );
      ctrl.mount(root);

      // Type closing _ at end
      vi.spyOn(ctrl, "getCursorOffset").mockReturnValue(14);
      dispatchInsertText(ctrl, "_");

      expect(ctrl.getBlock().content.text).toBe("before italic");

      // Now type plain text — should NOT inherit italic
      vi.spyOn(ctrl, "getCursorOffset").mockReturnValue(13);
      dispatchInsertText(ctrl, "x");

      const content = ctrl.getBlock().content;
      expect(content.text).toBe("before italicx");
      expect(content.attributesAt(7)).toEqual({ italic: true });
      expect(content.attributesAt(13)).toEqual({});
    });
  });
});
