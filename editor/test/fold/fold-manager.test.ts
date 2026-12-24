import { describe, it, expect, vi } from "vitest";
import { FoldManager, getHeadingScope, computeHiddenBlocks } from "@/fold/fold-manager";
import { AttributedString } from "@/attributed-string";
import type { Block } from "@/types";

function h(id: string, level: number): Block {
  return { id, type: "heading", content: AttributedString.fromPlain(`H${level}`), metadata: { level } };
}

function p(id: string): Block {
  return { id, type: "paragraph", content: AttributedString.fromPlain("text"), metadata: {} };
}

describe("getHeadingScope", () => {
  const blocks = [
    h("h1a", 1), p("p1"), h("h2a", 2), p("p2"), h("h3a", 3), p("p3"),
    h("h3b", 3), p("p4"), h("h2b", 2), p("p5"), h("h1b", 1), p("p6"),
  ];

  it("H1 owns everything until next H1", () => {
    expect(getHeadingScope(blocks[0], blocks)).toEqual([
      "p1", "h2a", "p2", "h3a", "p3", "h3b", "p4", "h2b", "p5",
    ]);
  });

  it("H2 owns until next H2 or H1", () => {
    expect(getHeadingScope(blocks[2], blocks)).toEqual(["p2", "h3a", "p3", "h3b", "p4"]);
  });

  it("H3 owns until next H3, H2, or H1", () => {
    expect(getHeadingScope(blocks[4], blocks)).toEqual(["p3"]);
  });

  it("last heading owns remaining blocks", () => {
    expect(getHeadingScope(blocks[10], blocks)).toEqual(["p6"]);
  });

  it("returns empty for heading not in list", () => {
    expect(getHeadingScope(h("missing", 1), blocks)).toEqual([]);
  });

  it("returns empty for heading with no children", () => {
    const doc = [h("h1", 1), h("h2", 1)];
    expect(getHeadingScope(doc[0], doc)).toEqual([]);
  });
});

describe("computeHiddenBlocks", () => {
  const blocks = [
    h("h1a", 1), p("p1"), h("h2a", 2), p("p2"), h("h2b", 2), p("p3"), h("h1b", 1), p("p4"),
  ];

  it("folding H1 hides everything until next H1", () => {
    const hidden = computeHiddenBlocks(new Set(["h1a"]), blocks);
    expect([...hidden]).toEqual(["p1", "h2a", "p2", "h2b", "p3"]);
  });

  it("folding H2 hides only its scope", () => {
    const hidden = computeHiddenBlocks(new Set(["h2a"]), blocks);
    expect([...hidden]).toEqual(["p2"]);
  });

  it("folding multiple independent headings", () => {
    const hidden = computeHiddenBlocks(new Set(["h2a", "h2b"]), blocks);
    expect(hidden.has("p2")).toBe(true);
    expect(hidden.has("p3")).toBe(true);
    expect(hidden.has("p1")).toBe(false);
  });

  it("nested fold: H2 inside folded H1 is already hidden", () => {
    const hidden = computeHiddenBlocks(new Set(["h1a", "h2a"]), blocks);
    expect(hidden.has("h2a")).toBe(true);
    expect(hidden.has("p2")).toBe(true);
  });

  it("empty fold set → no hidden blocks", () => {
    expect(computeHiddenBlocks(new Set(), blocks).size).toBe(0);
  });
});

describe("FoldManager", () => {
  const blocks = [
    h("h1", 1), p("p1"), h("h2", 2), p("p2"), h("h2b", 2), p("p3"),
  ];

  it("toggle folds and unfolds", () => {
    const fm = new FoldManager();
    fm.toggle("h1", blocks);
    expect(fm.isFolded("h1")).toBe(true);
    expect(fm.isHidden("p1")).toBe(true);
    fm.toggle("h1", blocks);
    expect(fm.isFolded("h1")).toBe(false);
    expect(fm.isHidden("p1")).toBe(false);
  });

  it("fold is no-op if already folded", () => {
    const fm = new FoldManager();
    fm.fold("h1", blocks);
    const cb = vi.fn();
    fm.setCallbacks({ onFoldChanged: cb });
    fm.fold("h1", blocks);
    expect(cb).not.toHaveBeenCalled();
  });

  it("unfold is no-op if already unfolded", () => {
    const fm = new FoldManager();
    const cb = vi.fn();
    fm.setCallbacks({ onFoldChanged: cb });
    fm.unfold("h1", blocks);
    expect(cb).not.toHaveBeenCalled();
  });

  it("foldAll folds every heading", () => {
    const fm = new FoldManager();
    fm.foldAll(blocks);
    expect(fm.isFolded("h1")).toBe(true);
    expect(fm.isFolded("h2")).toBe(true);
    expect(fm.isFolded("h2b")).toBe(true);
  });

  it("unfoldAll clears all folds", () => {
    const fm = new FoldManager();
    fm.foldAll(blocks);
    fm.unfoldAll(blocks);
    expect(fm.isFolded("h1")).toBe(false);
    expect(fm.isHidden("p1")).toBe(false);
  });

  it("calls onFoldChanged callback", () => {
    const cb = vi.fn();
    const fm = new FoldManager();
    fm.setCallbacks({ onFoldChanged: cb });
    fm.toggle("h1", blocks);
    expect(cb).toHaveBeenCalledWith({ foldedIds: ["h1"] });
  });

  it("loadState restores fold state", () => {
    const fm = new FoldManager();
    fm.loadState({ foldedIds: ["h2"] });
    fm.recompute(blocks);
    expect(fm.isFolded("h2")).toBe(true);
    expect(fm.isHidden("p2")).toBe(true);
    expect(fm.isFolded("h1")).toBe(false);
  });

  it("getState returns current foldedIds", () => {
    const fm = new FoldManager();
    fm.fold("h1", blocks);
    fm.fold("h2", blocks);
    const state = fm.getState();
    expect(state.foldedIds).toContain("h1");
    expect(state.foldedIds).toContain("h2");
  });

  it("recompute prunes IDs for deleted headings", () => {
    const fm = new FoldManager();
    fm.loadState({ foldedIds: ["h1", "deleted-id"] });
    fm.recompute(blocks);
    expect(fm.isFolded("h1")).toBe(true);
    expect(fm.getState().foldedIds).not.toContain("deleted-id");
  });

  it("findOwningHeading walks backward to find heading", () => {
    const fm = new FoldManager();
    expect(fm.findOwningHeading("p2", blocks)).toBe("h2");
    expect(fm.findOwningHeading("p1", blocks)).toBe("h1");
    expect(fm.findOwningHeading("h1", blocks)).toBe("h1");
  });

  it("findOwningHeading returns null for block before any heading", () => {
    const blocksNoHead = [p("p0"), h("h1", 1), p("p1")];
    const fm = new FoldManager();
    expect(fm.findOwningHeading("p0", blocksNoHead)).toBeNull();
  });

  it("findOwningHeading returns null for unknown block", () => {
    const fm = new FoldManager();
    expect(fm.findOwningHeading("nonexistent", blocks)).toBeNull();
  });
});
