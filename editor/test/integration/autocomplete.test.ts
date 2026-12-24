import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { Editor } from "@/editor";
import { AttributedString } from "@/attributed-string";
import { renderAttributedString } from "@/plugins";
import { AutoCompleteMenu } from "@/autocomplete/autocomplete-menu";
import type { AutoCompleteEntry, AutoCompleteProvider } from "@/autocomplete/types";
import type { Block } from "@/types";

// ── renderAttributedString — blockRef rendering ────────────────

describe("renderAttributedString — blockRef rendering", () => {
  let container: HTMLElement;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
  });

  afterEach(() => {
    container.remove();
  });

  it("renders spans with blockRef as pill elements", () => {
    const content = AttributedString.fromPlain("Quick start")
      .applyAttributes(0, 11, { blockRef: "block-123" });

    renderAttributedString(container, content);

    const pill = container.querySelector(".blx-block-ref");
    expect(pill).not.toBeNull();
    expect(pill!.textContent).toBe("Quick start");
    expect((pill as HTMLElement).dataset.blockRef).toBe("block-123");
  });

  it("renders blockRef with other formatting", () => {
    const content = AttributedString.fromPlain("bold ref")
      .applyAttributes(0, 8, { bold: true, blockRef: "abc" });

    renderAttributedString(container, content);

    const pill = container.querySelector(".blx-block-ref") as HTMLElement;
    expect(pill).not.toBeNull();
    expect(pill.style.fontWeight).toBe("bold");
    expect(pill.dataset.blockRef).toBe("abc");
  });

  it("renders mixed blockRef and plain text", () => {
    const content = AttributedString.fromPlain("see Quick start for details")
      .applyAttributes(4, 15, { blockRef: "heading-1" });

    renderAttributedString(container, content);

    const refs = container.querySelectorAll(".blx-block-ref");
    expect(refs).toHaveLength(1);
    expect(refs[0].textContent).toBe("Quick start");
  });

  it("blockRef persists through serialization", () => {
    const original = AttributedString.fromPlain("ref")
      .applyAttributes(0, 3, { blockRef: "test-id" });

    const json = original.toJSON();
    const restored = AttributedString.fromJSON(json);

    renderAttributedString(container, restored);

    const pill = container.querySelector(".blx-block-ref");
    expect(pill).not.toBeNull();
    expect((pill as HTMLElement).dataset.blockRef).toBe("test-id");
  });
});

// ── AutoCompleteMenu ────────────────────────────────────────────

describe("AutoCompleteMenu", () => {
  it("is hidden initially", () => {
    const menu = new AutoCompleteMenu(() => {}, () => {});
    expect(menu.visible).toBe(false);
    menu.destroy();
  });

  it("shows 'No results' when empty", () => {
    const menu = new AutoCompleteMenu(() => {}, () => {});
    document.body.appendChild(menu.element);
    menu.updateResults([]);

    const empty = menu.element.querySelector(".blx-menu-empty");
    expect(empty).not.toBeNull();
    expect(empty!.textContent).toBe("No results");

    menu.destroy();
  });

  it("renders items with labels", () => {
    const menu = new AutoCompleteMenu(() => {}, () => {});
    document.body.appendChild(menu.element);

    menu.updateResults([
      { id: "1", label: "Item One" },
      { id: "2", label: "Item Two", description: "Second item" },
    ]);

    const items = menu.element.querySelectorAll(".blx-menu-item");
    expect(items).toHaveLength(2);

    const label1 = items[0].querySelector(".blx-menu-label");
    expect(label1!.textContent).toBe("Item One");

    const desc = items[1].querySelector(".blx-menu-description");
    expect(desc!.textContent).toBe("Second item");

    menu.destroy();
  });

  it("renders items with icons", () => {
    const menu = new AutoCompleteMenu(() => {}, () => {});
    document.body.appendChild(menu.element);

    menu.updateResults([
      { id: "1", label: "Heading", icon: "#" },
    ]);

    const icon = menu.element.querySelector(".blx-menu-icon");
    expect(icon).not.toBeNull();
    expect(icon!.textContent).toBe("#");

    menu.destroy();
  });

  it("calls onSelect when item is clicked", () => {
    let selected: AutoCompleteEntry | null = null;
    const menu = new AutoCompleteMenu((entry) => { selected = entry; }, () => {});
    document.body.appendChild(menu.element);

    const entry = { id: "1", label: "Test Entry" };
    menu.updateResults([entry]);

    const item = menu.element.querySelector(".blx-menu-item") as HTMLElement;
    item.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));

    expect(selected).not.toBeNull();
    expect(selected!.id).toBe("1");
    expect(selected!.label).toBe("Test Entry");

    menu.destroy();
  });

  it("handles keyboard navigation", () => {
    const menu = new AutoCompleteMenu(() => {}, () => {});
    document.body.appendChild(menu.element);

    menu.updateResults([
      { id: "1", label: "First" },
      { id: "2", label: "Second" },
    ]);

    // Arrow down selects second item
    const consumed = menu.handleKeyDown(new KeyboardEvent("keydown", { key: "ArrowDown" }));
    expect(consumed).toBe(true);

    const items = menu.element.querySelectorAll(".blx-menu-item");
    expect(items[1].classList.contains("blx-menu-item-selected")).toBe(true);

    menu.destroy();
  });

  it("calls onClose on Escape", () => {
    let closed = false;
    const menu = new AutoCompleteMenu(() => {}, () => { closed = true; });

    menu.handleKeyDown(new KeyboardEvent("keydown", { key: "Escape" }));
    expect(closed).toBe(true);

    menu.destroy();
  });

  it("selects item on Enter", () => {
    let selected: AutoCompleteEntry | null = null;
    const menu = new AutoCompleteMenu((entry) => { selected = entry; }, () => {});
    menu.updateResults([{ id: "1", label: "Test" }]);

    menu.handleKeyDown(new KeyboardEvent("keydown", { key: "Enter" }));
    expect(selected).not.toBeNull();
    expect(selected!.label).toBe("Test");

    menu.destroy();
  });
});

