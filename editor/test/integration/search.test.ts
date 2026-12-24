import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { SearchEngine } from "../../lib/search/search-engine";
import { SearchUI } from "../../lib/search/search-ui";
import { Editor } from "../../lib/editor";
import { AttributedString } from "../../lib/attributed-string";
import type { Block } from "../../lib/types";

// ── Search Engine ─────────────────────────────────────────────────

describe("SearchEngine", () => {
  const engine = new SearchEngine();

  function makeBlocks(texts: string[], types: string[] = []): Block[] {
    return texts.map((text, i) => ({
      id: `block-${i}`,
      type: types[i] ?? "paragraph",
      content: AttributedString.fromPlain(text),
      metadata: {},
    }));
  }

  it("finds simple text matches", () => {
    const blocks = makeBlocks(["Hello world", "Hello there", "Goodbye"]);
    const matches = engine.search(blocks, "Hello");
    expect(matches).toHaveLength(2);
    expect(matches[0].blockId).toBe("block-0");
    expect(matches[0].start).toBe(0);
    expect(matches[0].end).toBe(5);
    expect(matches[0].matchText).toBe("Hello");
    expect(matches[1].blockId).toBe("block-1");
  });

  it("is case-insensitive by default", () => {
    const blocks = makeBlocks(["Hello HELLO hello"]);
    const matches = engine.search(blocks, "hello");
    expect(matches).toHaveLength(3);
  });

  it("supports case-sensitive search", () => {
    const blocks = makeBlocks(["Hello HELLO hello"]);
    const matches = engine.search(blocks, "Hello", { caseSensitive: true });
    expect(matches).toHaveLength(1);
    expect(matches[0].start).toBe(0);
  });

  it("supports regex search", () => {
    const blocks = makeBlocks(["foo123 bar456 baz"]);
    const matches = engine.search(blocks, "\\w+\\d+", { regex: true });
    expect(matches).toHaveLength(2);
    expect(matches[0].matchText).toBe("foo123");
    expect(matches[1].matchText).toBe("bar456");
  });

  it("returns empty for invalid regex", () => {
    const blocks = makeBlocks(["test"]);
    const matches = engine.search(blocks, "[invalid", { regex: true });
    expect(matches).toHaveLength(0);
  });

  it("filters by block type", () => {
    const blocks = makeBlocks(
      ["Hello in paragraph", "Hello in heading", "Hello in code"],
      ["paragraph", "heading", "code"],
    );
    const matches = engine.search(blocks, "Hello", { blockTypes: ["heading"] });
    expect(matches).toHaveLength(1);
    expect(matches[0].blockId).toBe("block-1");
  });

  it("returns empty for empty query", () => {
    const blocks = makeBlocks(["test"]);
    expect(engine.search(blocks, "")).toHaveLength(0);
  });

  it("returns empty for no matches", () => {
    const blocks = makeBlocks(["Hello world"]);
    expect(engine.search(blocks, "missing")).toHaveLength(0);
  });

  it("finds multiple matches in one block", () => {
    const blocks = makeBlocks(["the cat sat on the mat"]);
    const matches = engine.search(blocks, "the");
    expect(matches).toHaveLength(2);
    expect(matches[0].start).toBe(0);
    expect(matches[1].start).toBe(15);
  });

  it("extracts context around matches", () => {
    const blocks = makeBlocks(["This is a long text with the word search in the middle of it"]);
    const matches = engine.search(blocks, "search");
    expect(matches[0].context).toContain("search");
    expect(matches[0].context.length).toBeLessThan(120);
  });

  it("escapes regex special characters in literal search", () => {
    const blocks = makeBlocks(["price is $100.00 (USD)"]);
    const matches = engine.search(blocks, "$100.00");
    expect(matches).toHaveLength(1);
    expect(matches[0].matchText).toBe("$100.00");
  });

  it("count returns total number of matches", () => {
    const blocks = makeBlocks(["aaa", "aa", "a"]);
    expect(engine.count(blocks, "a")).toBe(6);
  });

  it("skips blocks with empty content", () => {
    const blocks: Block[] = [
      { id: "b1", type: "paragraph", content: AttributedString.empty(), metadata: {} },
      { id: "b2", type: "paragraph", content: AttributedString.fromPlain("found"), metadata: {} },
    ];
    const matches = engine.search(blocks, "found");
    expect(matches).toHaveLength(1);
    expect(matches[0].blockId).toBe("b2");
  });
});

