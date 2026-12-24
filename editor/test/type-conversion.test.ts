import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { Editor } from "@/editor";
import { AttributedString } from "@/attributed-string";
import { SchemaRegistry } from "@/schema";
import {
  paragraphPlugin,
  headingPlugin,
  listPlugin,
  checklistPlugin,
  codeBlockPlugin,
  horizontalRulePlugin,
  registerDefaultPlugins,
} from "@/plugins";
import type { Block } from "@/types";

// ── Plugin convertibleTo() ──────────────────────────────────────

describe("Plugin convertibleTo()", () => {
  it("paragraph plugin lists heading, list, checklist, code targets", () => {
    const targets = paragraphPlugin.convertibleTo!();
    expect(targets.length).toBeGreaterThan(0);
    const types = targets.map((t) => t.type);
    expect(types).toContain("heading");
    expect(types).toContain("list");
    expect(types).toContain("checklist");
    expect(types).toContain("code");
    // Should not include paragraph itself
    expect(types).not.toContain("paragraph");
  });

  it("heading plugin lists paragraph and other heading levels", () => {
    const targets = headingPlugin.convertibleTo!();
    const types = targets.map((t) => t.type);
    expect(types).toContain("paragraph");
    expect(types).toContain("heading");
    expect(types).toContain("list");
    expect(types).toContain("code");
  });

  it("heading plugin includes 4 heading levels", () => {
    const targets = headingPlugin.convertibleTo!();
    const headingTargets = targets.filter((t) => t.type === "heading");
    expect(headingTargets).toHaveLength(4);
    const levels = headingTargets.map((t) => t.metadata?.level);
    expect(levels).toEqual([1, 2, 3, 4]);
  });

  it("list plugin lists paragraph, headings, checklist, code", () => {
    const targets = listPlugin.convertibleTo!();
    const types = targets.map((t) => t.type);
    expect(types).toContain("paragraph");
    expect(types).toContain("heading");
    expect(types).toContain("checklist");
    expect(types).toContain("code");
  });

  it("checklist plugin lists paragraph, headings, lists, code", () => {
    const targets = checklistPlugin.convertibleTo!();
    const types = targets.map((t) => t.type);
    expect(types).toContain("paragraph");
    expect(types).toContain("heading");
    expect(types).toContain("list");
    expect(types).toContain("code");
  });

  it("code plugin lists paragraph, headings, lists", () => {
    const targets = codeBlockPlugin.convertibleTo!();
    const types = targets.map((t) => t.type);
    expect(types).toContain("paragraph");
    expect(types).toContain("heading");
    expect(types).toContain("list");
    // Code should not include checklist (no checkbox concept)
  });

  it("horizontal-rule returns empty array (no conversion)", () => {
    const targets = horizontalRulePlugin.convertibleTo!();
    expect(targets).toEqual([]);
  });
});

// ── SchemaRegistry.getConversionTargets() ──────────────────────

describe("SchemaRegistry.getConversionTargets()", () => {
  let schema: SchemaRegistry;

  beforeEach(() => {
    schema = new SchemaRegistry();
    registerDefaultPlugins(schema);
  });

  it("returns plugin-defined targets for paragraph", () => {
    const targets = schema.getConversionTargets("paragraph");
    expect(targets.length).toBeGreaterThan(0);
    const types = targets.map((t) => t.type);
    expect(types).toContain("heading");
  });

  it("returns empty array for horizontal-rule", () => {
    const targets = schema.getConversionTargets("horizontal-rule");
    expect(targets).toEqual([]);
  });

  it("returns empty array for unknown types", () => {
    const targets = schema.getConversionTargets("nonexistent");
    expect(targets).toEqual([]);
  });
});

// ── Metadata migration ──────────────────────────────────────────

describe("metadataFromConversion()", () => {
  it("heading preserves level when converting from heading", () => {
    const meta = headingPlugin.metadataFromConversion!("heading", { level: 3 });
    expect(meta.level).toBe(3);
  });

  it("heading defaults to level 1 when converting from non-heading", () => {
    const meta = headingPlugin.metadataFromConversion!("paragraph", {});
    expect(meta.level).toBe(1);
  });

  it("list defaults to unordered", () => {
    const meta = listPlugin.metadataFromConversion!("paragraph", {});
    expect(meta.ordered).toBe(false);
  });

  it("checklist defaults to unchecked", () => {
    const meta = checklistPlugin.metadataFromConversion!("list", { ordered: true });
    expect(meta.checked).toBe(false);
  });

  it("code defaults to plain language", () => {
    const meta = codeBlockPlugin.metadataFromConversion!("paragraph", {});
    expect(meta.language).toBe("plain");
  });
});

