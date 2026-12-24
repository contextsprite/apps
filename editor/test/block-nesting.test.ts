import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { Editor } from "@/editor";
import { BlockController } from "@/block";
import { EventBus } from "@/event-bus";
import type { EditorEventMap } from "@/event-bus";
import { AttributedString } from "@/attributed-string";
import { paragraphPlugin, listPlugin } from "@/plugins";
import type { Block } from "@/types";

// ── Tab/Shift+Tab emitting indent/outdent ────────────────────

describe("BlockController — Tab/Shift+Tab indent/outdent", () => {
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

  it("emits block:indent on Tab", () => {
    const ctrl = new BlockController(makeBlock("Hello"), paragraphPlugin, bus);
    ctrl.mount(root);

    const handler = vi.fn();
    bus.on("block:indent", handler);

    const event = new KeyboardEvent("keydown", {
      key: "Tab",
      cancelable: true,
    });
    ctrl.contentEditable!.dispatchEvent(event);

    expect(handler).toHaveBeenCalledOnce();
    expect(handler.mock.calls[0][0]).toEqual({ blockId: "block-1" });
    expect(event.defaultPrevented).toBe(true);
  });

  it("emits block:outdent on Shift+Tab", () => {
    const ctrl = new BlockController(makeBlock("Hello"), paragraphPlugin, bus);
    ctrl.mount(root);

    const handler = vi.fn();
    bus.on("block:outdent", handler);

    const event = new KeyboardEvent("keydown", {
      key: "Tab",
      shiftKey: true,
      cancelable: true,
    });
    ctrl.contentEditable!.dispatchEvent(event);

    expect(handler).toHaveBeenCalledOnce();
    expect(handler.mock.calls[0][0]).toEqual({ blockId: "block-1" });
    expect(event.defaultPrevented).toBe(true);
  });
});

// ── Editor indent/outdent ───────────────────────────────────────

describe("Editor — block nesting", () => {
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
        type: "list",
        content: AttributedString.fromPlain("Beta"),
        metadata: { ordered: false },
      },
      {
        id: "b3",
        type: "list",
        content: AttributedString.fromPlain("Gamma"),
        metadata: { ordered: false },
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

  it("indent sets indentLevel to 1", () => {
    editor.bus.emit("block:indent", { blockId: "b2" });
    const block = editor.getBlock("b2")!;
    expect(block.metadata.indentLevel).toBe(1);
  });

  it("indent applies visual margin to container", () => {
    editor.bus.emit("block:indent", { blockId: "b2" });
    const container = root.querySelector('[data-block-id="b2"]') as HTMLElement;
    expect(container.style.marginInlineStart).toBe("28px");
    expect(container.dataset.indentLevel).toBe("1");
  });

  it("indent respects max level (3)", () => {
    // Must indent b1 first so b2 can go past level 1 (sibling constraint)
    editor.bus.emit("block:indent", { blockId: "b1" }); // b1: 0 → 1
    editor.bus.emit("block:indent", { blockId: "b2" }); // b2: 0 → 1 (b1 at 1, max=2)
    editor.bus.emit("block:indent", { blockId: "b1" }); // b1: 1 → 2
    editor.bus.emit("block:indent", { blockId: "b2" }); // b2: 1 → 2 (b1 at 2, max=3)
    editor.bus.emit("block:indent", { blockId: "b1" }); // b1: 2 → 3
    editor.bus.emit("block:indent", { blockId: "b2" }); // b2: 2 → 3 (b1 at 3, max=3 — also hits absolute max)
    expect(editor.getBlock("b2")!.metadata.indentLevel).toBe(3);

    // Fourth indent should be a no-op (already at max level 3)
    editor.bus.emit("block:indent", { blockId: "b2" });
    expect(editor.getBlock("b2")!.metadata.indentLevel).toBe(3);
  });

  it("indent cannot exceed previous sibling level + 1", () => {
    // b2 is at level 0, b3 follows b2
    // b3 can indent to 1 (b2 is at 0, so 0+1=1 is the max for b3)
    editor.bus.emit("block:indent", { blockId: "b3" });
    expect(editor.getBlock("b3")!.metadata.indentLevel).toBe(1);

    // b3 cannot indent to 2 because b2 is still at 0
    editor.bus.emit("block:indent", { blockId: "b3" });
    expect(editor.getBlock("b3")!.metadata.indentLevel).toBe(1);

    // But if we indent b2 first, then b3 can go deeper
    editor.bus.emit("block:indent", { blockId: "b2" });
    editor.bus.emit("block:indent", { blockId: "b3" });
    expect(editor.getBlock("b3")!.metadata.indentLevel).toBe(2);
  });

  it("outdent decreases indentLevel", () => {
    // Must indent b1 first so b2 can reach level 2 (sibling constraint)
    editor.bus.emit("block:indent", { blockId: "b1" }); // b1: 0 → 1
    editor.bus.emit("block:indent", { blockId: "b2" }); // b2: 0 → 1 (b1 at 1, max=2)
    editor.bus.emit("block:indent", { blockId: "b2" }); // b2: 1 → 2
    expect(editor.getBlock("b2")!.metadata.indentLevel).toBe(2);

    editor.bus.emit("block:outdent", { blockId: "b2" });
    expect(editor.getBlock("b2")!.metadata.indentLevel).toBe(1);
  });

  it("outdent at level 0 is a no-op", () => {
    editor.bus.emit("block:outdent", { blockId: "b2" });
    const block = editor.getBlock("b2")!;
    expect(block.metadata.indentLevel ?? 0).toBe(0);
  });

  it("outdent removes visual margin", () => {
    editor.bus.emit("block:indent", { blockId: "b2" });
    editor.bus.emit("block:outdent", { blockId: "b2" });

    const container = root.querySelector('[data-block-id="b2"]') as HTMLElement;
    expect(container.style.marginInlineStart).toBe("");
    expect(container.dataset.indentLevel).toBeUndefined();
  });
});

