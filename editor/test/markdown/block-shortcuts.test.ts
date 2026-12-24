import { describe, it, expect } from "vitest";
import {
  detectBlockShortcut,
  matchBlockShortcutPattern,
  detectImmediateBlockShortcut,
} from "@/markdown/block-shortcuts";

describe("matchBlockShortcutPattern", () => {
  describe("checklist", () => {
    it("[] → checklist", () => {
      const result = matchBlockShortcutPattern("[]");
      expect(result).not.toBeNull();
      expect(result!.kind).toBe("checklist");
      expect(result!.newType).toBe("checklist");
      expect(result!.metadata).toEqual({ checked: false });
      expect(result!.prefixLength).toBe(2);
    });

    it("[x] does not match", () => {
      expect(matchBlockShortcutPattern("[x]")).toBeNull();
    });

    it("[ ] does not match (space inside)", () => {
      expect(matchBlockShortcutPattern("[ ]")).toBeNull();
    });
  });

  describe("task headings", () => {
    it("#[] → task h1", () => {
      const result = matchBlockShortcutPattern("#[]");
      expect(result).not.toBeNull();
      expect(result!.kind).toBe("heading");
      expect(result!.newType).toBe("heading");
      expect(result!.metadata).toEqual({ level: 1, taskStatus: "todo" });
      expect(result!.prefixLength).toBe(3);
    });

    it("##[] → task h2", () => {
      const result = matchBlockShortcutPattern("##[]");
      expect(result).not.toBeNull();
      expect(result!.metadata).toEqual({ level: 2, taskStatus: "todo" });
      expect(result!.prefixLength).toBe(4);
    });

    it("###[] → task h3", () => {
      const result = matchBlockShortcutPattern("###[]");
      expect(result).not.toBeNull();
      expect(result!.metadata).toEqual({ level: 3, taskStatus: "todo" });
    });

    it("####[] → task h4", () => {
      const result = matchBlockShortcutPattern("####[]");
      expect(result).not.toBeNull();
      expect(result!.metadata).toEqual({ level: 4, taskStatus: "todo" });
    });

    it("#####[] does not match (max 4)", () => {
      expect(matchBlockShortcutPattern("#####[]")).toBeNull();
    });
  });

  describe("headings", () => {
    it("# → h1", () => {
      const result = matchBlockShortcutPattern("#");
      expect(result).not.toBeNull();
      expect(result!.kind).toBe("heading");
      expect(result!.newType).toBe("heading");
      expect(result!.metadata).toEqual({ level: 1 });
      expect(result!.prefixLength).toBe(1);
    });

    it("## → h2", () => {
      const result = matchBlockShortcutPattern("##");
      expect(result).not.toBeNull();
      expect(result!.metadata).toEqual({ level: 2 });
      expect(result!.prefixLength).toBe(2);
    });

    it("### → h3", () => {
      const result = matchBlockShortcutPattern("###");
      expect(result).not.toBeNull();
      expect(result!.metadata).toEqual({ level: 3 });
    });

    it("#### → h4", () => {
      const result = matchBlockShortcutPattern("####");
      expect(result).not.toBeNull();
      expect(result!.metadata).toEqual({ level: 4 });
    });

    it("##### does not match (max 4)", () => {
      expect(matchBlockShortcutPattern("#####")).toBeNull();
    });

    it("#[] → task h1", () => {
      const result = matchBlockShortcutPattern("#[]");
      expect(result).not.toBeNull();
      expect(result!.kind).toBe("heading");
      expect(result!.newType).toBe("heading");
      expect(result!.metadata).toEqual({ level: 1, taskStatus: "todo" });
    });

    it("##[] → task h2", () => {
      const result = matchBlockShortcutPattern("##[]");
      expect(result).not.toBeNull();
      expect(result!.metadata).toEqual({ level: 2, taskStatus: "todo" });
    });

    it("####[] → task h4", () => {
      const result = matchBlockShortcutPattern("####[]");
      expect(result).not.toBeNull();
      expect(result!.metadata).toEqual({ level: 4, taskStatus: "todo" });
    });
  });

  describe("unordered list", () => {
    it("- → unordered list", () => {
      const result = matchBlockShortcutPattern("-");
      expect(result).not.toBeNull();
      expect(result!.kind).toBe("unordered-list");
      expect(result!.newType).toBe("list");
      expect(result!.metadata).toEqual({ ordered: false });
    });

    it("* → unordered list", () => {
      const result = matchBlockShortcutPattern("*");
      expect(result).not.toBeNull();
      expect(result!.kind).toBe("unordered-list");
    });

    it("+ → unordered list", () => {
      const result = matchBlockShortcutPattern("+");
      expect(result).not.toBeNull();
      expect(result!.kind).toBe("unordered-list");
    });
  });

  describe("ordered list (numeric)", () => {
    it("1. → ordered list", () => {
      const result = matchBlockShortcutPattern("1.");
      expect(result).not.toBeNull();
      expect(result!.kind).toBe("ordered-list");
      expect(result!.newType).toBe("list");
      expect(result!.metadata).toEqual({ ordered: true });
    });

    it("1) → ordered list", () => {
      const result = matchBlockShortcutPattern("1)");
      expect(result).not.toBeNull();
      expect(result!.kind).toBe("ordered-list");
    });
  });

  describe("ordered list (lettered)", () => {
    it("a. → ordered list", () => {
      const result = matchBlockShortcutPattern("a.");
      expect(result).not.toBeNull();
      expect(result!.kind).toBe("ordered-list");
      expect(result!.metadata).toEqual({ ordered: true });
    });

    it("A) → ordered list", () => {
      const result = matchBlockShortcutPattern("A)");
      expect(result).not.toBeNull();
      expect(result!.kind).toBe("ordered-list");
    });
  });

  describe("code block", () => {
    it("``` → code block with plain", () => {
      const result = matchBlockShortcutPattern("```");
      expect(result).not.toBeNull();
      expect(result!.kind).toBe("code-block");
      expect(result!.newType).toBe("code");
      expect(result!.metadata).toEqual({ language: "plain" });
    });

    it("```js → code block with javascript", () => {
      const result = matchBlockShortcutPattern("```js");
      expect(result).not.toBeNull();
      expect(result!.metadata).toEqual({ language: "javascript" });
    });

    it("```ts → code block with typescript", () => {
      const result = matchBlockShortcutPattern("```ts");
      expect(result).not.toBeNull();
      expect(result!.metadata).toEqual({ language: "typescript" });
    });

    it("```py → code block with python", () => {
      const result = matchBlockShortcutPattern("```py");
      expect(result).not.toBeNull();
      expect(result!.metadata).toEqual({ language: "python" });
    });

    it("```rust → code block with rust", () => {
      const result = matchBlockShortcutPattern("```rust");
      expect(result).not.toBeNull();
      expect(result!.metadata).toEqual({ language: "rust" });
    });
  });

  describe("horizontal rule", () => {
    it("--- → horizontal rule", () => {
      const result = matchBlockShortcutPattern("---");
      expect(result).not.toBeNull();
      expect(result!.kind).toBe("horizontal-rule");
      expect(result!.newType).toBe("horizontal-rule");
      expect(result!.metadata).toEqual({});
      expect(result!.prefixLength).toBe(3);
    });

    it("-- does not match", () => {
      expect(matchBlockShortcutPattern("--")).toBeNull();
    });

    it("---- does not match", () => {
      expect(matchBlockShortcutPattern("----")).toBeNull();
    });
  });

  describe("blockquote", () => {
    it("> → blockquote", () => {
      const result = matchBlockShortcutPattern(">");
      expect(result).not.toBeNull();
      expect(result!.kind).toBe("blockquote");
      expect(result!.newType).toBe("blockquote");
      expect(result!.metadata).toEqual({});
      expect(result!.prefixLength).toBe(1);
    });
  });

  describe("non-matching", () => {
    it("returns null for plain text", () => {
      expect(matchBlockShortcutPattern("hello")).toBeNull();
    });

    it("returns null for empty text", () => {
      expect(matchBlockShortcutPattern("")).toBeNull();
    });

    it("returns null for multiple words", () => {
      expect(matchBlockShortcutPattern("some text")).toBeNull();
    });
  });
});

