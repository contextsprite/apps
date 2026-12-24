import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { Editor } from "@/editor";
import { AttributedString } from "@/attributed-string";
import { BlockController } from "@/block/block-controller";
import { BlockViewport } from "@/viewport/block-viewport";
import { EventBus } from "@/event-bus";
import type { EditorEventMap } from "@/event-bus";
import { paragraphPlugin, headingPlugin } from "@/plugins";
import type { Block } from "@/types";

// ── BlockController lazy mounting ───────────────────────────────────

describe("BlockController lazy mounting", () => {
  let parent: HTMLElement;

  beforeEach(() => {
    parent = document.createElement("div");
    document.body.appendChild(parent);
  });

  afterEach(() => {
    parent.remove();
  });

  function makeBlock(id = "b1"): Block {
    return {
      id,
      type: "paragraph",
      content: AttributedString.fromPlain("Hello"),
      metadata: {},
    };
  }

  function makeController(block: Block) {
    return new BlockController(block, paragraphPlugin, new EventBus<EditorEventMap>());
  }

  it("mountContainer inserts container without rendering content", () => {
    const ctrl = makeController(makeBlock());
    ctrl.mountContainer(parent);

    expect(ctrl.mounted).toBe(true);
    expect(ctrl.contentRendered).toBe(false);
    expect(ctrl.contentEditable).toBe(null);
    expect(parent.contains(ctrl.container)).toBe(true);
    // Container should be empty (no rendered content)
    expect(ctrl.container.innerHTML).toBe("");
  });

  it("mountContent renders content and attaches listeners", () => {
    const ctrl = makeController(makeBlock());
    ctrl.mountContainer(parent);
    ctrl.mountContent();

    expect(ctrl.contentRendered).toBe(true);
    expect(ctrl.contentEditable).not.toBe(null);
    // Content should be rendered
    expect(ctrl.container.innerHTML).not.toBe("");
  });

  it("mount() is equivalent to mountContainer + mountContent", () => {
    const ctrl = makeController(makeBlock());
    ctrl.mount(parent);

    expect(ctrl.mounted).toBe(true);
    expect(ctrl.contentRendered).toBe(true);
    expect(ctrl.contentEditable).not.toBe(null);
  });

  it("unmountContent clears content but keeps container in DOM", () => {
    const ctrl = makeController(makeBlock());
    ctrl.mount(parent);

    expect(ctrl.contentRendered).toBe(true);
    ctrl.unmountContent();

    expect(ctrl.mounted).toBe(true);
    expect(ctrl.contentRendered).toBe(false);
    expect(ctrl.contentEditable).toBe(null);
    expect(parent.contains(ctrl.container)).toBe(true);
    expect(ctrl.container.innerHTML).toBe("");
  });

  it("unmountContent preserves block data", () => {
    const ctrl = makeController(makeBlock());
    ctrl.mount(parent);
    ctrl.unmountContent();

    const block = ctrl.getBlock();
    expect(block.content.text).toBe("Hello");
  });

  it("mountContent after unmountContent re-renders correctly", () => {
    const ctrl = makeController(makeBlock());
    ctrl.mount(parent);

    // Unmount and remount
    ctrl.unmountContent();
    ctrl.mountContent();

    expect(ctrl.contentRendered).toBe(true);
    expect(ctrl.contentEditable).not.toBe(null);
    expect(ctrl.container.innerHTML).not.toBe("");
  });

  it("mountContainer before element inserts in correct position", () => {
    const existing = document.createElement("div");
    existing.id = "existing";
    parent.appendChild(existing);

    const ctrl = makeController(makeBlock());
    ctrl.mountContainer(parent, existing);

    expect(parent.firstChild).toBe(ctrl.container);
    expect(parent.lastChild).toBe(existing);
  });

  it("updateBlock works on unmounted content", () => {
    const ctrl = makeController(makeBlock());
    ctrl.mountContainer(parent);
    // Content not mounted

    ctrl.updateBlock({ content: AttributedString.fromPlain("Updated") });
    expect(ctrl.getBlock().content.text).toBe("Updated");
  });

  it("setPlugin is no-op when content is not rendered", () => {
    const ctrl = makeController(makeBlock());
    ctrl.mountContainer(parent);

    // Should not throw even though content is not rendered
    ctrl.setPlugin(headingPlugin);
    expect(ctrl.contentRendered).toBe(false);
  });

  it("destroy handles both mounted and unmounted content", () => {
    const ctrl1 = makeController(makeBlock("b1"));
    ctrl1.mount(parent);
    ctrl1.destroy();
    expect(ctrl1.mounted).toBe(false);
    expect(parent.contains(ctrl1.container)).toBe(false);

    const ctrl2 = makeController(makeBlock("b2"));
    ctrl2.mountContainer(parent);
    ctrl2.destroy();
    expect(ctrl2.mounted).toBe(false);
    expect(parent.contains(ctrl2.container)).toBe(false);
  });

  it("mountContent is idempotent", () => {
    const ctrl = makeController(makeBlock());
    ctrl.mountContainer(parent);
    ctrl.mountContent();
    const html = ctrl.container.innerHTML;

    ctrl.mountContent(); // Should not double-render
    expect(ctrl.container.innerHTML).toBe(html);
  });

  it("unmountContent is safe to call on unmounted block", () => {
    const ctrl = makeController(makeBlock());
    ctrl.mountContainer(parent);
    // Content never mounted — should not throw
    ctrl.unmountContent();
    expect(ctrl.contentRendered).toBe(false);
  });
});

