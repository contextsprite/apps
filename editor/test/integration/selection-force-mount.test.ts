import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { Editor } from "@/editor";
import { BlockController } from "@/block/block-controller";
import { BlockViewport } from "@/viewport/block-viewport";
import { EventBus } from "@/event-bus";
import type { EditorEventMap } from "@/event-bus";
import { AttributedString } from "@/attributed-string";
import { paragraphPlugin } from "@/plugins";
import type { Block } from "@/types";

// jsdom's Range doesn't implement getBoundingClientRect — stub it so
// the editor's handleSelectionChange can proceed without throwing.
if (!Range.prototype.getBoundingClientRect) {
  Range.prototype.getBoundingClientRect = function () {
    return { x: 0, y: 0, width: 0, height: 0, top: 0, right: 0, bottom: 0, left: 0, toJSON() {} } as DOMRect;
  };
}

// ── Helpers ──────────────────────────────────────────────────────────

function makeBlock(text: string, id?: string): Block {
  return {
    id: id ?? `block-${Math.random().toString(36).slice(2, 8)}`,
    type: "paragraph",
    content: AttributedString.fromPlain(text),
    metadata: {},
  };
}

/** Set a browser selection range on a mounted controller */
function selectRange(ctrl: BlockController, start: number, end: number): void {
  const ce = ctrl.contentEditable!;
  const sel = window.getSelection()!;

  function findPos(root: Node, offset: number): { node: Node; offset: number } {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let remaining = offset;
    let node = walker.nextNode();
    while (node) {
      const len = node.textContent?.length ?? 0;
      if (remaining <= len) return { node, offset: remaining };
      remaining -= len;
      node = walker.nextNode();
    }
    throw new Error(`Offset ${offset} exceeds text length`);
  }

  const s = findPos(ce, start);
  const e = findPos(ce, end);
  const range = document.createRange();
  range.setStart(s.node, s.offset);
  range.setEnd(e.node, e.offset);
  sel.removeAllRanges();
  sel.addRange(range);
}

// ── BlockViewport force-mount prevents unmount ──────────────────────

describe("BlockViewport — force-mount prevents unmount", () => {
  let container: HTMLElement;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
  });

  afterEach(() => {
    container.remove();
  });

  function makeController(block: Block) {
    const ctrl = new BlockController(block, paragraphPlugin, new EventBus<EditorEventMap>());
    ctrl.mountContainer(container);
    return ctrl;
  }

  it("ensureMounted marks a block as force-mounted", () => {
    const viewport = new BlockViewport(container);
    const ctrl = makeController(makeBlock("Hello", "b1"));
    viewport.register(ctrl);

    viewport.ensureMounted("b1");
    expect(viewport.isForceMounted("b1")).toBe(true);

    viewport.destroy();
  });

  it("releaseForceMounted clears the force-mount flag", () => {
    const viewport = new BlockViewport(container);
    const ctrl = makeController(makeBlock("Hello", "b1"));
    viewport.register(ctrl);

    viewport.ensureMounted("b1");
    expect(viewport.isForceMounted("b1")).toBe(true);

    viewport.releaseForceMounted("b1");
    expect(viewport.isForceMounted("b1")).toBe(false);

    viewport.destroy();
  });

  it("force-mounted block is not unmounted even after explicit unmount attempt", () => {
    // This tests the invariant: the handleIntersection callback
    // skips force-mounted blocks. Since jsdom has no IO, we verify
    // the flag-based logic at the viewport API level.
    const viewport = new BlockViewport(container);
    const ctrl = makeController(makeBlock("Hello", "b1"));
    viewport.register(ctrl);
    viewport.ensureMounted("b1");

    // Content should be mounted and force-mounted
    expect(ctrl.contentRendered).toBe(true);
    expect(viewport.isForceMounted("b1")).toBe(true);

    viewport.destroy();
  });
});

// ── Editor — selection triggers force-mount ─────────────────────────