describe("detectBlockShortcut", () => {
  describe("checklist", () => {
    it("[] + space → checklist", () => {
      const result = detectBlockShortcut("[]", 2, " ");
      expect(result).not.toBeNull();
      expect(result!.kind).toBe("checklist");
      expect(result!.newType).toBe("checklist");
      expect(result!.metadata).toEqual({ checked: false });
      expect(result!.prefixLength).toBe(3);
    });

    it("[x] + space does not match", () => {
      expect(detectBlockShortcut("[x]", 3, " ")).toBeNull();
    });
  });

  describe("task headings", () => {
    it("#[] + space → task h1", () => {
      const result = detectBlockShortcut("#[]", 3, " ");
      expect(result).not.toBeNull();
      expect(result!.kind).toBe("heading");
      expect(result!.newType).toBe("heading");
      expect(result!.metadata).toEqual({ level: 1, taskStatus: "todo" });
      expect(result!.prefixLength).toBe(4);
    });

    it("##[] + space → task h2", () => {
      const result = detectBlockShortcut("##[]", 4, " ");
      expect(result).not.toBeNull();
      expect(result!.metadata).toEqual({ level: 2, taskStatus: "todo" });
      expect(result!.prefixLength).toBe(5);
    });

    it("###[] + space → task h3", () => {
      const result = detectBlockShortcut("###[]", 5, " ");
      expect(result).not.toBeNull();
      expect(result!.metadata).toEqual({ level: 3, taskStatus: "todo" });
    });

    it("####[] + space → task h4", () => {
      const result = detectBlockShortcut("####[]", 6, " ");
      expect(result).not.toBeNull();
      expect(result!.metadata).toEqual({ level: 4, taskStatus: "todo" });
    });
  });

  describe("headings", () => {
    it("# + space → h1", () => {
      const result = detectBlockShortcut("#", 1, " ");
      expect(result).not.toBeNull();
      expect(result!.kind).toBe("heading");
      expect(result!.newType).toBe("heading");
      expect(result!.metadata).toEqual({ level: 1 });
      expect(result!.prefixLength).toBe(2);
    });

    it("## + space → h2", () => {
      const result = detectBlockShortcut("##", 2, " ");
      expect(result).not.toBeNull();
      expect(result!.metadata).toEqual({ level: 2 });
      expect(result!.prefixLength).toBe(3);
    });

    it("### + space → h3", () => {
      const result = detectBlockShortcut("###", 3, " ");
      expect(result).not.toBeNull();
      expect(result!.metadata).toEqual({ level: 3 });
    });

    it("#### + space → h4", () => {
      const result = detectBlockShortcut("####", 4, " ");
      expect(result).not.toBeNull();
      expect(result!.metadata).toEqual({ level: 4 });
    });

    it("##### does not match (max 4)", () => {
      const result = detectBlockShortcut("#####", 5, " ");
      expect(result).toBeNull();
    });
  });

  describe("unordered list", () => {
    it("- + space → unordered list", () => {
      const result = detectBlockShortcut("-", 1, " ");
      expect(result).not.toBeNull();
      expect(result!.kind).toBe("unordered-list");
      expect(result!.newType).toBe("list");
      expect(result!.metadata).toEqual({ ordered: false });
    });

    it("* + space → unordered list", () => {
      const result = detectBlockShortcut("*", 1, " ");
      expect(result).not.toBeNull();
      expect(result!.kind).toBe("unordered-list");
      expect(result!.metadata).toEqual({ ordered: false });
    });

    it("+ + space → unordered list", () => {
      const result = detectBlockShortcut("+", 1, " ");
      expect(result).not.toBeNull();
      expect(result!.kind).toBe("unordered-list");
      expect(result!.metadata).toEqual({ ordered: false });
    });
  });

  describe("ordered list (numeric)", () => {
    it("1. + space → ordered list", () => {
      const result = detectBlockShortcut("1.", 2, " ");
      expect(result).not.toBeNull();
      expect(result!.kind).toBe("ordered-list");
      expect(result!.newType).toBe("list");
      expect(result!.metadata).toEqual({ ordered: true });
    });

    it("1) + space → ordered list", () => {
      const result = detectBlockShortcut("1)", 2, " ");
      expect(result).not.toBeNull();
      expect(result!.kind).toBe("ordered-list");
      expect(result!.metadata).toEqual({ ordered: true });
    });

    it("23. + space → ordered list", () => {
      const result = detectBlockShortcut("23.", 3, " ");
      expect(result).not.toBeNull();
      expect(result!.kind).toBe("ordered-list");
    });
  });

  describe("ordered list (lettered)", () => {
    it("a. + space → ordered list", () => {
      const result = detectBlockShortcut("a.", 2, " ");
      expect(result).not.toBeNull();
      expect(result!.kind).toBe("ordered-list");
      expect(result!.metadata).toEqual({ ordered: true });
    });

    it("A) + space → ordered list", () => {
      const result = detectBlockShortcut("A)", 2, " ");
      expect(result).not.toBeNull();
      expect(result!.kind).toBe("ordered-list");
    });

    it("b. + space → ordered list", () => {
      const result = detectBlockShortcut("b.", 2, " ");
      expect(result).not.toBeNull();
    });
  });

  describe("code block", () => {
    it("``` + space → code block with plain", () => {
      const result = detectBlockShortcut("```", 3, " ");
      expect(result).not.toBeNull();
      expect(result!.kind).toBe("code-block");
      expect(result!.newType).toBe("code");
      expect(result!.metadata).toEqual({ language: "plain" });
      expect(result!.prefixLength).toBe(4);
    });

    it("```js + space → code block with javascript", () => {
      const result = detectBlockShortcut("```js", 5, " ");
      expect(result).not.toBeNull();
      expect(result!.kind).toBe("code-block");
      expect(result!.newType).toBe("code");
      expect(result!.metadata).toEqual({ language: "javascript" });
    });

    it("```ts + space → code block with typescript", () => {
      const result = detectBlockShortcut("```ts", 5, " ");
      expect(result).not.toBeNull();
      expect(result!.metadata).toEqual({ language: "typescript" });
    });

    it("```py + space → code block with python", () => {
      const result = detectBlockShortcut("```py", 5, " ");
      expect(result).not.toBeNull();
      expect(result!.metadata).toEqual({ language: "python" });
    });

    it("```python + space → code block with python", () => {
      const result = detectBlockShortcut("```python", 9, " ");
      expect(result).not.toBeNull();
      expect(result!.metadata).toEqual({ language: "python" });
    });

    it("```rust + space → code block with rust", () => {
      const result = detectBlockShortcut("```rust", 7, " ");
      expect(result).not.toBeNull();
      expect(result!.metadata).toEqual({ language: "rust" });
    });
  });

  describe("horizontal rule", () => {
    it("--- + space → horizontal rule", () => {
      const result = detectBlockShortcut("---", 3, " ");
      expect(result).not.toBeNull();
      expect(result!.kind).toBe("horizontal-rule");
      expect(result!.newType).toBe("horizontal-rule");
      expect(result!.metadata).toEqual({});
      expect(result!.prefixLength).toBe(4);
    });

    it("-- + space does not match (too short)", () => {
      const result = detectBlockShortcut("--", 2, " ");
      expect(result).toBeNull();
    });

    it("---- + space does not match (too long)", () => {
      const result = detectBlockShortcut("----", 4, " ");
      expect(result).toBeNull();
    });
  });

  describe("blockquote", () => {
    it("> + space → blockquote", () => {
      const result = detectBlockShortcut(">", 1, " ");
      expect(result).not.toBeNull();
      expect(result!.kind).toBe("blockquote");
      expect(result!.newType).toBe("blockquote");
      expect(result!.metadata).toEqual({});
      expect(result!.prefixLength).toBe(2);
    });
  });

  describe("with trailing text (prefix at start of non-empty block)", () => {
    it("# + space with trailing text → h1", () => {
      // User typed "#" at start of "Hello", text is now "#Hello", cursor at 1
      const result = detectBlockShortcut("#Hello", 1, " ");
      expect(result).not.toBeNull();
      expect(result!.kind).toBe("heading");
      expect(result!.newType).toBe("heading");
      expect(result!.metadata).toEqual({ level: 1 });
      expect(result!.prefixLength).toBe(2);
    });

    it("## + space with trailing text → h2", () => {
      const result = detectBlockShortcut("##Hello world", 2, " ");
      expect(result).not.toBeNull();
      expect(result!.kind).toBe("heading");
      expect(result!.metadata).toEqual({ level: 2 });
    });

    it("- + space with trailing text → unordered list", () => {
      const result = detectBlockShortcut("-Hello", 1, " ");
      expect(result).not.toBeNull();
      expect(result!.kind).toBe("unordered-list");
      expect(result!.newType).toBe("list");
      expect(result!.metadata).toEqual({ ordered: false });
    });

    it("[] + space with trailing text → checklist", () => {
      const result = detectBlockShortcut("[]Hello", 2, " ");
      expect(result).not.toBeNull();
      expect(result!.kind).toBe("checklist");
      expect(result!.newType).toBe("checklist");
      expect(result!.metadata).toEqual({ checked: false });
    });

    it("> + space with trailing text → blockquote", () => {
      const result = detectBlockShortcut(">Hello", 1, " ");
      expect(result).not.toBeNull();
      expect(result!.kind).toBe("blockquote");
      expect(result!.newType).toBe("blockquote");
    });

    it("1. + space with trailing text → ordered list", () => {
      const result = detectBlockShortcut("1.Hello", 2, " ");
      expect(result).not.toBeNull();
      expect(result!.kind).toBe("ordered-list");
      expect(result!.newType).toBe("list");
      expect(result!.metadata).toEqual({ ordered: true });
    });

    it("#[] + space with trailing text → task heading", () => {
      const result = detectBlockShortcut("#[]Hello", 3, " ");
      expect(result).not.toBeNull();
      expect(result!.kind).toBe("heading");
      expect(result!.metadata).toEqual({ level: 1, taskStatus: "todo" });
    });

    it("does not match when prefix is in the middle of text", () => {
      // Cursor at position 6, text before cursor is "Hello " — not a pattern
      expect(detectBlockShortcut("Hello #world", 6, " ")).toBeNull();
    });
  });

  describe("non-matching", () => {
    it("returns null when char is not space", () => {
      expect(detectBlockShortcut("#", 1, "a")).toBeNull();
    });

    it("matches when cursor is not at end but prefix before cursor is valid", () => {
      // "# hello" with cursor at 1: text before cursor is "#" → heading
      const result = detectBlockShortcut("# hello", 1, " ");
      expect(result).not.toBeNull();
      expect(result!.kind).toBe("heading");
    });

    it("returns null for plain text", () => {
      expect(detectBlockShortcut("hello", 5, " ")).toBeNull();
    });

    it("returns null for empty text", () => {
      expect(detectBlockShortcut("", 0, " ")).toBeNull();
    });

    it("returns null for multiple words", () => {
      expect(detectBlockShortcut("some text", 9, " ")).toBeNull();
    });
  });
});

