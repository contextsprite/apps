import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { BlockController } from "@/block";
import { EventBus } from "@/event-bus";
import type { EditorEventMap } from "@/event-bus";
import { AttributedString } from "@/attributed-string";
import { paragraphPlugin, headingPlugin } from "@/plugins";
import type { Block } from "@/types";

describe("Heading task shortcut", () => {
  let root: HTMLElement;
  let bus: EventBus<EditorEventMap>;

  function makeBlock(type: string, content: string, metadata: Record<string, unknown> = {}, id = "block-1"): Block {
    return {
      id,
      type,
      content: content ? AttributedString.fromPlain(content) : AttributedString.empty(),
      metadata,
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

  it("#[] + space converts paragraph to task heading", () => {
    const ctrl = new BlockController(makeBlock("paragraph", "#[]"), paragraphPlugin, bus);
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

  it("##[] + space converts paragraph to task h2", () => {
    const ctrl = new BlockController(makeBlock("paragraph", "##[]"), paragraphPlugin, bus);
    ctrl.mount(root);
    vi.spyOn(ctrl, "getCursorOffset").mockReturnValue(4);

    const handler = vi.fn();
    bus.on("block:convertType", handler);

    dispatchInsertText(ctrl, " ");

    expect(handler).toHaveBeenCalledOnce();
    expect(handler.mock.calls[0][0].metadata).toEqual({ level: 2, taskStatus: "todo" });
  });

  it("[] + space in heading adds taskStatus", () => {
    const ctrl = new BlockController(makeBlock("heading", "[]", { level: 2 }), headingPlugin, bus);
    ctrl.mount(root);
    vi.spyOn(ctrl, "getCursorOffset").mockReturnValue(2);

    dispatchInsertText(ctrl, " ");

    const block = ctrl.getBlock();
    expect(block.content.text).toBe("");
    expect(block.metadata.taskStatus).toBe("todo");
  });

  it("[] + space in heading with existing content preserves content", () => {
    const ctrl = new BlockController(makeBlock("heading", "[]My Heading", { level: 2 }), headingPlugin, bus);
    ctrl.mount(root);
    vi.spyOn(ctrl, "getCursorOffset").mockReturnValue(2);

    dispatchInsertText(ctrl, " ");

    const block = ctrl.getBlock();
    expect(block.content.text).toBe("My Heading");
    expect(block.metadata.taskStatus).toBe("todo");
  });

  it("does not trigger [] shortcut when heading already has taskStatus", () => {
    const ctrl = new BlockController(makeBlock("heading", "[]", { level: 1, taskStatus: "done" }), headingPlugin, bus);
    ctrl.mount(root);
    vi.spyOn(ctrl, "getCursorOffset").mockReturnValue(2);

    dispatchInsertText(ctrl, " ");

    // Should have inserted the space normally, not triggered the shortcut
    const block = ctrl.getBlock();
    expect(block.metadata.taskStatus).toBe("done");
    expect(block.content.text).toBe("[] ");
  });
});