// ── Editor integration ──────────────────────────────────────────

describe("Editor — autocomplete integration", () => {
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

  it("renders blockRef spans as pills", () => {
    const content = AttributedString.fromPlain("heading link")
      .applyAttributes(0, 12, { blockRef: "heading-id" });

    const block: Block = {
      id: "test-block",
      type: "paragraph",
      content,
      metadata: {},
    };

    editor = new Editor(root, { initialBlocks: [block] });

    const pill = root.querySelector(".blx-block-ref");
    expect(pill).not.toBeNull();
    expect(pill!.textContent).toBe("heading link");
  });

  it("blockRef persists through toJSON/fromJSON", () => {
    const content = AttributedString.fromPlain("ref text")
      .applyAttributes(0, 8, { blockRef: "my-id" });

    editor = new Editor(root, {
      initialBlocks: [{
        id: "block-1",
        type: "paragraph",
        content,
        metadata: {},
      }],
    });

    const json = editor.toJSON();
    editor.destroy();
    root.innerHTML = "";

    editor = Editor.fromJSON(root, json);

    const pill = root.querySelector(".blx-block-ref");
    expect(pill).not.toBeNull();
    expect((pill as HTMLElement).dataset.blockRef).toBe("my-id");
  });

  it("supports addAutoCompleteProvider", () => {
    editor = new Editor(root, {
      initialBlocks: [{
        id: "block-1",
        type: "paragraph",
        content: AttributedString.fromPlain(""),
        metadata: {},
      }],
    });

    const provider: AutoCompleteProvider = {
      id: "test",
      search: (query) => [{ id: "1", label: `Result: ${query}` }],
    };

    // Should not throw
    editor.addAutoCompleteProvider(provider);
  });

  it("supports removeAutoCompleteProvider", () => {
    editor = new Editor(root, {
      initialBlocks: [{
        id: "block-1",
        type: "paragraph",
        content: AttributedString.fromPlain(""),
        metadata: {},
      }],
    });

    const provider: AutoCompleteProvider = {
      id: "test",
      search: () => [],
    };

    editor.addAutoCompleteProvider(provider);
    const removed = editor.removeAutoCompleteProvider("test");
    expect(removed).toBe(true);

    const notFound = editor.removeAutoCompleteProvider("nonexistent");
    expect(notFound).toBe(false);
  });

  it("built-in provider finds headings", () => {
    editor = new Editor(root, {
      initialBlocks: [
        {
          id: "h1",
          type: "heading",
          content: AttributedString.fromPlain("Introduction"),
          metadata: { level: 1 },
        },
        {
          id: "h2",
          type: "heading",
          content: AttributedString.fromPlain("Getting Started"),
          metadata: { level: 2 },
        },
        {
          id: "p1",
          type: "paragraph",
          content: AttributedString.fromPlain("Some text"),
          metadata: {},
        },
      ],
    });

    // Access the private method through the event system
    // Emit an autoCompleteMenu event and check that headings are found
    let menuOpened = false;

    // We test indirectly: the editor searches headings internally.
    // Instead, test the block controller event triggers the editor handler.
    // We'll verify by checking that the autocomplete menu gets created.
    editor.bus.emit("block:autoCompleteMenu", {
      blockId: "p1",
      query: "intro",
      bracketOffset: 0,
    });

    // Give async provider time to resolve
    return new Promise<void>((resolve) => {
      setTimeout(() => {
        const menu = root.querySelector(".blx-autocomplete-menu");
        expect(menu).not.toBeNull();
        // Should find "Introduction" matching "intro"
        const items = root.querySelectorAll(".blx-menu-item");
        expect(items.length).toBeGreaterThanOrEqual(1);
        const label = items[0].querySelector(".blx-menu-label");
        expect(label!.textContent).toBe("Introduction");
        resolve();
      }, 50);
    });
  });

  it("built-in provider filters headings by query", () => {
    editor = new Editor(root, {
      initialBlocks: [
        {
          id: "h1",
          type: "heading",
          content: AttributedString.fromPlain("Alpha"),
          metadata: { level: 1 },
        },
        {
          id: "h2",
          type: "heading",
          content: AttributedString.fromPlain("Beta"),
          metadata: { level: 2 },
        },
        {
          id: "p1",
          type: "paragraph",
          content: AttributedString.fromPlain(""),
          metadata: {},
        },
      ],
    });

    editor.bus.emit("block:autoCompleteMenu", {
      blockId: "p1",
      query: "bet",
      bracketOffset: 0,
    });

    return new Promise<void>((resolve) => {
      setTimeout(() => {
        const items = root.querySelectorAll(".blx-menu-item");
        expect(items.length).toBe(1);
        const label = items[0].querySelector(".blx-menu-label");
        expect(label!.textContent).toBe("Beta");
        resolve();
      }, 50);
    });
  });

  it("empty query shows all headings", () => {
    editor = new Editor(root, {
      initialBlocks: [
        {
          id: "h1",
          type: "heading",
          content: AttributedString.fromPlain("First"),
          metadata: { level: 1 },
        },
        {
          id: "h2",
          type: "heading",
          content: AttributedString.fromPlain("Second"),
          metadata: { level: 2 },
        },
        {
          id: "p1",
          type: "paragraph",
          content: AttributedString.fromPlain(""),
          metadata: {},
        },
      ],
    });

    editor.bus.emit("block:autoCompleteMenu", {
      blockId: "p1",
      query: "",
      bracketOffset: 0,
    });

    return new Promise<void>((resolve) => {
      setTimeout(() => {
        const items = root.querySelectorAll(".blx-menu-item");
        expect(items.length).toBe(2);
        resolve();
      }, 50);
    });
  });

  it("external providers contribute results", () => {
    editor = new Editor(root, {
      initialBlocks: [
        {
          id: "p1",
          type: "paragraph",
          content: AttributedString.fromPlain(""),
          metadata: {},
        },
      ],
    });

    editor.addAutoCompleteProvider({
      id: "external",
      search: (query) => [
        { id: "ext-1", label: "External Doc", description: "From plugin" },
      ],
    });

    editor.bus.emit("block:autoCompleteMenu", {
      blockId: "p1",
      query: "",
      bracketOffset: 0,
    });

    return new Promise<void>((resolve) => {
      setTimeout(() => {
        const items = root.querySelectorAll(".blx-menu-item");
        expect(items.length).toBeGreaterThanOrEqual(1);
        const labels = Array.from(items).map(
          i => i.querySelector(".blx-menu-label")!.textContent,
        );
        expect(labels).toContain("External Doc");
        resolve();
      }, 50);
    });
  });
});

