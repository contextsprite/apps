import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { BlockController } from "@/block";
import { EventBus } from "@/event-bus";
import type { EditorEventMap } from "@/event-bus";
import { AttributedString } from "@/attributed-string";
import { codeBlockPlugin } from "@/plugins";
import type { Block } from "@/types";

describe("BlockController — Code Blocks", () => {
  let root: HTMLElement;
  let bus: EventBus<EditorEventMap>;

  function makeCodeBlock(content = "", language = "plain", id = "block-1"): Block {
    return {
      id,
      type: "code",
      content: content
        ? AttributedString.fromPlain(content)
        : AttributedString.empty(),
      metadata: { language },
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

  function dispatchEnter(ctrl: BlockController): void {
    const event = new InputEvent("beforeinput", {
      inputType: "insertParagraph",
      cancelable: true,
    });
    ctrl.contentEditable!.dispatchEvent(event);
  }

  function dispatchTab(ctrl: BlockController): void {
    const event = new KeyboardEvent("keydown", {
      key: "Tab",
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

  describe("Tab indentation", () => {
    it("Tab inserts 2 spaces at cursor position", () => {
      const ctrl = new BlockController(makeCodeBlock("hello"), codeBlockPlugin, bus);
      ctrl.mount(root);
      vi.spyOn(ctrl, "getCursorOffset").mockReturnValue(0);

      dispatchTab(ctrl);

      expect(ctrl.getBlock().content.text).toBe("  hello");
    });

    it("Tab inserts 2 spaces in the middle", () => {
      const ctrl = new BlockController(makeCodeBlock("ab"), codeBlockPlugin, bus);
      ctrl.mount(root);
      vi.spyOn(ctrl, "getCursorOffset").mockReturnValue(1);

      dispatchTab(ctrl);

      expect(ctrl.getBlock().content.text).toBe("a  b");
    });
  });

  describe("Enter auto-indent", () => {
    it("Enter inserts newline", () => {
      const ctrl = new BlockController(makeCodeBlock("hello"), codeBlockPlugin, bus);
      ctrl.mount(root);
      vi.spyOn(ctrl, "getCursorOffset").mockReturnValue(5);

      dispatchEnter(ctrl);

      expect(ctrl.getBlock().content.text).toBe("hello\n");
    });

    it("Enter preserves indentation from current line", () => {
      const ctrl = new BlockController(makeCodeBlock("  hello"), codeBlockPlugin, bus);
      ctrl.mount(root);
      vi.spyOn(ctrl, "getCursorOffset").mockReturnValue(7);

      dispatchEnter(ctrl);

      expect(ctrl.getBlock().content.text).toBe("  hello\n  ");
    });

    it("Enter preserves indent on multi-line code", () => {
      const ctrl = new BlockController(makeCodeBlock("fn main() {\n    let x = 1;"), codeBlockPlugin, bus);
      ctrl.mount(root);
      vi.spyOn(ctrl, "getCursorOffset").mockReturnValue(26);

      dispatchEnter(ctrl);

      expect(ctrl.getBlock().content.text).toBe("fn main() {\n    let x = 1;\n    ");
    });
  });

  describe("Exit code block (Shift+Enter)", () => {
    function dispatchShiftEnter(ctrl: BlockController): void {
      const event = new KeyboardEvent("keydown", {
        key: "Enter",
        shiftKey: true,
        cancelable: true,
      });
      ctrl.contentEditable!.dispatchEvent(event);
    }

    it("Shift+Enter emits block:split to exit code block", () => {
      const ctrl = new BlockController(makeCodeBlock("hello"), codeBlockPlugin, bus);
      ctrl.mount(root);
      vi.spyOn(ctrl, "getCursorOffset").mockReturnValue(5);

      const handler = vi.fn();
      bus.on("block:split", handler);

      dispatchShiftEnter(ctrl);

      expect(handler).toHaveBeenCalledOnce();
      expect(handler.mock.calls[0][0]).toEqual({
        blockId: "block-1",
        offset: 5,
      });
    });

    it("Shift+Enter at middle splits code block", () => {
      const ctrl = new BlockController(makeCodeBlock("hello world"), codeBlockPlugin, bus);
      ctrl.mount(root);
      vi.spyOn(ctrl, "getCursorOffset").mockReturnValue(5);

      const handler = vi.fn();
      bus.on("block:split", handler);

      dispatchShiftEnter(ctrl);

      expect(handler).toHaveBeenCalledOnce();
      expect(handler.mock.calls[0][0].offset).toBe(5);
    });

    it("plain Enter does NOT exit code block (inserts newline)", () => {
      const ctrl = new BlockController(makeCodeBlock("hello"), codeBlockPlugin, bus);
      ctrl.mount(root);
      vi.spyOn(ctrl, "getCursorOffset").mockReturnValue(5);

      const handler = vi.fn();
      bus.on("block:split", handler);

      dispatchEnter(ctrl);

      expect(handler).not.toHaveBeenCalled();
      expect(ctrl.getBlock().content.text).toBe("hello\n");
    });
  });

  describe("Inline shortcut suppression", () => {
    it("typing _ in code block does NOT trigger italic shortcut", () => {
      const ctrl = new BlockController(makeCodeBlock("_hello"), codeBlockPlugin, bus);
      ctrl.mount(root);
      vi.spyOn(ctrl, "getCursorOffset").mockReturnValue(6);

      dispatchInsertText(ctrl, "_");

      // Should just insert the character, not apply italic
      expect(ctrl.getBlock().content.text).toBe("_hello_");
    });

    it("typing ` in code block does NOT trigger code inline shortcut", () => {
      const ctrl = new BlockController(makeCodeBlock("`code"), codeBlockPlugin, bus);
      ctrl.mount(root);
      vi.spyOn(ctrl, "getCursorOffset").mockReturnValue(5);

      dispatchInsertText(ctrl, "`");

      expect(ctrl.getBlock().content.text).toBe("`code`");
    });
  });

  describe("Language change", () => {
    it("language change event updates metadata", () => {
      const ctrl = new BlockController(makeCodeBlock("const x = 1;", "plain"), codeBlockPlugin, bus);
      ctrl.mount(root);

      const event = new CustomEvent("blx:codeLanguageChange", {
        bubbles: true,
        detail: { language: "javascript" },
      });
      ctrl.container.dispatchEvent(event);

      expect(ctrl.getBlock().metadata.language).toBe("javascript");
    });
  });
});