// ── Enter/Backspace with nesting ────────────────────────────────

describe("Editor — Enter/Backspace with nesting", () => {
  let root: HTMLElement;
  let editor: Editor;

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

  it("new block inherits indent level from split", () => {
    editor = new Editor(root, {
      initialBlocks: [
        {
          id: "b1",
          type: "list",
          content: AttributedString.fromPlain("item"),
          metadata: { ordered: false, indentLevel: 2 },
        },
      ],
    });

    // Split at offset 2 (mid-word)
    editor.bus.emit("block:split", { blockId: "b1", offset: 2 });

    // Should now have 2 blocks, both at indent level 2
    expect(editor.getBlockCount()).toBe(2);
    const newBlock = editor.getBlockAt(1)!;
    expect(newBlock.metadata.indentLevel).toBe(2);
    expect(newBlock.content.text).toBe("em");
  });

  it("Enter on empty nested list item outdents instead of converting to paragraph", () => {
    editor = new Editor(root, {
      initialBlocks: [
        {
          id: "b1",
          type: "list",
          content: AttributedString.empty(),
          metadata: { ordered: false, indentLevel: 2 },
        },
      ],
    });

    editor.bus.emit("block:split", { blockId: "b1", offset: 0 });

    // Should outdent to level 1, NOT convert to paragraph
    expect(editor.getBlockCount()).toBe(1);
    const block = editor.getBlock("b1")!;
    expect(block.type).toBe("list");
    expect(block.metadata.indentLevel).toBe(1);
  });

  it("Enter on empty level-0 list converts to paragraph", () => {
    editor = new Editor(root, {
      initialBlocks: [
        {
          id: "b1",
          type: "list",
          content: AttributedString.empty(),
          metadata: { ordered: false },
        },
      ],
    });

    editor.bus.emit("block:split", { blockId: "b1", offset: 0 });

    const block = editor.getBlock("b1")!;
    expect(block.type).toBe("paragraph");
  });

  it("Backspace at start of indented block outdents", () => {
    editor = new Editor(root, {
      initialBlocks: [
        {
          id: "b1",
          type: "paragraph",
          content: AttributedString.fromPlain("text"),
          metadata: { indentLevel: 1 },
        },
      ],
    });

    editor.bus.emit("block:merge", { blockId: "b1", direction: "backward" });

    const block = editor.getBlock("b1")!;
    expect(block.metadata.indentLevel).toBe(0);
  });
});