// ── Search UI ─────────────────────────────────────────────────────

describe("SearchUI", () => {
  it("creates element with search and replace rows", () => {
    const ui = new SearchUI({
      onSearch: () => [],
      onNavigate: () => {},
      onReplace: () => {},
      onReplaceAll: () => {},
      onClose: () => {},
    });

    expect(ui.element.classList.contains("blx-search-panel")).toBe(true);
    expect(ui.element.querySelector(".blx-search-input")).not.toBeNull();
    expect(ui.element.querySelector(".blx-search-replace-input")).not.toBeNull();
    expect(ui.element.querySelector(".blx-search-count")).not.toBeNull();

    ui.destroy();
  });

  it("starts hidden", () => {
    const ui = new SearchUI({
      onSearch: () => [],
      onNavigate: () => {},
      onReplace: () => {},
      onReplaceAll: () => {},
      onClose: () => {},
    });

    expect(ui.visible).toBe(false);
    ui.show();
    expect(ui.visible).toBe(true);
    ui.hide();
    expect(ui.visible).toBe(false);

    ui.destroy();
  });

  it("Escape key triggers onClose", () => {
    let closed = false;
    const ui = new SearchUI({
      onSearch: () => [],
      onNavigate: () => {},
      onReplace: () => {},
      onReplaceAll: () => {},
      onClose: () => { closed = true; },
    });

    const consumed = ui.handleKeyDown(new KeyboardEvent("keydown", { key: "Escape" }));
    expect(consumed).toBe(true);
    expect(closed).toBe(true);

    ui.destroy();
  });

  it("has case sensitive and regex toggle buttons", () => {
    const ui = new SearchUI({
      onSearch: () => [],
      onNavigate: () => {},
      onReplace: () => {},
      onReplaceAll: () => {},
      onClose: () => {},
    });

    const caseBtn = ui.element.querySelector(".blx-search-btn-case");
    expect(caseBtn).not.toBeNull();
    expect(caseBtn!.textContent).toBe("Aa");

    const regexBtn = ui.element.querySelector(".blx-search-btn-regex");
    expect(regexBtn).not.toBeNull();
    expect(regexBtn!.textContent).toBe(".*");

    ui.destroy();
  });

  it("has prev/next navigation buttons", () => {
    const ui = new SearchUI({
      onSearch: () => [],
      onNavigate: () => {},
      onReplace: () => {},
      onReplaceAll: () => {},
      onClose: () => {},
    });

    const navBtns = ui.element.querySelectorAll(".blx-search-nav-btn");
    expect(navBtns).toHaveLength(2);

    ui.destroy();
  });
});

// ── Editor integration ────────────────────────────────────────────

describe("Editor — search integration", () => {
  let root: HTMLElement;
  let editor: Editor;

  function createBlock(text: string, type = "paragraph"): Block {
    return {
      id: `block-${Math.random().toString(36).slice(2, 8)}`,
      type,
      content: AttributedString.fromPlain(text),
      metadata: type === "heading" ? { level: 1 } : {},
    };
  }

  beforeEach(() => {
    root = document.createElement("div");
    document.body.appendChild(root);
  });

  afterEach(() => {
    editor?.destroy();
    root.remove();
  });

  it("openSearch() creates and shows search panel", () => {
    editor = new Editor(root, {
      initialBlocks: [createBlock("Hello world")],
    });

    editor.openSearch();
    const panel = root.querySelector(".blx-search-panel") as HTMLElement;
    expect(panel).not.toBeNull();
    expect(panel.style.display).toBe("flex");
  });

  it("closeSearch() hides the panel", () => {
    editor = new Editor(root, {
      initialBlocks: [createBlock("Hello world")],
    });

    editor.openSearch();
    editor.closeSearch();
    const panel = root.querySelector(".blx-search-panel") as HTMLElement;
    expect(panel.style.display).toBe("none");
  });

  it("openSearch() re-focuses if already open", () => {
    editor = new Editor(root, {
      initialBlocks: [createBlock("Hello world")],
    });

    editor.openSearch();
    editor.openSearch(); // second call should just focus
    const panels = root.querySelectorAll(".blx-search-panel");
    expect(panels).toHaveLength(1); // Only one panel created
  });
});