// ── Regression: pill attribute isolation ──────────────────────────

describe("Editor — autocomplete pill attribute isolation", () => {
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
    editor?.destroy();
    root.remove();
  });

  function typeChar(el: Element, char: string) {
    el.dispatchEvent(new InputEvent("beforeinput", {
      inputType: "insertText",
      data: char,
      cancelable: true,
    }));
  }

  it("typing after committed pill does NOT inherit blockRef attribute", () => {
    // Set up: a heading to reference, and a paragraph to type in
    editor = new Editor(root, {
      initialBlocks: [
        {
          id: "h1",
          type: "heading",
          content: AttributedString.fromPlain("My Heading"),
          metadata: { level: 1 },
        },
        {
          id: "p1",
          type: "paragraph",
          content: AttributedString.fromPlain(""),
          metadata: {},
        },
      ],
    });

    const ce = root.querySelector('[data-block-id="p1"] [contenteditable="true"]')!;

    // Type `[[` to activate autocomplete
    typeChar(ce, "[");
    typeChar(ce, "[");

    // Wait for autocomplete menu to render, then commit an entry
    return new Promise<void>((resolve) => {
      setTimeout(() => {
        // Simulate the editor committing the autocomplete entry directly
        // (as if the user clicked an item in the menu)
        const entry: AutoCompleteEntry = {
          id: "h1",
          label: "My Heading",
          insertText: "My Heading",
          attributes: { blockRef: "h1" },
        };

        // Access commitAutoComplete through the event path:
        // The autocomplete menu calls the onSelect callback, which calls commitAutoComplete.
        // We replicate that by directly calling via the bus + menu interaction.
        // Simpler: just check the block content model after a manual commit.

        // Force commit through the internal method
        (editor as any).commitAutoComplete(entry);

        // Now the block should have "My Heading" with blockRef, cursor after it
        const block = editor.getBlock("p1")!;
        expect(block.content.text).toBe("My Heading");
        expect(block.content.spans[0].attributes.blockRef).toBe("h1");

        // Type a space after the pill
        editor.focusBlock("p1", block.content.length);
        typeChar(ce, " ");

        // The space should NOT have blockRef
        const after1 = editor.getBlock("p1")!;
        expect(after1.content.text).toBe("My Heading ");
        const lastSpan = after1.content.spans[after1.content.spans.length - 1];
        expect(lastSpan.attributes.blockRef).toBeUndefined();

        // Type another character — should also have no blockRef
        typeChar(ce, "x");
        const after2 = editor.getBlock("p1")!;
        expect(after2.content.text).toBe("My Heading x");
        const xSpan = after2.content.spans[after2.content.spans.length - 1];
        expect(xSpan.attributes.blockRef).toBeUndefined();

        resolve();
      }, 50);
    });
  });

  it("autocomplete menu closes after commit (block controller state cleared)", () => {
    editor = new Editor(root, {
      initialBlocks: [
        {
          id: "h1",
          type: "heading",
          content: AttributedString.fromPlain("Heading"),
          metadata: { level: 1 },
        },
        {
          id: "p1",
          type: "paragraph",
          content: AttributedString.fromPlain(""),
          metadata: {},
        },
      ],
    });

    const ce = root.querySelector('[data-block-id="p1"] [contenteditable="true"]')!;

    // Type `[[` to activate autocomplete
    typeChar(ce, "[");
    typeChar(ce, "[");

    return new Promise<void>((resolve) => {
      setTimeout(() => {
        // Commit an entry
        (editor as any).commitAutoComplete({
          id: "h1",
          label: "Heading",
          insertText: "Heading",
          attributes: { blockRef: "h1" },
        });

        // Type a regular character after commit — should NOT re-trigger autocomplete
        editor.focusBlock("p1");
        typeChar(ce, "a");

        // The autocomplete menu should not be visible
        setTimeout(() => {
          const menu = root.querySelector(".blx-autocomplete-menu") as HTMLElement;
          // Menu either doesn't exist or is hidden
          if (menu) {
            expect(menu.style.display === "none" || !menu.classList.contains("visible")).toBe(true);
          }

          // The typed character should just be plain text
          const block = editor.getBlock("p1")!;
          const lastChar = block.content.text[block.content.text.length - 1];
          expect(lastChar).toBe("a");
          const lastSpan = block.content.spans[block.content.spans.length - 1];
          expect(lastSpan.attributes.blockRef).toBeUndefined();

          resolve();
        }, 50);
      }, 50);
    });
  });

  it("no trailing space inserted after pill commit", () => {
    editor = new Editor(root, {
      initialBlocks: [
        {
          id: "h1",
          type: "heading",
          content: AttributedString.fromPlain("Target"),
          metadata: { level: 1 },
        },
        {
          id: "p1",
          type: "paragraph",
          content: AttributedString.fromPlain(""),
          metadata: {},
        },
      ],
    });

    const ce = root.querySelector('[data-block-id="p1"] [contenteditable="true"]')!;
    typeChar(ce, "[");
    typeChar(ce, "[");

    return new Promise<void>((resolve) => {
      setTimeout(() => {
        (editor as any).commitAutoComplete({
          id: "h1",
          label: "Target",
          insertText: "Target",
          attributes: { blockRef: "h1" },
        });

        // Should be exactly "Target" with no trailing space
        const block = editor.getBlock("p1")!;
        expect(block.content.text).toBe("Target");
        expect(block.content.spans).toHaveLength(1);
        expect(block.content.spans[0].attributes.blockRef).toBe("h1");

        resolve();
      }, 50);
    });
  });
});