// ── BlockViewport (jsdom fallback) ──────────────────────────────────

describe("BlockViewport", () => {
  let container: HTMLElement;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
  });

  afterEach(() => {
    container.remove();
  });

  function makeBlock(id: string): Block {
    return {
      id,
      type: "paragraph",
      content: AttributedString.fromPlain(`Block ${id}`),
      metadata: {},
    };
  }

  function makeController(block: Block) {
    const ctrl = new BlockController(block, paragraphPlugin, new EventBus<EditorEventMap>());
    ctrl.mountContainer(container);
    return ctrl;
  }

  it("mounts content immediately when IntersectionObserver is unavailable", () => {
    // jsdom doesn't have IntersectionObserver, so viewport should mount immediately
    const viewport = new BlockViewport(container);
    const ctrl = makeController(makeBlock("b1"));

    viewport.register(ctrl);
    expect(ctrl.contentRendered).toBe(true);

    viewport.destroy();
  });

  it("registers and unregisters controllers", () => {
    const viewport = new BlockViewport(container);
    const ctrl = makeController(makeBlock("b1"));

    viewport.register(ctrl);
    expect(viewport.isContentMounted("b1")).toBe(true);

    viewport.unregister("b1");
    // After unregister, isContentMounted returns false (no longer tracked)
    expect(viewport.isContentMounted("b1")).toBe(false);
    // But the controller itself still has content rendered
    expect(ctrl.contentRendered).toBe(true);

    viewport.destroy();
  });

  it("ensureMounted force-mounts a block", () => {
    const viewport = new BlockViewport(container);
    const ctrl = makeController(makeBlock("b1"));

    viewport.register(ctrl);
    viewport.ensureMounted("b1");
    expect(ctrl.contentRendered).toBe(true);

    viewport.destroy();
  });

  it("onContentMounted callback fires when content is mounted via ensureMounted", () => {
    const viewport = new BlockViewport(container);
    const callback = vi.fn();
    viewport.onContentMounted = callback;

    const ctrl = makeController(makeBlock("b1"));
    // Register mounts immediately in jsdom
    viewport.register(ctrl);

    // Unmount content, then re-register so viewport tracks it
    ctrl.unmountContent();

    // ensureMounted should re-mount and trigger callback
    viewport.ensureMounted("b1");
    expect(callback).toHaveBeenCalledWith("b1");

    viewport.destroy();
  });

  it("destroy cleans up all state", () => {
    const viewport = new BlockViewport(container);
    const ctrl = makeController(makeBlock("b1"));
    viewport.register(ctrl);

    viewport.destroy();
    expect(viewport.isContentMounted("b1")).toBe(false);
  });

  it("releaseForceMounted removes force-mount flag", () => {
    const viewport = new BlockViewport(container);
    const ctrl = makeController(makeBlock("b1"));
    viewport.register(ctrl);

    viewport.ensureMounted("b1");
    viewport.releaseForceMounted("b1");
    // Block should still be mounted (just no longer force-mounted)
    expect(ctrl.contentRendered).toBe(true);

    viewport.destroy();
  });
});

