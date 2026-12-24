import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { Editor } from "@/editor";
import { AttributedString } from "@/attributed-string";
import type { Block } from "@/types";
import { generateId } from "@/util/id";

describe("Integration: Hash Navigation", () => {
  let root: HTMLElement;
  let editor: Editor;

  const blockId = generateId();

  beforeEach(() => {
    root = document.createElement("div");
    document.body.appendChild(root);
  });

  afterEach(() => {
    editor?.destroy();
    root.remove();
    window.location.hash = "";
  });

  it("scrollToBlock scrolls to and optionally focuses a block", () => {
    editor = new Editor(root, {
      initialBlocks: [
        {
          id: blockId,
          type: "paragraph",
          content: AttributedString.fromPlain("Target"),
          metadata: {},
        },
      ],
    });

    const ctrl = (editor as any).controllerMap.get(blockId);
    const scrollSpy = vi.fn();
    ctrl.container.scrollIntoView = scrollSpy;

    expect(editor.scrollToBlock(blockId)).toBe(true);
    expect(scrollSpy).toHaveBeenCalledWith({ behavior: "smooth", block: "center" });
  });

  it("scrollToBlock returns false for unknown block ID", () => {
    editor = new Editor(root);
    expect(editor.scrollToBlock("nonexistent-id")).toBe(false);
  });

  it("navigates to block on initial hash", () => {
    // Stub scrollIntoView since jsdom doesn't implement it
    Element.prototype.scrollIntoView = vi.fn();

    window.location.hash = `#${blockId}`;

    editor = new Editor(root, {
      initialBlocks: [
        {
          id: blockId,
          type: "paragraph",
          content: AttributedString.fromPlain("Hash target"),
          metadata: {},
        },
      ],
    });

    const ctrl = (editor as any).controllerMap.get(blockId);
    // scrollIntoView should have been called during init
    expect(ctrl.container.scrollIntoView).toHaveBeenCalled();

    // Also responds to hashchange events
    const scrollSpy = vi.fn();
    ctrl.container.scrollIntoView = scrollSpy;
    window.dispatchEvent(new HashChangeEvent("hashchange"));
    expect(scrollSpy).toHaveBeenCalled();
  });

  it("cleans up hashchange listener on destroy", () => {
    editor = new Editor(root);
    const removeSpy = vi.spyOn(window, "removeEventListener");
    editor.destroy();
    expect(removeSpy).toHaveBeenCalledWith("hashchange", expect.any(Function));
    removeSpy.mockRestore();
  });

  it("blocks have UUID IDs when created via addBlock(type)", () => {
    editor = new Editor(root);
    const block = editor.addBlock("paragraph");
    // UUID v4 format
    expect(block.id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
    );
  });

  it("preserves UUID IDs through serialization round-trip", () => {
    editor = new Editor(root);
    const block = editor.addBlock("paragraph");
    const originalId = block.id;

    const json = editor.toJSON();
    editor.destroy();

    const newRoot = document.createElement("div");
    document.body.appendChild(newRoot);
    const restored = Editor.fromJSON(newRoot, json);
    expect(restored.getBlocks()[0].id).toBe(originalId);
    restored.destroy();
    newRoot.remove();
  });

  it("exposes block ID in DOM data attribute", () => {
    editor = new Editor(root);
    const block = editor.addBlock("paragraph");
    const el = root.querySelector(`[data-block-id="${block.id}"]`);
    expect(el).not.toBeNull();
  });
});