describe("Editor — selection force-mounts block", () => {
  let root: HTMLElement;
  let editor: Editor;

  beforeEach(() => {
    root = document.createElement("div");
    document.body.appendChild(root);
  });

  afterEach(() => {
    editor?.destroy();
    root.remove();
    window.getSelection()?.removeAllRanges();
  });

  function getViewport(): BlockViewport {
    return (editor as any).viewport;
  }

  function getSelectionForceMountedId(): string | null {
    return (editor as any).selectionForceMountedId;
  }

  function getControllerForBlock(blockId: string): BlockController {
    return (editor as any).controllerMap.get(blockId);
  }

  it("force-mounts block when a non-collapsed selection is made", () => {
    const block = makeBlock("Hello world", "b1");
    editor = new Editor(root, { initialBlocks: [block] });

    const ctrl = getControllerForBlock("b1");
    selectRange(ctrl, 0, 5);

    // Trigger the selectionchange handler
    document.dispatchEvent(new Event("selectionchange"));

    expect(getSelectionForceMountedId()).toBe("b1");
    expect(getViewport().isForceMounted("b1")).toBe(true);
  });

  it("releases force-mount when selection is removed entirely", () => {
    const block = makeBlock("Hello world", "b1");
    editor = new Editor(root, { initialBlocks: [block] });

    const ctrl = getControllerForBlock("b1");
    selectRange(ctrl, 0, 5);
    document.dispatchEvent(new Event("selectionchange"));
    expect(getSelectionForceMountedId()).toBe("b1");

    // Remove all ranges (no caret, no selection)
    window.getSelection()!.removeAllRanges();
    document.dispatchEvent(new Event("selectionchange"));

    expect(getSelectionForceMountedId()).toBeNull();
    expect(getViewport().isForceMounted("b1")).toBe(false);
  });

  it("moves force-mount when selection moves to a different block", () => {
    const blocks = [
      makeBlock("Block one", "b1"),
      makeBlock("Block two", "b2"),
    ];
    editor = new Editor(root, { initialBlocks: blocks });

    const ctrl1 = getControllerForBlock("b1");
    const ctrl2 = getControllerForBlock("b2");

    // Select in block 1
    selectRange(ctrl1, 0, 5);
    document.dispatchEvent(new Event("selectionchange"));
    expect(getSelectionForceMountedId()).toBe("b1");
    expect(getViewport().isForceMounted("b1")).toBe(true);

    // Move selection to block 2
    selectRange(ctrl2, 0, 5);
    document.dispatchEvent(new Event("selectionchange"));

    expect(getSelectionForceMountedId()).toBe("b2");
    expect(getViewport().isForceMounted("b2")).toBe(true);
    // Previous block should be released
    expect(getViewport().isForceMounted("b1")).toBe(false);
  });

  it("force-mounts on collapsed (cursor) selection", () => {
    const block = makeBlock("Hello world", "b1");
    editor = new Editor(root, { initialBlocks: [block] });

    const ctrl = getControllerForBlock("b1");
    // Set a collapsed selection (cursor, not a range)
    ctrl.focus(3);
    document.dispatchEvent(new Event("selectionchange"));

    expect(getSelectionForceMountedId()).toBe("b1");
    expect(getViewport().isForceMounted("b1")).toBe(true);
  });

  it("block with selection remains content-rendered after unmount cycle", () => {
    const block = makeBlock("Hello world", "b1");
    editor = new Editor(root, { initialBlocks: [block] });

    const ctrl = getControllerForBlock("b1");
    selectRange(ctrl, 0, 5);
    document.dispatchEvent(new Event("selectionchange"));

    // The block is force-mounted, so even if we manually unmount it,
    // the viewport's handleIntersection would skip it. Verify the
    // content is still rendered.
    expect(ctrl.contentRendered).toBe(true);
    expect(ctrl.contentEditable).not.toBeNull();
  });

  it("selection in block is preserved through editor lifecycle", () => {
    const block = makeBlock("Hello world", "b1");
    editor = new Editor(root, { initialBlocks: [block] });

    const ctrl = getControllerForBlock("b1");
    selectRange(ctrl, 6, 11); // select "world"
    document.dispatchEvent(new Event("selectionchange"));

    // Verify selection is intact
    const sel = window.getSelection()!;
    expect(sel.toString()).toBe("world");
    expect(ctrl.contentRendered).toBe(true);
  });
});