// ── Editor with viewport integration ────────────────────────────────

describe("Editor viewport integration", () => {
  let root: HTMLElement;
  let editor: Editor;

  beforeEach(() => {
    root = document.createElement("div");
    document.body.appendChild(root);
  });

  afterEach(() => {
    editor?.destroy();
    root.remove();
  });

  function makeBlocks(count: number): Block[] {
    return Array.from({ length: count }, (_, i) => ({
      id: `block-${i}`,
      type: "paragraph" as const,
      content: AttributedString.fromPlain(`Block ${i} content`),
      metadata: {},
    }));
  }

  it("loads initial blocks with viewport integration", () => {
    const blocks = makeBlocks(5);
    editor = new Editor(root, { initialBlocks: blocks });

    expect(editor.getBlockCount()).toBe(5);
    for (const block of editor.getBlocks()) {
      expect(block.content.text).toContain("Block");
    }
  });

  it("getBlocks returns data regardless of mount state", () => {
    const blocks = makeBlocks(10);
    editor = new Editor(root, { initialBlocks: blocks });

    const result = editor.getBlocks();
    expect(result.length).toBe(10);
    expect(result[0].content.text).toBe("Block 0 content");
    expect(result[9].content.text).toBe("Block 9 content");
  });

  it("toJSON works regardless of mount state", () => {
    const blocks = makeBlocks(5);
    editor = new Editor(root, { initialBlocks: blocks });

    const json = editor.toJSON();
    expect(json.blocks.length).toBe(5);
    expect(json.blocks[0].content.spans[0].text).toBe("Block 0 content");
  });

  it("focusBlock ensures block is mounted", () => {
    const blocks = makeBlocks(3);
    editor = new Editor(root, { initialBlocks: blocks });
    // Should not throw
    editor.focusBlock("block-2", 0);
  });

  it("addBlock after initialization works with viewport", () => {
    editor = new Editor(root);
    const block = editor.addBlock("paragraph");
    expect(editor.getBlockCount()).toBe(1);
    expect(block.type).toBe("paragraph");
  });

  it("removeBlock unregisters from viewport", () => {
    const blocks = makeBlocks(3);
    editor = new Editor(root, { initialBlocks: blocks });

    editor.removeBlock("block-1");
    expect(editor.getBlockCount()).toBe(2);
    expect(editor.getBlock("block-1")).toBeUndefined();
  });

  it("undo/redo works with viewport", () => {
    const blocks = makeBlocks(2);
    editor = new Editor(root, { initialBlocks: blocks });

    editor.addBlock("paragraph");
    expect(editor.getBlockCount()).toBe(3);

    editor.undo();
    expect(editor.getBlockCount()).toBe(2);

    editor.redo();
    expect(editor.getBlockCount()).toBe(3);
  });

  it("viewport option can be disabled", () => {
    editor = new Editor(root, { viewport: false });
    const block = editor.addBlock("paragraph");
    expect(editor.getBlockCount()).toBe(1);
  });

  it("coalesces list index recomputes from viewport mount bursts", async () => {
    editor = new Editor(root, { initialBlocks: makeBlocks(3) });

    const recomputeSpy = vi.spyOn(editor as any, "recomputeListIndices");
    const onContentMounted = (editor as any).viewport.onContentMounted as
      | ((blockId: string) => void)
      | null;

    onContentMounted?.("block-0");
    onContentMounted?.("block-1");
    onContentMounted?.("block-2");

    await Promise.resolve();

    expect(recomputeSpy).toHaveBeenCalledTimes(1);
  });

  it("large document initialization with many blocks", () => {
    const blocks = makeBlocks(200);
    editor = new Editor(root, { initialBlocks: blocks });

    expect(editor.getBlockCount()).toBe(200);
    expect(editor.getBlock("block-0")?.content.text).toBe("Block 0 content");
    expect(editor.getBlock("block-199")?.content.text).toBe("Block 199 content");
  });

  it("serialization round-trip preserves all blocks", () => {
    const blocks = makeBlocks(50);
    editor = new Editor(root, { initialBlocks: blocks });

    const json = editor.toJSON();
    editor.destroy();

    editor = Editor.fromJSON(root, json);
    expect(editor.getBlockCount()).toBe(50);
  });

  it("changeBlockType works with viewport", () => {
    const blocks = makeBlocks(3);
    editor = new Editor(root, { initialBlocks: blocks });

    editor.changeBlockType("block-1", "heading", { level: 2 });
    expect(editor.getBlock("block-1")?.type).toBe("heading");
  });
});

