import { describe, it, expect } from "vitest";
import { AttributedString } from "@/attributed-string";

describe("AttributedString", () => {
  // ── Construction ────────────────────────────────────────────────

  describe("construction", () => {
    it("creates an empty string", () => {
      const s = AttributedString.empty();
      expect(s.length).toBe(0);
      expect(s.text).toBe("");
      expect(s.spans).toEqual([]);
      expect(s.isEmpty()).toBe(true);
    });

    it("creates from plain text", () => {
      const s = AttributedString.fromPlain("hello");
      expect(s.length).toBe(5);
      expect(s.text).toBe("hello");
      expect(s.spans).toHaveLength(1);
      expect(s.spans[0].text).toBe("hello");
      expect(s.spans[0].attributes).toEqual({});
    });

    it("creates from plain text with attributes", () => {
      const s = AttributedString.fromPlain("hello", { bold: true });
      expect(s.spans[0].attributes).toEqual({ bold: true });
    });

    it("creates from spans", () => {
      const s = AttributedString.fromSpans([
        { text: "hel", attributes: { bold: true } },
        { text: "lo", attributes: {} },
      ]);
      expect(s.text).toBe("hello");
      expect(s.spans).toHaveLength(2);
    });

    it("normalizes adjacent spans with same attributes", () => {
      const s = AttributedString.fromSpans([
        { text: "hel", attributes: { bold: true } },
        { text: "lo", attributes: { bold: true } },
      ]);
      expect(s.spans).toHaveLength(1);
      expect(s.spans[0].text).toBe("hello");
    });

    it("removes empty spans during construction", () => {
      const s = AttributedString.fromSpans([
        { text: "", attributes: {} },
        { text: "hello", attributes: {} },
        { text: "", attributes: { bold: true } },
      ]);
      expect(s.spans).toHaveLength(1);
      expect(s.text).toBe("hello");
    });

    it("fromPlain with empty string returns empty", () => {
      const s = AttributedString.fromPlain("");
      expect(s.isEmpty()).toBe(true);
    });
  });

  // ── attributesAt ────────────────────────────────────────────────

  describe("attributesAt", () => {
    it("returns attributes at a given offset", () => {
      const s = AttributedString.fromSpans([
        { text: "hel", attributes: { bold: true } },
        { text: "lo", attributes: { italic: true } },
      ]);
      expect(s.attributesAt(0)).toEqual({ bold: true });
      expect(s.attributesAt(2)).toEqual({ bold: true });
      expect(s.attributesAt(3)).toEqual({ italic: true });
      expect(s.attributesAt(4)).toEqual({ italic: true });
    });

    it("returns last span attrs at end offset", () => {
      const s = AttributedString.fromPlain("hi", { bold: true });
      expect(s.attributesAt(2)).toEqual({ bold: true });
    });

    it("returns empty attrs for empty string", () => {
      expect(AttributedString.empty().attributesAt(0)).toEqual({});
    });

    it("returns empty attrs for negative offset", () => {
      expect(AttributedString.fromPlain("hi").attributesAt(-1)).toEqual({});
    });

    it("with side='left' at position 0, returns empty attrs (no inheritance from following span)", () => {
      const s = AttributedString.fromSpans([
        { text: "bold", attributes: { bold: true } },
        { text: " plain", attributes: {} },
      ]);
      expect(s.attributesAt(0, "left")).toEqual({});
    });

    it("with side='right' at position 0, returns first span attrs (default behavior)", () => {
      const s = AttributedString.fromSpans([
        { text: "bold", attributes: { bold: true } },
        { text: " plain", attributes: {} },
      ]);
      expect(s.attributesAt(0, "right")).toEqual({ bold: true });
    });

    it("with side='left' at mid-string offset, returns left span attrs", () => {
      const s = AttributedString.fromSpans([
        { text: "plain", attributes: {} },
        { text: "bold", attributes: { bold: true } },
      ]);
      // At offset 5 (boundary between "plain" and "bold"), left side = plain's attrs
      expect(s.attributesAt(5, "left")).toEqual({});
      // right side = bold's attrs
      expect(s.attributesAt(5, "right")).toEqual({ bold: true });
    });

    it("with side='left' inside a span, returns that span's attrs", () => {
      const s = AttributedString.fromPlain("hello", { bold: true });
      expect(s.attributesAt(2, "left")).toEqual({ bold: true });
    });

    it("with side='left' on empty string, returns empty attrs", () => {
      expect(AttributedString.empty().attributesAt(0, "left")).toEqual({});
    });

    it("with side='left' when first span is plain, returns empty at position 0", () => {
      const s = AttributedString.fromPlain("hello");
      expect(s.attributesAt(0, "left")).toEqual({});
    });
  });

  // ── insertAt ────────────────────────────────────────────────────

  describe("insertAt", () => {
    it("inserts at the beginning", () => {
      const s = AttributedString.fromPlain("world").insertAt(0, "hello ");
      expect(s.text).toBe("hello world");
    });

    it("inserts at the end", () => {
      const s = AttributedString.fromPlain("hello").insertAt(5, " world");
      expect(s.text).toBe("hello world");
    });

    it("inserts in the middle", () => {
      const s = AttributedString.fromPlain("hllo").insertAt(1, "e");
      expect(s.text).toBe("hello");
    });

    it("inherits attributes at insertion point", () => {
      const s = AttributedString.fromPlain("hello", { bold: true }).insertAt(
        2,
        "XX",
      );
      expect(s.spans).toHaveLength(1);
      expect(s.spans[0].attributes).toEqual({ bold: true });
    });

    it("uses explicit attributes when provided", () => {
      const s = AttributedString.fromPlain("hello").insertAt(2, "XX", {
        italic: true,
      });
      expect(s.spans).toHaveLength(3);
      expect(s.spans[1].text).toBe("XX");
      expect(s.spans[1].attributes).toEqual({ italic: true });
    });

    it("inserting empty text returns same instance", () => {
      const s = AttributedString.fromPlain("hello");
      expect(s.insertAt(0, "")).toBe(s);
    });

    it("clamps offset to bounds", () => {
      const s = AttributedString.fromPlain("hi").insertAt(100, "!");
      expect(s.text).toBe("hi!");
    });

    it("inserts into empty string", () => {
      const s = AttributedString.empty().insertAt(0, "hello");
      expect(s.text).toBe("hello");
    });

    it("inserting at position 0 before bold text does NOT inherit bold", () => {
      const s = AttributedString.fromPlain("bold text", { bold: true }).insertAt(0, "plain ");
      expect(s.text).toBe("plain bold text");
      expect(s.spans).toHaveLength(2);
      expect(s.spans[0].text).toBe("plain ");
      expect(s.spans[0].attributes).toEqual({});
      expect(s.spans[1].text).toBe("bold text");
      expect(s.spans[1].attributes).toEqual({ bold: true });
    });

    it("inserting at position 0 with explicit bold attrs still works", () => {
      const s = AttributedString.fromPlain("text").insertAt(0, "bold ", { bold: true });
      expect(s.spans[0].text).toBe("bold ");
      expect(s.spans[0].attributes).toEqual({ bold: true });
    });

    it("inserting in the middle of bold text still inherits bold", () => {
      const s = AttributedString.fromPlain("bold", { bold: true }).insertAt(2, "XX");
      expect(s.spans).toHaveLength(1);
      expect(s.spans[0].text).toBe("boXXld");
      expect(s.spans[0].attributes).toEqual({ bold: true });
    });

    it("inserting at the end of bold text still inherits bold", () => {
      const s = AttributedString.fromPlain("bold", { bold: true }).insertAt(4, " more");
      expect(s.spans).toHaveLength(1);
      expect(s.spans[0].text).toBe("bold more");
      expect(s.spans[0].attributes).toEqual({ bold: true });
    });

    it("inserting at span boundary inherits from left span", () => {
      const s = AttributedString.fromSpans([
        { text: "plain", attributes: {} },
        { text: "bold", attributes: { bold: true } },
      ]).insertAt(5, "X");
      // At the boundary between plain and bold, should inherit from left (plain = {})
      expect(s.spans[0].text).toBe("plainX");
      expect(s.spans[0].attributes).toEqual({});
      expect(s.spans[1].text).toBe("bold");
      expect(s.spans[1].attributes).toEqual({ bold: true });
    });
  });

  // ── deleteRange ─────────────────────────────────────────────────

  describe("deleteRange", () => {
    it("deletes from the beginning", () => {
      const s = AttributedString.fromPlain("hello").deleteRange(0, 2);
      expect(s.text).toBe("llo");
    });

    it("deletes from the end", () => {
      const s = AttributedString.fromPlain("hello").deleteRange(3, 5);
      expect(s.text).toBe("hel");
    });

    it("deletes from the middle", () => {
      const s = AttributedString.fromPlain("hello").deleteRange(1, 4);
      expect(s.text).toBe("ho");
    });

    it("deletes across spans", () => {
      const s = AttributedString.fromSpans([
        { text: "hel", attributes: { bold: true } },
        { text: "lo", attributes: {} },
      ]).deleteRange(2, 4);
      expect(s.text).toBe("heo");
    });

    it("no-op if start >= end", () => {
      const s = AttributedString.fromPlain("hello");
      expect(s.deleteRange(3, 3).text).toBe("hello");
      expect(s.deleteRange(4, 2).text).toBe("hello");
    });

    it("clamps to bounds", () => {
      const s = AttributedString.fromPlain("hello").deleteRange(-5, 100);
      expect(s.text).toBe("");
    });
  });

  // ── applyAttributes ────────────────────────────────────────────

  describe("applyAttributes", () => {
    it("applies bold to a range", () => {
      const s = AttributedString.fromPlain("hello world").applyAttributes(0, 5, {
        bold: true,
      });
      expect(s.spans).toHaveLength(2);
      expect(s.spans[0].text).toBe("hello");
      expect(s.spans[0].attributes).toEqual({ bold: true });
      expect(s.spans[1].text).toBe(" world");
      expect(s.spans[1].attributes).toEqual({});
    });

    it("merges with existing attributes", () => {
      const s = AttributedString.fromPlain("hello", { bold: true }).applyAttributes(
        0,
        5,
        { italic: true },
      );
      expect(s.spans[0].attributes).toEqual({ bold: true, italic: true });
    });

    it("no-op for empty range", () => {
      const s = AttributedString.fromPlain("hello");
      expect(s.applyAttributes(2, 2, { bold: true })).toBe(s);
    });

    it("no-op for empty attrs", () => {
      const s = AttributedString.fromPlain("hello");
      expect(s.applyAttributes(0, 5, {})).toBe(s);
    });

    it("works across multiple spans", () => {
      const s = AttributedString.fromSpans([
        { text: "aaa", attributes: {} },
        { text: "bbb", attributes: { italic: true } },
        { text: "ccc", attributes: {} },
      ]).applyAttributes(1, 8, { bold: true });

      expect(s.text).toBe("aaabbbccc");
      // "a" | "aa"bold | "bbb"bold+italic | "cc"bold | "c"
      expect(s.spans.length).toBe(5);
      expect(s.spans[1].attributes).toEqual({ bold: true });
      expect(s.spans[2].attributes).toEqual({ italic: true, bold: true });
    });
  });

  // ── removeAttributes ───────────────────────────────────────────

  describe("removeAttributes", () => {
    it("removes a specific attribute from a range", () => {
      const s = AttributedString.fromPlain("hello", {
        bold: true,
        italic: true,
      }).removeAttributes(0, 5, ["bold"]);
      expect(s.spans[0].attributes).toEqual({ italic: true });
    });

    it("no-op for empty range", () => {
      const s = AttributedString.fromPlain("hello", { bold: true });
      expect(s.removeAttributes(2, 2, ["bold"])).toBe(s);
    });

    it("no-op for empty keys", () => {
      const s = AttributedString.fromPlain("hello", { bold: true });
      expect(s.removeAttributes(0, 5, [])).toBe(s);
    });

    it("handles partial range", () => {
      const s = AttributedString.fromPlain("hello", {
        bold: true,
      }).removeAttributes(2, 4, ["bold"]);
      expect(s.spans).toHaveLength(3);
      expect(s.spans[0].attributes).toEqual({ bold: true });
      expect(s.spans[1].attributes).toEqual({});
      expect(s.spans[2].attributes).toEqual({ bold: true });
    });
  });

  // ── slice ───────────────────────────────────────────────────────

  describe("slice", () => {
    it("slices a range", () => {
      const s = AttributedString.fromPlain("hello world").slice(6, 11);
      expect(s.text).toBe("world");
    });

    it("preserves attributes in slice", () => {
      const s = AttributedString.fromSpans([
        { text: "hel", attributes: { bold: true } },
        { text: "lo", attributes: {} },
      ]).slice(1, 4);
      expect(s.text).toBe("ell");
      expect(s.spans).toHaveLength(2);
      expect(s.spans[0].text).toBe("el");
      expect(s.spans[0].attributes).toEqual({ bold: true });
    });

    it("returns empty for empty range", () => {
      const s = AttributedString.fromPlain("hello").slice(3, 3);
      expect(s.isEmpty()).toBe(true);
    });

    it("clamps to bounds", () => {
      const s = AttributedString.fromPlain("hello").slice(-5, 100);
      expect(s.text).toBe("hello");
    });
  });

  // ── concat ──────────────────────────────────────────────────────

  describe("concat", () => {
    it("concatenates two strings", () => {
      const a = AttributedString.fromPlain("hello");
      const b = AttributedString.fromPlain(" world");
      const c = a.concat(b);
      expect(c.text).toBe("hello world");
    });

    it("merges adjacent spans with same attributes", () => {
      const a = AttributedString.fromPlain("hel", { bold: true });
      const b = AttributedString.fromPlain("lo", { bold: true });
      const c = a.concat(b);
      expect(c.spans).toHaveLength(1);
      expect(c.text).toBe("hello");
    });

    it("concat with empty returns equivalent", () => {
      const a = AttributedString.fromPlain("hello");
      const c = a.concat(AttributedString.empty());
      expect(c.text).toBe("hello");
    });
  });

  // ── JSON round-trip ─────────────────────────────────────────────

  describe("serialization", () => {
    it("round-trips through JSON", () => {
      const original = AttributedString.fromSpans([
        { text: "hello ", attributes: { bold: true } },
        { text: "world", attributes: { italic: true, size: 16 } },
      ]);
      const json = original.toJSON();
      const restored = AttributedString.fromJSON(json);
      expect(restored.equals(original)).toBe(true);
      expect(restored.text).toBe(original.text);
    });

    it("handles empty string round-trip", () => {
      const original = AttributedString.empty();
      const restored = AttributedString.fromJSON(original.toJSON());
      expect(restored.isEmpty()).toBe(true);
    });
  });

  // ── equals ──────────────────────────────────────────────────────

  describe("equals", () => {
    it("equal strings are equal", () => {
      const a = AttributedString.fromPlain("hello", { bold: true });
      const b = AttributedString.fromPlain("hello", { bold: true });
      expect(a.equals(b)).toBe(true);
    });

    it("different text is not equal", () => {
      const a = AttributedString.fromPlain("hello");
      const b = AttributedString.fromPlain("world");
      expect(a.equals(b)).toBe(false);
    });

    it("different attributes is not equal", () => {
      const a = AttributedString.fromPlain("hello", { bold: true });
      const b = AttributedString.fromPlain("hello");
      expect(a.equals(b)).toBe(false);
    });

    it("different span count is not equal", () => {
      const a = AttributedString.fromSpans([
        { text: "hel", attributes: {} },
        { text: "lo", attributes: { bold: true } },
      ]);
      const b = AttributedString.fromPlain("hello");
      expect(a.equals(b)).toBe(false);
    });
  });

  // ── Immutability ────────────────────────────────────────────────

  describe("immutability", () => {
    it("insertAt does not mutate original", () => {
      const original = AttributedString.fromPlain("hello");
      const modified = original.insertAt(0, "X");
      expect(original.text).toBe("hello");
      expect(modified.text).toBe("Xhello");
    });

    it("deleteRange does not mutate original", () => {
      const original = AttributedString.fromPlain("hello");
      const modified = original.deleteRange(0, 2);
      expect(original.text).toBe("hello");
      expect(modified.text).toBe("llo");
    });

    it("applyAttributes does not mutate original", () => {
      const original = AttributedString.fromPlain("hello");
      original.applyAttributes(0, 5, { bold: true });
      expect(original.spans[0].attributes).toEqual({});
    });
  });
});