// ── Editor type conversion ──────────────────────────────────────

describe("Editor — block type conversion", () => {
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
          type: "paragraph",
          content: AttributedString.fromPlain("Hello world"),
          metadata: {},
        },
      ],
    });
  });

  afterEach(() => {
    editor.destroy();
    root.remove();
  });

  it("changeBlockType preserves content", () => {
    editor.changeBlockType("b1", "heading", { level: 2 });
    const block = editor.getBlock("b1")!;
    expect(block.type).toBe("heading");
    expect(block.content.text).toBe("Hello world");
    expect(block.metadata.level).toBe(2);
  });

  it("changeBlockType uses metadataFromConversion when no explicit metadata", () => {
    // First convert to heading level 3
    editor.changeBlockType("b1", "heading", { level: 3 });
    // Now convert to heading without metadata — should use metadataFromConversion
    // which preserves the level from the old heading
    // But wait, heading->heading without metadata will use metadataFromConversion
    // which preserves level from heading source
    editor.changeBlockType("b1", "heading");
    const block = editor.getBlock("b1")!;
    // metadataFromConversion(heading, {level: 3}) preserves level 3
    expect(block.metadata.level).toBe(3);
  });

  it("changeBlockType falls back to defaultMetadata when no metadataFromConversion", () => {
    editor.changeBlockType("b1", "paragraph");
    const block = editor.getBlock("b1")!;
    expect(block.type).toBe("paragraph");
  });

  it("emits block:typeChanged event", () => {
    const handler = vi.fn();
    editor.bus.on("block:typeChanged", handler);

    editor.changeBlockType("b1", "heading", { level: 1 });

    expect(handler).toHaveBeenCalledWith({
      blockId: "b1",
      oldType: "paragraph",
      newType: "heading",
    });
  });
});

// ── Keyboard shortcuts ──────────────────────────────────────────

describe("Editor — type conversion keyboard shortcuts", () => {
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
          type: "paragraph",
          content: AttributedString.fromPlain("Test"),
          metadata: {},
        },
      ],
    });
  });

  afterEach(() => {
    editor.destroy();
    root.remove();
  });

  it("Ctrl+Shift+1 converts to heading 1", () => {
    // Focus the block
    editor.focusBlock("b1", 0);

    const event = new KeyboardEvent("keydown", {
      key: "1",
      shiftKey: true,
      ctrlKey: true,
      cancelable: true,
      bubbles: true,
    });
    root.dispatchEvent(event);

    const block = editor.getBlock("b1")!;
    expect(block.type).toBe("heading");
    expect(block.metadata.level).toBe(1);
  });

  it("Ctrl+Shift+0 converts to paragraph", () => {
    editor.changeBlockType("b1", "heading", { level: 2 });
    editor.focusBlock("b1", 0);

    const event = new KeyboardEvent("keydown", {
      key: "0",
      shiftKey: true,
      ctrlKey: true,
      cancelable: true,
      bubbles: true,
    });
    root.dispatchEvent(event);

    const block = editor.getBlock("b1")!;
    expect(block.type).toBe("paragraph");
  });

  it("Ctrl+Shift+5 converts to bullet list", () => {
    editor.focusBlock("b1", 0);

    const event = new KeyboardEvent("keydown", {
      key: "5",
      shiftKey: true,
      ctrlKey: true,
      cancelable: true,
      bubbles: true,
    });
    root.dispatchEvent(event);

    const block = editor.getBlock("b1")!;
    expect(block.type).toBe("list");
    expect(block.metadata.ordered).toBe(false);
  });

  it("Ctrl+Shift+6 converts to numbered list", () => {
    editor.focusBlock("b1", 0);

    const event = new KeyboardEvent("keydown", {
      key: "6",
      shiftKey: true,
      ctrlKey: true,
      cancelable: true,
      bubbles: true,
    });
    root.dispatchEvent(event);

    const block = editor.getBlock("b1")!;
    expect(block.type).toBe("list");
    expect(block.metadata.ordered).toBe(true);
  });
});