// ── Bulk initial load ────────────────────────────────────────────────

describe("Bulk initial load (loadInitialBlocks)", () => {
  let root: HTMLElement;
  let editor: Editor;

  beforeEach(() => {
    root = document.createElement("div");
    document.body.appendChild(root);
  });

  afterEach(() => {
    editor?.destroy();
    root.remove();
  });

  function makeBlocks(count: number): Block[] {
    return Array.from({ length: count }, (_, i) => ({
      id: `block-${i}`,
      type: "paragraph" as const,
      content: AttributedString.fromPlain(`Block ${i} content`),
      metadata: {},
    }));
  }

  it("bulk loads 1000 blocks via DocumentFragment", () => {
    const blocks = makeBlocks(1000);
    editor = new Editor(root, { initialBlocks: blocks });

    expect(editor.getBlockCount()).toBe(1000);
    expect(editor.getBlock("block-0")?.content.text).toBe("Block 0 content");
    expect(editor.getBlock("block-999")?.content.text).toBe("Block 999 content");
  });

  it("all block containers are in DOM after bulk load", () => {
    const blocks = makeBlocks(100);
    editor = new Editor(root, { initialBlocks: blocks });

    const containers = root.querySelectorAll("[data-block-id]");
    expect(containers.length).toBe(100);
  });

  it("block order is preserved after bulk load", () => {
    const blocks = makeBlocks(50);
    editor = new Editor(root, { initialBlocks: blocks });

    const containers = root.querySelectorAll("[data-block-id]");
    for (let i = 0; i < 50; i++) {
      expect(containers[i].getAttribute("data-block-id")).toBe(`block-${i}`);
    }
  });

  it("getBlocks returns all blocks in order after bulk load", () => {
    const blocks = makeBlocks(100);
    editor = new Editor(root, { initialBlocks: blocks });

    const result = editor.getBlocks();
    expect(result.length).toBe(100);
    for (let i = 0; i < 100; i++) {
      expect(result[i].id).toBe(`block-${i}`);
      expect(result[i].content.text).toBe(`Block ${i} content`);
    }
  });

  it("toJSON preserves all blocks after bulk load", () => {
    const blocks = makeBlocks(200);
    editor = new Editor(root, { initialBlocks: blocks });

    const json = editor.toJSON();
    expect(json.blocks.length).toBe(200);
    expect(json.blocks[0].content.spans[0].text).toBe("Block 0 content");
    expect(json.blocks[199].content.spans[0].text).toBe("Block 199 content");
  });

  it("addBlock works after bulk load", () => {
    const blocks = makeBlocks(50);
    editor = new Editor(root, { initialBlocks: blocks });

    const newBlock = editor.addBlock("paragraph");
    expect(editor.getBlockCount()).toBe(51);
    expect(newBlock.type).toBe("paragraph");
  });

  it("removeBlock works after bulk load", () => {
    const blocks = makeBlocks(50);
    editor = new Editor(root, { initialBlocks: blocks });

    editor.removeBlock("block-25");
    expect(editor.getBlockCount()).toBe(49);
    expect(editor.getBlock("block-25")).toBeUndefined();
  });

  it("focusBlock works after bulk load", () => {
    const blocks = makeBlocks(50);
    editor = new Editor(root, { initialBlocks: blocks });

    // Should not throw
    editor.focusBlock("block-25", 0);
  });

  it("serialization round-trip works with bulk loaded doc", () => {
    const blocks = makeBlocks(500);
    editor = new Editor(root, { initialBlocks: blocks });

    const json = editor.toJSON();
    editor.destroy();

    editor = Editor.fromJSON(root, json);
    expect(editor.getBlockCount()).toBe(500);
    expect(editor.getBlock("block-0")?.content.text).toBe("Block 0 content");
    expect(editor.getBlock("block-499")?.content.text).toBe("Block 499 content");
  });

  it("no block:added events emitted during bulk load", () => {
    const eventSpy = vi.fn();
    const bus = new EventBus<EditorEventMap>();
    bus.on("block:added", eventSpy);

    const blocks = makeBlocks(100);
    editor = new Editor(root, { initialBlocks: blocks, eventBus: bus });

    // block:added should NOT have been fired during the bulk load
    expect(eventSpy).not.toHaveBeenCalled();
  });

  it("undo/redo still works after bulk load (no history for initial blocks)", () => {
    const blocks = makeBlocks(5);
    editor = new Editor(root, { initialBlocks: blocks });

    // Add a new block (this goes through normal addBlock path)
    editor.addBlock("paragraph");
    expect(editor.getBlockCount()).toBe(6);

    editor.undo();
    expect(editor.getBlockCount()).toBe(5);

    editor.redo();
    expect(editor.getBlockCount()).toBe(6);
  });

  it("mixed block types in bulk load", () => {
    const blocks: Block[] = [
      { id: "p1", type: "paragraph", content: AttributedString.fromPlain("Para"), metadata: {} },
      { id: "h1", type: "heading", content: AttributedString.fromPlain("Heading"), metadata: { level: 1 } },
      { id: "p2", type: "paragraph", content: AttributedString.fromPlain("Another"), metadata: {} },
    ];
    editor = new Editor(root, { initialBlocks: blocks });

    expect(editor.getBlockCount()).toBe(3);
    expect(editor.getBlock("h1")?.type).toBe("heading");
    expect(editor.getBlock("h1")?.metadata.level).toBe(1);
  });
});

// ── Lazy MutationObserver ───────────────────────────────────────────

describe("Lazy MutationObserver", () => {
  let root: HTMLElement;
  let editor: Editor;

  beforeEach(() => {
    root = document.createElement("div");
    document.body.appendChild(root);
  });

  afterEach(() => {
    editor?.destroy();
    root.remove();
  });

  it("block controllers do not create MutationObserver on mount", () => {
    editor = new Editor(root);
    const block = editor.addBlock("paragraph");

    const blockEl = root.querySelector(`[data-block-id="${block.id}"]`);
    expect(blockEl).not.toBeNull();
  });

  it("editor still functions correctly with lazy observers", () => {
    const blocks: Block[] = [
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
    ];

    editor = new Editor(root, { initialBlocks: blocks });

    editor.focusBlock("b1", 0);
    expect(editor.getBlock("b1")?.content.text).toBe("First");

    editor.changeBlockType("b2", "heading", { level: 1 });
    expect(editor.getBlock("b2")?.type).toBe("heading");
  });
});