describe("detectImmediateBlockShortcut", () => {
  it("-- + - → horizontal rule", () => {
    const result = detectImmediateBlockShortcut("--", 2, "-");
    expect(result).not.toBeNull();
    expect(result!.kind).toBe("horizontal-rule");
    expect(result!.newType).toBe("horizontal-rule");
    expect(result!.metadata).toEqual({});
    expect(result!.prefixLength).toBe(3);
  });

  it("--- + x → null (not an immediate pattern)", () => {
    expect(detectImmediateBlockShortcut("---", 3, "x")).toBeNull();
  });

  it("- + - → null (only two dashes)", () => {
    expect(detectImmediateBlockShortcut("-", 1, "-")).toBeNull();
  });

  it("'' + - → null (only one dash)", () => {
    expect(detectImmediateBlockShortcut("", 0, "-")).toBeNull();
  });

  it("--- + - → null (four dashes)", () => {
    expect(detectImmediateBlockShortcut("---", 3, "-")).toBeNull();
  });

  it("-- + space → null (not a dash)", () => {
    expect(detectImmediateBlockShortcut("--", 2, " ")).toBeNull();
  });

  it("cursor not at end → null", () => {
    expect(detectImmediateBlockShortcut("---", 1, "-")).toBeNull();
  });
});
