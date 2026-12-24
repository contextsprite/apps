import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { Editor } from "@/editor";
import { AttributedString } from "@/attributed-string";
import { renderAttributedString } from "@/plugins";
import { HighlightPicker, HIGHLIGHT_COLORS } from "@/inline-toolbar/highlight-picker";
import type { Block } from "@/types";

// ── renderAttributedString — highlight rendering ────────────────

describe("renderAttributedString — highlight rendering", () => {
  let container: HTMLElement;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
  });

  afterEach(() => {
    container.remove();
  });

  it("renders spans with named backgroundColor as highlight classes", () => {
    const content = AttributedString.fromPlain("highlighted text")
      .applyAttributes(0, 11, { backgroundColor: "yellow" });

    renderAttributedString(container, content);

    const el = container.querySelector(".blx-highlight");
    expect(el).not.toBeNull();
    expect(el!.classList.contains("blx-highlight-yellow")).toBe(true);
    expect(el!.textContent).toBe("highlighted");
  });

  it("renders all six predefined color names", () => {
    const colors = ["yellow", "green", "blue", "pink", "orange", "purple"];

    for (const color of colors) {
      container.innerHTML = "";
      const content = AttributedString.fromPlain("text")
        .applyAttributes(0, 4, { backgroundColor: color });

      renderAttributedString(container, content);

      const el = container.querySelector(`.blx-highlight-${color}`);
      expect(el, `Expected .blx-highlight-${color} to exist`).not.toBeNull();
      expect(el!.classList.contains("blx-highlight")).toBe(true);
    }
  });

  it("renders arbitrary color values as inline styles", () => {
    const content = AttributedString.fromPlain("custom color")
      .applyAttributes(0, 12, { backgroundColor: "#ff00ff" });

    renderAttributedString(container, content);

    const el = container.querySelector(".blx-highlight") as HTMLElement;
    expect(el).not.toBeNull();
    // Should NOT have a named color class
    expect(el.classList.contains("blx-highlight-yellow")).toBe(false);
    // Should have inline style
    expect(el.style.backgroundColor).toBe("rgb(255, 0, 255)");
  });

  it("renders highlighted text with other formatting", () => {
    const content = AttributedString.fromPlain("bold yellow")
      .applyAttributes(0, 11, { bold: true, backgroundColor: "yellow" });

    renderAttributedString(container, content);

    const el = container.querySelector(".blx-highlight") as HTMLElement;
    expect(el).not.toBeNull();
    expect(el.style.fontWeight).toBe("bold");
    expect(el.classList.contains("blx-highlight-yellow")).toBe(true);
  });

  it("renders mixed highlighted and non-highlighted text", () => {
    const content = AttributedString.fromPlain("before yellow after")
      .applyAttributes(7, 13, { backgroundColor: "yellow" });

    renderAttributedString(container, content);

    const highlights = container.querySelectorAll(".blx-highlight");
    expect(highlights).toHaveLength(1);
    expect(highlights[0].textContent).toBe("yellow");
  });

  it("renders adjacent different-color highlights as separate spans", () => {
    const content = AttributedString.fromPlain("yellowgreen")
      .applyAttributes(0, 6, { backgroundColor: "yellow" })
      .applyAttributes(6, 11, { backgroundColor: "green" });

    renderAttributedString(container, content);

    const yellow = container.querySelector(".blx-highlight-yellow");
    const green = container.querySelector(".blx-highlight-green");
    expect(yellow).not.toBeNull();
    expect(green).not.toBeNull();
    expect(yellow!.textContent).toBe("yellow");
    expect(green!.textContent).toBe("green");
  });

  it("preserves highlight through serialization round-trip", () => {
    const original = AttributedString.fromPlain("test")
      .applyAttributes(0, 4, { backgroundColor: "pink" });

    const json = original.toJSON();
    const restored = AttributedString.fromJSON(json);

    renderAttributedString(container, restored);

    const el = container.querySelector(".blx-highlight-pink");
    expect(el).not.toBeNull();
    expect(el!.textContent).toBe("test");
  });
});

// ── HighlightPicker ─────────────────────────────────────────────