// ── List bullet cycling ─────────────────────────────────────────

describe("List plugin — bullet/number cycling by indent level", () => {
  let container: HTMLElement;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
  });

  afterEach(() => {
    container.remove();
  });

  it("unordered list cycles disc → circle → square", () => {
    const content = AttributedString.fromPlain("item");

    listPlugin.render(container, content, { ordered: false, indentLevel: 0 });
    let list = container.querySelector("ul") as HTMLElement;
    expect(list.style.listStyleType).toBe("disc");

    listPlugin.render(container, content, { ordered: false, indentLevel: 1 });
    list = container.querySelector("ul") as HTMLElement;
    expect(list.style.listStyleType).toBe("circle");

    listPlugin.render(container, content, { ordered: false, indentLevel: 2 });
    list = container.querySelector("ul") as HTMLElement;
    expect(list.style.listStyleType).toBe("square");
  });

  it("ordered list cycles decimal → lower-alpha → lower-roman", () => {
    const content = AttributedString.fromPlain("item");

    listPlugin.render(container, content, { ordered: true, indentLevel: 0 });
    let list = container.querySelector("ol") as HTMLElement;
    expect(list.style.listStyleType).toBe("decimal");

    listPlugin.render(container, content, { ordered: true, indentLevel: 1 });
    list = container.querySelector("ol") as HTMLElement;
    expect(list.style.listStyleType).toBe("lower-alpha");

    listPlugin.render(container, content, { ordered: true, indentLevel: 2 });
    list = container.querySelector("ol") as HTMLElement;
    expect(list.style.listStyleType).toBe("lower-roman");
  });
});

// ── Type conversion preserves indent ────────────────────────────

describe("Editor — type conversion preserves indent level", () => {
  let root: HTMLElement;
  let editor: Editor;

  beforeEach(() => {
    if (!HTMLElement.prototype.scrollIntoView) {
      HTMLElement.prototype.scrollIntoView = vi.fn();
    }
    root = document.createElement("div");
    document.body.appendChild(root);
    editor = new Editor(root, {
      initialBlocks: [
        {
          id: "b1",
          type: "list",
          content: AttributedString.fromPlain("item"),
          metadata: { ordered: false, indentLevel: 2 },
        },
      ],
    });
  });

  afterEach(() => {
    editor.destroy();
    root.remove();
  });

  it("preserves indentLevel when converting list to heading", () => {
    editor.changeBlockType("b1", "heading", { level: 2 });
    const block = editor.getBlock("b1")!;
    expect(block.type).toBe("heading");
    expect(block.metadata.indentLevel).toBe(2);
    expect(block.metadata.level).toBe(2);
  });

  it("preserves indentLevel when converting list to paragraph", () => {
    editor.changeBlockType("b1", "paragraph");
    const block = editor.getBlock("b1")!;
    expect(block.type).toBe("paragraph");
    expect(block.metadata.indentLevel).toBe(2);
  });
});

// ── Serialization round-trip ────────────────────────────────────

describe("Block nesting — serialization round-trip", () => {
  let root: HTMLElement;

  beforeEach(() => {
    if (!HTMLElement.prototype.scrollIntoView) {
      HTMLElement.prototype.scrollIntoView = vi.fn();
    }
    root = document.createElement("div");
    document.body.appendChild(root);
  });

  afterEach(() => {
    root.remove();
  });

  it("preserves indentLevel through JSON round-trip", () => {
    const editor1 = new Editor(root, {
      initialBlocks: [
        {
          id: "b1",
          type: "list",
          content: AttributedString.fromPlain("nested"),
          metadata: { ordered: false, indentLevel: 2 },
        },
      ],
    });

    const json = editor1.toJSON();
    editor1.destroy();

    const root2 = document.createElement("div");
    document.body.appendChild(root2);
    const editor2 = Editor.fromJSON(root2, json);

    const block = editor2.getBlock("b1")!;
    expect(block.metadata.indentLevel).toBe(2);
    expect(block.content.text).toBe("nested");

    editor2.destroy();
    root2.remove();
  });
});
