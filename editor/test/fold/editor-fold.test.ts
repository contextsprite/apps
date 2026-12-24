import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { Editor } from "@/editor";
import { AttributedString } from "@/attributed-string";
import type { Block } from "@/types";

function h(id: string, level: number): Block {
  return { id, type: "heading", content: AttributedString.fromPlain(`H${level}`), metadata: { level } };
}

function p(id: string): Block {
  return { id, type: "paragraph", content: AttributedString.fromPlain("text"), metadata: {} };
}

describe("Editor fold API", () => {
  let root: HTMLElement;
  let editor: Editor;

  const docBlocks = [h("h1", 1), p("p1"), h("h2", 2), p("p2"), p("p3"), h("h1b", 1), p("p4")];

  beforeEach(() => {
    root = document.createElement("div");
    document.body.appendChild(root);
    editor = new Editor(root, { initialBlocks: docBlocks });
  });

  afterEach(() => {
    editor.destroy();
    root.remove();
  });

  it("toggleFold hides children of a heading", () => {
    editor.toggleFold("h1");
    expect(editor.isFolded("h1")).toBe(true);
    expect(editor.isBlockHidden("p1")).toBe(true);
    expect(editor.isBlockHidden("h2")).toBe(true);
    expect(editor.isBlockHidden("p2")).toBe(true);
    expect(editor.isBlockHidden("p3")).toBe(true);
    expect(editor.isBlockHidden("h1b")).toBe(false);
    expect(editor.isBlockHidden("p4")).toBe(false);
  });

  it("toggleFold twice unfolds", () => {
    editor.toggleFold("h1");
    editor.toggleFold("h1");
    expect(editor.isFolded("h1")).toBe(false);
    expect(editor.isBlockHidden("p1")).toBe(false);
  });

  it("foldBlock / unfoldBlock", () => {
    editor.foldBlock("h2");
    expect(editor.isFolded("h2")).toBe(true);
    expect(editor.isBlockHidden("p2")).toBe(true);
    expect(editor.isBlockHidden("p3")).toBe(true);
    expect(editor.isBlockHidden("p1")).toBe(false);

    editor.unfoldBlock("h2");
    expect(editor.isFolded("h2")).toBe(false);
    expect(editor.isBlockHidden("p2")).toBe(false);
  });

  it("foldAll / unfoldAll", () => {
    editor.foldAll();
    expect(editor.isFolded("h1")).toBe(true);
    expect(editor.isFolded("h2")).toBe(true);
    expect(editor.isFolded("h1b")).toBe(true);

    editor.unfoldAll();
    expect(editor.isFolded("h1")).toBe(false);
    expect(editor.isFolded("h2")).toBe(false);
  });

  it("ignores toggleFold on non-heading blocks", () => {
    editor.toggleFold("p1");
    expect(editor.isFolded("p1")).toBe(false);
  });

  it("emits editor:foldChanged event", () => {
    const handler = vi.fn();
    editor.bus.on("editor:foldChanged", handler);
    editor.toggleFold("h1");
    expect(handler).toHaveBeenCalledWith({ blockId: "h1", folded: true });
  });

  it("applies blx-fold-hidden class to hidden block containers", () => {
    editor.toggleFold("h1");
    const p1Container = root.querySelector('[data-block-id="p1"]') as HTMLElement;
    expect(p1Container.classList.contains("blx-fold-hidden")).toBe(true);

    editor.toggleFold("h1");
    expect(p1Container.classList.contains("blx-fold-hidden")).toBe(false);
  });

  it("adds blx-heading-folded class to folded heading container", () => {
    editor.toggleFold("h1");
    const h1Container = root.querySelector('[data-block-id="h1"]') as HTMLElement;
    expect(h1Container.classList.contains("blx-heading-folded")).toBe(true);

    editor.toggleFold("h1");
    expect(h1Container.classList.contains("blx-heading-folded")).toBe(false);
  });

  it("onFoldChanged callback fires from EditorOptions", () => {
    const cb = vi.fn();
    const r2 = document.createElement("div");
    document.body.appendChild(r2);
    const e2 = new Editor(r2, { initialBlocks: docBlocks, onFoldChanged: cb });
    e2.toggleFold("h1");
    expect(cb).toHaveBeenCalledWith({ foldedIds: ["h1"] });
    e2.destroy();
    r2.remove();
  });

  it("initialFoldState restores folds on construction", () => {
    const r2 = document.createElement("div");
    document.body.appendChild(r2);
    const e2 = new Editor(r2, {
      initialBlocks: docBlocks,
      initialFoldState: { foldedIds: ["h2"] },
    });
    expect(e2.isFolded("h2")).toBe(true);
    expect(e2.isBlockHidden("p2")).toBe(true);
    e2.destroy();
    r2.remove();
  });

  it("loadFoldState / getFoldState round-trip", () => {
    editor.foldBlock("h2");
    const state = editor.getFoldState();
    expect(state.foldedIds).toContain("h2");

    editor.unfoldAll();
    editor.loadFoldState(state);
    expect(editor.isFolded("h2")).toBe(true);
  });

  it("recomputes folds when a block is removed", () => {
    editor.foldBlock("h2");
    expect(editor.isBlockHidden("p2")).toBe(true);

    editor.removeBlock("p2");
    expect(editor.isFolded("h2")).toBe(true);
    expect(editor.isBlockHidden("p3")).toBe(true);
  });
});