describe("HighlightPicker", () => {
  it("creates element with color swatches", () => {
    const picker = new HighlightPicker(() => {}, () => {}, () => {});

    const swatches = picker.element.querySelectorAll(".blx-highlight-swatch");
    // 6 colors + 1 remove button
    expect(swatches).toHaveLength(7);

    picker.destroy();
  });

  it("has all predefined colors", () => {
    const picker = new HighlightPicker(() => {}, () => {}, () => {});

    for (const color of HIGHLIGHT_COLORS) {
      const swatch = picker.element.querySelector(`.blx-highlight-swatch-${color.name}`);
      expect(swatch, `Expected swatch for ${color.name}`).not.toBeNull();
    }

    picker.destroy();
  });

  it("calls onApply with color name when swatch is clicked", () => {
    let appliedColor = "";
    const picker = new HighlightPicker(
      (color) => { appliedColor = color; },
      () => {},
      () => {},
    );
    document.body.appendChild(picker.element);

    const yellowSwatch = picker.element.querySelector(".blx-highlight-swatch-yellow") as HTMLElement;
    yellowSwatch.click();

    expect(appliedColor).toBe("yellow");

    picker.destroy();
  });

  it("calls onRemove when remove button is clicked", () => {
    let removed = false;
    const picker = new HighlightPicker(
      () => {},
      () => { removed = true; },
      () => {},
    );
    document.body.appendChild(picker.element);

    const removeBtn = picker.element.querySelector(".blx-highlight-swatch-remove") as HTMLElement;
    removeBtn.click();

    expect(removed).toBe(true);

    picker.destroy();
  });

  it("is hidden initially", () => {
    const picker = new HighlightPicker(() => {}, () => {}, () => {});
    expect(picker.visible).toBe(false);
    picker.destroy();
  });

  it("exports HIGHLIGHT_COLORS with correct structure", () => {
    expect(HIGHLIGHT_COLORS).toHaveLength(6);
    for (const color of HIGHLIGHT_COLORS) {
      expect(typeof color.name).toBe("string");
      expect(typeof color.label).toBe("string");
    }
  });
});

// ── Editor integration ──────────────────────────────────────────

describe("Editor — highlight integration", () => {
  let root: HTMLElement;
  let editor: Editor;

  function createBlock(text: string, attrs: Record<string, unknown> = {}): Block {
    return {
      id: `block-${Math.random().toString(36).slice(2, 8)}`,
      type: "paragraph",
      content: attrs && Object.keys(attrs).length > 0
        ? AttributedString.fromPlain(text).applyAttributes(0, text.length, attrs)
        : AttributedString.fromPlain(text),
      metadata: {},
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

  it("renders highlighted text in blocks", () => {
    const block = createBlock("highlighted", { backgroundColor: "green" });
    editor = new Editor(root, { initialBlocks: [block] });

    const el = root.querySelector(".blx-highlight-green");
    expect(el).not.toBeNull();
    expect(el!.textContent).toBe("highlighted");
  });

  it("highlight persists through toJSON/fromJSON", () => {
    const block = createBlock("marked", { backgroundColor: "blue" });
    editor = new Editor(root, { initialBlocks: [block] });

    const json = editor.toJSON();
    editor.destroy();

    root.innerHTML = "";
    editor = Editor.fromJSON(root, json);

    const el = root.querySelector(".blx-highlight-blue");
    expect(el).not.toBeNull();
    expect(el!.textContent).toBe("marked");
  });

  it("highlight coexists with other formatting", () => {
    const content = AttributedString.fromPlain("bold highlight")
      .applyAttributes(0, 14, { bold: true, backgroundColor: "pink" });
    const block: Block = {
      id: "test-id",
      type: "paragraph",
      content,
      metadata: {},
    };
    editor = new Editor(root, { initialBlocks: [block] });

    const el = root.querySelector(".blx-highlight-pink") as HTMLElement;
    expect(el).not.toBeNull();
    expect(el.style.fontWeight).toBe("bold");
  });

  it("highlight coexists with links", () => {
    const content = AttributedString.fromPlain("linked highlight")
      .applyAttributes(0, 16, { href: "https://example.com", backgroundColor: "orange" });
    const block: Block = {
      id: "test-id",
      type: "paragraph",
      content,
      metadata: {},
    };
    editor = new Editor(root, { initialBlocks: [block] });

    const link = root.querySelector("a.blx-link");
    expect(link).not.toBeNull();
    expect(link!.classList.contains("blx-highlight")).toBe(true);
    expect(link!.classList.contains("blx-highlight-orange")).toBe(true);
  });

  it("removes highlight via removeAttributes", () => {
    const content = AttributedString.fromPlain("text")
      .applyAttributes(0, 4, { backgroundColor: "yellow" });

    const removed = content.removeAttributes(0, 4, ["backgroundColor"]);
    const container = document.createElement("div");
    document.body.appendChild(container);
    renderAttributedString(container, removed);

    const highlight = container.querySelector(".blx-highlight");
    expect(highlight).toBeNull();

    container.remove();
  });

  it("multiple blocks with different highlight colors render correctly", () => {
    const blocks: Block[] = [
      createBlock("yellow text", { backgroundColor: "yellow" }),
      createBlock("green text", { backgroundColor: "green" }),
      createBlock("blue text", { backgroundColor: "blue" }),
    ];
    editor = new Editor(root, { initialBlocks: blocks });

    expect(root.querySelector(".blx-highlight-yellow")).not.toBeNull();
    expect(root.querySelector(".blx-highlight-green")).not.toBeNull();
    expect(root.querySelector(".blx-highlight-blue")).not.toBeNull();
  });
});
