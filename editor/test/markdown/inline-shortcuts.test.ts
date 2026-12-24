import { describe, it, expect } from "vitest";
import { detectInlineShortcut } from "@/markdown/inline-shortcuts";

describe("detectInlineShortcut", () => {
  describe("bold (**)", () => {
    it("detects bold when typing closing *", () => {
      // Text is "**hello*" and user types "*"
      const result = detectInlineShortcut("**hello*", 8, "*");
      expect(result).not.toBeNull();
      expect(result!.kind).toBe("bold");
      expect(result!.attribute).toEqual({ bold: true });
      expect(result!.openMarkerStart).toBe(0);
      expect(result!.openMarkerEnd).toBe(2);
      expect(result!.contentStart).toBe(2);
      expect(result!.contentEnd).toBe(7);
      expect(result!.closeMarkerEnd).toBe(9);
    });

    it("detects bold with content in middle of text", () => {
      // Text is "before **bold*" and user types "*"
      const result = detectInlineShortcut("before **bold*", 14, "*");
      expect(result).not.toBeNull();
      expect(result!.kind).toBe("bold");
      expect(result!.openMarkerStart).toBe(7);
      expect(result!.openMarkerEnd).toBe(9);
      expect(result!.contentStart).toBe(9);
      expect(result!.contentEnd).toBe(13);
    });

    it("returns null when no opening ** found", () => {
      const result = detectInlineShortcut("hello*", 6, "*");
      expect(result).toBeNull();
    });

    it("returns null when content between markers is empty", () => {
      // Text is "***" and user types "*" — that's "**" open + "*" close first char, no content
      const result = detectInlineShortcut("***", 3, "*");
      expect(result).toBeNull();
    });

    it("returns null when preceding char is not *", () => {
      const result = detectInlineShortcut("**hello", 7, "*");
      expect(result).toBeNull();
    });

    it("detects bold with single-char content", () => {
      // Text is "**x*" and user types "*"
      const result = detectInlineShortcut("**x*", 4, "*");
      expect(result).not.toBeNull();
      expect(result!.kind).toBe("bold");
      expect(result!.contentStart).toBe(2);
      expect(result!.contentEnd).toBe(3);
    });
  });

  describe("italic (_)", () => {
    it("detects italic when typing closing _", () => {
      // Text is "_hello" and user types "_"
      const result = detectInlineShortcut("_hello", 6, "_");
      expect(result).not.toBeNull();
      expect(result!.kind).toBe("italic");
      expect(result!.attribute).toEqual({ italic: true });
      expect(result!.openMarkerStart).toBe(0);
      expect(result!.openMarkerEnd).toBe(1);
      expect(result!.contentStart).toBe(1);
      expect(result!.contentEnd).toBe(6);
      expect(result!.closeMarkerEnd).toBe(7);
    });

    it("detects italic in middle of text", () => {
      // Text is "before _italic" and user types "_"
      const result = detectInlineShortcut("before _italic", 14, "_");
      expect(result).not.toBeNull();
      expect(result!.kind).toBe("italic");
      expect(result!.openMarkerStart).toBe(7);
      expect(result!.contentStart).toBe(8);
      expect(result!.contentEnd).toBe(14);
    });

    it("returns null when no opening _ found", () => {
      const result = detectInlineShortcut("hello", 5, "_");
      expect(result).toBeNull();
    });

    it("returns null when content is empty", () => {
      // Text is "_" and user types "_"
      const result = detectInlineShortcut("_", 1, "_");
      expect(result).toBeNull();
    });

    it("detects italic with single-char content", () => {
      const result = detectInlineShortcut("_x", 2, "_");
      expect(result).not.toBeNull();
      expect(result!.contentStart).toBe(1);
      expect(result!.contentEnd).toBe(2);
    });
  });

  describe("italic (*)", () => {
    it("detects italic when typing closing *", () => {
      // Text is "*hello" and user types "*"
      const result = detectInlineShortcut("*hello", 6, "*");
      expect(result).not.toBeNull();
      expect(result!.kind).toBe("italic");
      expect(result!.attribute).toEqual({ italic: true });
      expect(result!.openMarkerStart).toBe(0);
      expect(result!.openMarkerEnd).toBe(1);
      expect(result!.contentStart).toBe(1);
      expect(result!.contentEnd).toBe(6);
      expect(result!.closeMarkerEnd).toBe(7);
    });

    it("detects italic in middle of text", () => {
      // Text is "before *italic" and user types "*"
      const result = detectInlineShortcut("before *italic", 14, "*");
      expect(result).not.toBeNull();
      expect(result!.kind).toBe("italic");
      expect(result!.openMarkerStart).toBe(7);
      expect(result!.contentStart).toBe(8);
      expect(result!.contentEnd).toBe(14);
    });

    it("returns null when no opening * found", () => {
      const result = detectInlineShortcut("hello", 5, "*");
      expect(result).toBeNull();
    });

    it("returns null when content is empty", () => {
      // Text is "*" and user types "*" — bold check fails (only one *), italic content is empty
      const result = detectInlineShortcut("*", 1, "*");
      expect(result).toBeNull();
    });

    it("does not match opening * that is part of **", () => {
      // Text is "**hello" and user types "*" — the `**` is a bold marker, not two italic markers
      // Italic should skip both `*` chars since they're adjacent to each other
      const result = detectInlineShortcut("**hello", 7, "*");
      expect(result).toBeNull();
    });

    it("prefers bold over italic when both could match", () => {
      // Text is "**bold*" and user types "*" — should match bold, not italic
      const result = detectInlineShortcut("**bold*", 7, "*");
      expect(result).not.toBeNull();
      expect(result!.kind).toBe("bold");
    });

    it("detects italic with single-char content", () => {
      const result = detectInlineShortcut("*x", 2, "*");
      expect(result).not.toBeNull();
      expect(result!.kind).toBe("italic");
      expect(result!.contentStart).toBe(1);
      expect(result!.contentEnd).toBe(2);
    });
  });

  describe("strikethrough (~~)", () => {
    it("detects strikethrough when typing closing ~", () => {
      // Text is "~~hello~" and user types "~"
      const result = detectInlineShortcut("~~hello~", 8, "~");
      expect(result).not.toBeNull();
      expect(result!.kind).toBe("strikethrough");
      expect(result!.attribute).toEqual({ strikethrough: true });
      expect(result!.openMarkerStart).toBe(0);
      expect(result!.openMarkerEnd).toBe(2);
      expect(result!.contentStart).toBe(2);
      expect(result!.contentEnd).toBe(7);
      expect(result!.closeMarkerEnd).toBe(9);
    });

    it("detects strikethrough in middle of text", () => {
      // Text is "before ~~struck~" and user types "~"
      const result = detectInlineShortcut("before ~~struck~", 16, "~");
      expect(result).not.toBeNull();
      expect(result!.kind).toBe("strikethrough");
      expect(result!.openMarkerStart).toBe(7);
      expect(result!.openMarkerEnd).toBe(9);
      expect(result!.contentStart).toBe(9);
      expect(result!.contentEnd).toBe(15);
    });

    it("returns null when no opening ~~ found", () => {
      const result = detectInlineShortcut("hello~", 6, "~");
      expect(result).toBeNull();
    });

    it("returns null when preceding char is not ~", () => {
      const result = detectInlineShortcut("~~hello", 7, "~");
      expect(result).toBeNull();
    });

    it("returns null when content between markers is empty", () => {
      // Text is "~~~" and user types "~"
      const result = detectInlineShortcut("~~~", 3, "~");
      expect(result).toBeNull();
    });

    it("detects strikethrough with single-char content", () => {
      const result = detectInlineShortcut("~~x~", 4, "~");
      expect(result).not.toBeNull();
      expect(result!.kind).toBe("strikethrough");
      expect(result!.contentStart).toBe(2);
      expect(result!.contentEnd).toBe(3);
    });
  });

  describe("code (`)", () => {
    it("detects code when typing closing backtick", () => {
      const result = detectInlineShortcut("`code", 5, "`");
      expect(result).not.toBeNull();
      expect(result!.kind).toBe("code");
      expect(result!.attribute).toEqual({ code: true });
      expect(result!.openMarkerStart).toBe(0);
      expect(result!.openMarkerEnd).toBe(1);
      expect(result!.contentStart).toBe(1);
      expect(result!.contentEnd).toBe(5);
      expect(result!.closeMarkerEnd).toBe(6);
    });

    it("detects code in middle of text", () => {
      const result = detectInlineShortcut("use `func", 9, "`");
      expect(result).not.toBeNull();
      expect(result!.kind).toBe("code");
      expect(result!.openMarkerStart).toBe(4);
      expect(result!.contentStart).toBe(5);
      expect(result!.contentEnd).toBe(9);
    });

    it("returns null when no opening backtick found", () => {
      const result = detectInlineShortcut("hello", 5, "`");
      expect(result).toBeNull();
    });

    it("returns null when content is empty", () => {
      const result = detectInlineShortcut("`", 1, "`");
      expect(result).toBeNull();
    });

    it("returns null when preceding char is a backtick (consecutive backticks)", () => {
      // Text is "``" and user types "`" — building a ``` code fence
      const result = detectInlineShortcut("``", 2, "`");
      expect(result).toBeNull();
    });

    it("returns null for double backtick at start of block", () => {
      // Text is "`" and user types "`" — the second of three for ```
      // This has empty content so it's already null, but verify the path
      const result = detectInlineShortcut("`", 1, "`");
      expect(result).toBeNull();
    });
  });

  describe("non-matching characters", () => {
    it("returns null for regular characters", () => {
      expect(detectInlineShortcut("hello", 5, "a")).toBeNull();
      expect(detectInlineShortcut("hello", 5, " ")).toBeNull();
      expect(detectInlineShortcut("hello", 5, "1")).toBeNull();
    });
  });
});
