/**
 * Comprehensive test suite for reconcileAttributedString.
 *
 * Core invariant: for any AttributedString, reconcileAttributedString applied
 * to a target produces the same observable DOM as renderAttributedString.
 *
 * Tests are organized as:
 *   1. Helpers & snapshot utilities
 *   2. Empty-state transitions
 *   3. Single-span mutations (all attribute types)
 *   4. Multi-span transitions (inserts, deletes, format changes)
 *   5. Node identity / reuse verification
 *   6. Special content (Unicode, HTML entities, long text, newlines)
 *   7. Sequential multi-step sequences (stateful reconciler)
 *   8. Fuzzy / property-based testing (seeded random edit sequences)
 */

import { describe, it, expect, beforeEach } from "vitest";
import { AttributedString } from "@/attributed-string";
import type { Attributes } from "@/attributed-string/types";
import { renderAttributedString, reconcileAttributedString } from "@/plugins/render-utils";

// ─────────────────────────────────────────────────────────────────────────────
// Snapshot helpers
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Canonical description of one rendered inline node.
 * Deliberately ignores implementation details (data-attr-sig, node type Text vs span)
 * and captures only what the user would observe: text content + formatting.
 */
interface SnapNode {
  kind: "br" | "content";
  text?: string;
  bold?: true;
  italic?: true;
  underline?: true;
  strikethrough?: true;
  code?: true;
  /** Resolved href value as set on the <a> element */
  href?: string;
  color?: string;
  /** backgroundColor expressed as either a named-color class suffix or an inline style */
  backgroundColor?: string;
  blockRef?: string;
}

function snapNode(node: ChildNode): SnapNode {
  if (node instanceof HTMLBRElement) return { kind: "br" };

  const text = node.textContent ?? "";

  if (node instanceof Text) return { kind: "content", text };

  if (!(node instanceof HTMLElement)) return { kind: "content", text };

  const s: SnapNode = { kind: "content", text };

  if ((node as HTMLElement).style.fontWeight === "bold") s.bold = true;
  if ((node as HTMLElement).style.fontStyle === "italic") s.italic = true;

  const td = (node as HTMLElement).style.textDecoration;
  if (td?.includes("underline")) s.underline = true;
  if (td?.includes("line-through")) s.strikethrough = true;

  if ((node as HTMLElement).classList.contains("blx-inline-code")) s.code = true;

  if (node instanceof HTMLAnchorElement) {
    s.href = node.getAttribute("href") ?? undefined;
  }

  const color = (node as HTMLElement).style.color;
  if (color) s.color = color;

  // Named highlight colors are stored as blx-highlight-{name} class;
  // arbitrary colors are stored as backgroundColor inline style.
  const namedColors = ["yellow", "green", "blue", "pink", "orange", "purple"];
  let bgColor: string | undefined;
  for (const c of namedColors) {
    if ((node as HTMLElement).classList.contains(`blx-highlight-${c}`)) {
      bgColor = c;
      break;
    }
  }
  if (!bgColor) {
    const inlineBg = (node as HTMLElement).style.backgroundColor;
    if (inlineBg) bgColor = inlineBg;
  }
  if (bgColor) s.backgroundColor = bgColor;

  const blockRef = (node as HTMLElement).dataset?.blockRef;
  if (blockRef) s.blockRef = blockRef;

  return s;
}

/** Snapshot the full rendered structure of a content element. */
function snap(el: HTMLElement): SnapNode[] {
  return Array.from(el.childNodes).map(snapNode);
}

/** Assert reconcile produces the same observable output as render. */
function assertEquivalent(refEl: HTMLElement, testEl: HTMLElement): void {
  expect(snap(testEl)).toStrictEqual(snap(refEl));
}

// ─────────────────────────────────────────────────────────────────────────────
// DOM element factory helpers for tests
// ─────────────────────────────────────────────────────────────────────────────

function makeTarget(): HTMLElement {
  const el = document.createElement("p");
  document.body.appendChild(el);
  return el;
}

function str(text: string, attrs: Attributes = {}): AttributedString {
  return AttributedString.fromPlain(text, attrs);
}

function spans(...pairs: Array<[string, Attributes]>): AttributedString {
  return AttributedString.fromSpans(pairs.map(([text, attributes]) => ({ text, attributes })));
}

const EMPTY = AttributedString.empty();

// ─────────────────────────────────────────────────────────────────────────────
// Test suite
// ─────────────────────────────────────────────────────────────────────────────

describe("reconcileAttributedString", () => {
  let refEl: HTMLElement;
  let testEl: HTMLElement;

  beforeEach(() => {
    refEl = makeTarget();
    testEl = makeTarget();
  });

  // ── 1. Empty-state transitions ──────────────────────────────────────────────

  describe("empty-state transitions", () => {
    it("renders empty content with a <br>", () => {
      renderAttributedString(refEl, EMPTY);
      reconcileAttributedString(testEl, EMPTY);
      assertEquivalent(refEl, testEl);
    });

    it("is idempotent on empty → empty", () => {
      renderAttributedString(testEl, EMPTY);
      reconcileAttributedString(testEl, EMPTY); // second call
      reconcileAttributedString(testEl, EMPTY); // third call
      renderAttributedString(refEl, EMPTY);
      assertEquivalent(refEl, testEl);
    });

    it("transitions empty → single plain char", () => {
      renderAttributedString(testEl, EMPTY);
      const content = str("a");
      renderAttributedString(refEl, content);
      reconcileAttributedString(testEl, content);
      assertEquivalent(refEl, testEl);
    });

    it("transitions empty → longer plain text", () => {
      renderAttributedString(testEl, EMPTY);
      const content = str("hello world");
      renderAttributedString(refEl, content);
      reconcileAttributedString(testEl, content);
      assertEquivalent(refEl, testEl);
    });

    it("transitions empty → bold text", () => {
      renderAttributedString(testEl, EMPTY);
      const content = str("Hello", { bold: true });
      renderAttributedString(refEl, content);
      reconcileAttributedString(testEl, content);
      assertEquivalent(refEl, testEl);
    });

    it("transitions empty → inline code", () => {
      renderAttributedString(testEl, EMPTY);
      const content = str("fn()", { code: true });
      renderAttributedString(refEl, content);
      reconcileAttributedString(testEl, content);
      assertEquivalent(refEl, testEl);
    });

    it("transitions single char → empty (last char deleted)", () => {
      renderAttributedString(testEl, str("a"));
      renderAttributedString(refEl, EMPTY);
      reconcileAttributedString(testEl, EMPTY);
      assertEquivalent(refEl, testEl);
    });

    it("transitions multi-char → empty (block cleared)", () => {
      renderAttributedString(testEl, str("hello world"));
      renderAttributedString(refEl, EMPTY);
      reconcileAttributedString(testEl, EMPTY);
      assertEquivalent(refEl, testEl);
    });

    it("transitions formatted content → empty", () => {
      renderAttributedString(testEl, spans(["Hello", { bold: true }], [" world", {}]));
      renderAttributedString(refEl, EMPTY);
      reconcileAttributedString(testEl, EMPTY);
      assertEquivalent(refEl, testEl);
    });
  });

  // ── 2. Single-span mutations ────────────────────────────────────────────────

  describe("single plain-text span", () => {
    it("appends a character at the end", () => {
      const before = str("hello");
      const after = str("helloo");
      renderAttributedString(testEl, before);
      renderAttributedString(refEl, after);
      reconcileAttributedString(testEl, after);
      assertEquivalent(refEl, testEl);
    });

    it("inserts a character at the beginning", () => {
      const before = str("ello");
      const after = str("hello");
      renderAttributedString(testEl, before);
      renderAttributedString(refEl, after);
      reconcileAttributedString(testEl, after);
      assertEquivalent(refEl, testEl);
    });

    it("inserts a character in the middle", () => {
      const before = str("helo");
      const after = str("hello");
      renderAttributedString(testEl, before);
      renderAttributedString(refEl, after);
      reconcileAttributedString(testEl, after);
      assertEquivalent(refEl, testEl);
    });

    it("deletes a character from the end", () => {
      const before = str("helloo");
      const after = str("hello");
      renderAttributedString(testEl, before);
      renderAttributedString(refEl, after);
      reconcileAttributedString(testEl, after);
      assertEquivalent(refEl, testEl);
    });

    it("deletes a character from the beginning", () => {
      const before = str("xhello");
      const after = str("hello");
      renderAttributedString(testEl, before);
      renderAttributedString(refEl, after);
      reconcileAttributedString(testEl, after);
      assertEquivalent(refEl, testEl);
    });

    it("replaces the entire text", () => {
      const before = str("foo");
      const after = str("bar baz");
      renderAttributedString(testEl, before);
      renderAttributedString(refEl, after);
      reconcileAttributedString(testEl, after);
      assertEquivalent(refEl, testEl);
    });

    it("is idempotent: same content applied twice", () => {
      const content = str("hello");
      renderAttributedString(testEl, content);
      reconcileAttributedString(testEl, content); // no-op pass
      renderAttributedString(refEl, content);
      assertEquivalent(refEl, testEl);
    });
  });

  describe("single bold span", () => {
    it("appends a character", () => {
      const before = str("hel", { bold: true });
      const after = str("hell", { bold: true });
      renderAttributedString(testEl, before);
      renderAttributedString(refEl, after);
      reconcileAttributedString(testEl, after);
      assertEquivalent(refEl, testEl);
    });

    it("deletes a character from the end", () => {
      const before = str("hello", { bold: true });
      const after = str("hell", { bold: true });
      renderAttributedString(testEl, before);
      renderAttributedString(refEl, after);
      reconcileAttributedString(testEl, after);
      assertEquivalent(refEl, testEl);
    });
  });

  describe("single italic span", () => {
    it("appends a character to italic text", () => {
      const before = str("em", { italic: true });
      const after = str("emp", { italic: true });
      renderAttributedString(testEl, before);
      renderAttributedString(refEl, after);
      reconcileAttributedString(testEl, after);
      assertEquivalent(refEl, testEl);
    });
  });

  describe("single inline-code span", () => {
    it("appends a character inside code span", () => {
      const before = str("fn(", { code: true });
      const after = str("fn()", { code: true });
      renderAttributedString(testEl, before);
      renderAttributedString(refEl, after);
      reconcileAttributedString(testEl, after);
      assertEquivalent(refEl, testEl);
    });

    it("inserts inside code span", () => {
      const before = str("fn(arg", { code: true });
      const after = str("fn(arg1", { code: true });
      renderAttributedString(testEl, before);
      renderAttributedString(refEl, after);
      reconcileAttributedString(testEl, after);
      assertEquivalent(refEl, testEl);
    });
  });

  describe("single underline span", () => {
    it("updates underline span text", () => {
      const before = str("under", { underline: true });
      const after = str("underline", { underline: true });
      renderAttributedString(testEl, before);
      renderAttributedString(refEl, after);
      reconcileAttributedString(testEl, after);
      assertEquivalent(refEl, testEl);
    });
  });

  describe("single strikethrough span", () => {
    it("updates strikethrough span text", () => {
      const before = str("strik", { strikethrough: true });
      const after = str("strike", { strikethrough: true });
      renderAttributedString(testEl, before);
      renderAttributedString(refEl, after);
      reconcileAttributedString(testEl, after);
      assertEquivalent(refEl, testEl);
    });
  });

  describe("combined bold+italic span", () => {
    it("updates combined-format span text", () => {
      const before = str("bi", { bold: true, italic: true });
      const after = str("bie", { bold: true, italic: true });
      renderAttributedString(testEl, before);
      renderAttributedString(refEl, after);
      reconcileAttributedString(testEl, after);
      assertEquivalent(refEl, testEl);
    });
  });

  describe("color span", () => {
    it("updates colored span text", () => {
      const before = str("red", { color: "red" });
      const after = str("redo", { color: "red" });
      renderAttributedString(testEl, before);
      renderAttributedString(refEl, after);
      reconcileAttributedString(testEl, after);
      assertEquivalent(refEl, testEl);
    });
  });

  describe("named highlight span", () => {
    for (const color of ["yellow", "green", "blue", "pink", "orange", "purple"]) {
      it(`updates ${color} highlight span text`, () => {
        const before = str("hi", { backgroundColor: color });
        const after = str("hig", { backgroundColor: color });
        renderAttributedString(testEl, before);
        renderAttributedString(refEl, after);
        reconcileAttributedString(testEl, after);
        assertEquivalent(refEl, testEl);
      });
    }
  });

  describe("arbitrary-color highlight span", () => {
    it("updates hex-color highlight span text", () => {
      const before = str("hi", { backgroundColor: "#ffff00" });
      const after = str("hig", { backgroundColor: "#ffff00" });
      renderAttributedString(testEl, before);
      renderAttributedString(refEl, after);
      reconcileAttributedString(testEl, after);
      assertEquivalent(refEl, testEl);
    });
  });

  describe("link span", () => {
    it("updates link text without changing href", () => {
      const before = str("Click", { href: "https://example.com" });
      const after = str("Click here", { href: "https://example.com" });
      renderAttributedString(testEl, before);
      renderAttributedString(refEl, after);
      reconcileAttributedString(testEl, after);
      assertEquivalent(refEl, testEl);
    });

    it("changes href (different link)", () => {
      const before = str("Link", { href: "https://example.com" });
      const after = str("Link", { href: "https://other.example" });
      renderAttributedString(testEl, before);
      renderAttributedString(refEl, after);
      reconcileAttributedString(testEl, after);
      assertEquivalent(refEl, testEl);
    });

    it("handles bare href resolved via defaultResolveUrl", () => {
      // 'example.com' is resolved to 'https://example.com' by defaultResolveUrl
      const before = str("Click", { href: "example.com" });
      const after = str("Click here", { href: "example.com" });
      renderAttributedString(testEl, before);
      renderAttributedString(refEl, after);
      reconcileAttributedString(testEl, after);
      assertEquivalent(refEl, testEl);
    });
  });

  describe("blockRef span", () => {
    it("updates blockRef span text", () => {
      const before = str("Ref", { blockRef: "abc-123" });
      const after = str("Ref text", { blockRef: "abc-123" });
      renderAttributedString(testEl, before);
      renderAttributedString(refEl, after);
      reconcileAttributedString(testEl, after);
      assertEquivalent(refEl, testEl);
    });
  });

  // ── 3. Multi-span transitions ───────────────────────────────────────────────

  describe("multi-span: only one span changes", () => {
    it("changes the first span, others unchanged", () => {
      const before = spans(["Hello", {}], [" world", {}]);
      // After normalization "Hello" + " world" merges since same attrs,
      // so use different attrs to keep separate spans:
      const c1 = spans(["Hello", { bold: true }], [" world", {}]);
      const c2 = spans(["Hello!", { bold: true }], [" world", {}]);
      renderAttributedString(testEl, c1);
      renderAttributedString(refEl, c2);
      reconcileAttributedString(testEl, c2);
      assertEquivalent(refEl, testEl);
    });

    it("changes the last span, others unchanged", () => {
      const c1 = spans(["Hello ", {}], ["world", { italic: true }]);
      const c2 = spans(["Hello ", {}], ["worlds", { italic: true }]);
      renderAttributedString(testEl, c1);
      renderAttributedString(refEl, c2);
      reconcileAttributedString(testEl, c2);
      assertEquivalent(refEl, testEl);
    });

    it("changes the middle span in a three-span string", () => {
      const c1 = spans(["a", {}], ["b", { bold: true }], ["c", { italic: true }]);
      const c2 = spans(["a", {}], ["bb", { bold: true }], ["c", { italic: true }]);
      renderAttributedString(testEl, c1);
      renderAttributedString(refEl, c2);
      reconcileAttributedString(testEl, c2);
      assertEquivalent(refEl, testEl);
    });

    it("no changes at all — complete no-op", () => {
      const content = spans(["Hello", { bold: true }], [" world", {}]);
      renderAttributedString(testEl, content);
      renderAttributedString(refEl, content);
      reconcileAttributedString(testEl, content);
      assertEquivalent(refEl, testEl);
    });
  });

  describe("multi-span: span count changes (format applied/removed)", () => {
    it("applies bold to part of a plain span (split: 1 → 2 spans)", () => {
      const before = str("Hello world");
      // Applying bold to "world": [plain:"Hello ", bold:"world"]
      const after = spans(["Hello ", {}], ["world", { bold: true }]);
      renderAttributedString(testEl, before);
      renderAttributedString(refEl, after);
      reconcileAttributedString(testEl, after);
      assertEquivalent(refEl, testEl);
    });

    it("applies bold to middle of plain span (split: 1 → 3 spans)", () => {
      const before = str("aXc");
      const after = spans(["a", {}], ["X", { bold: true }], ["c", {}]);
      renderAttributedString(testEl, before);
      renderAttributedString(refEl, after);
      reconcileAttributedString(testEl, after);
      assertEquivalent(refEl, testEl);
    });

    it("removes bold from bold span (merge: 2 → 1 span)", () => {
      const before = spans(["Hello ", {}], ["world", { bold: true }]);
      const after = str("Hello world");
      renderAttributedString(testEl, before);
      renderAttributedString(refEl, after);
      reconcileAttributedString(testEl, after);
      assertEquivalent(refEl, testEl);
    });

    it("removes bold from middle of three spans (merge: 3 → 1 span)", () => {
      const before = spans(["a", {}], ["X", { bold: true }], ["c", {}]);
      const after = str("aXc");
      renderAttributedString(testEl, before);
      renderAttributedString(refEl, after);
      reconcileAttributedString(testEl, after);
      assertEquivalent(refEl, testEl);
    });

    it("changes format type: bold → italic for middle span", () => {
      const before = spans(["a", {}], ["X", { bold: true }], ["c", {}]);
      const after = spans(["a", {}], ["X", { italic: true }], ["c", {}]);
      renderAttributedString(testEl, before);
      renderAttributedString(refEl, after);
      reconcileAttributedString(testEl, after);
      assertEquivalent(refEl, testEl);
    });

    it("changes format type and text simultaneously for middle span", () => {
      const before = spans(["a", {}], ["b", { bold: true }], ["c", { italic: true }]);
      const after = spans(["a", {}], ["bb", { italic: true }], ["c", { italic: true }]);
      // Note: after normalize, last two italic spans merge if text is adjacent
      renderAttributedString(testEl, before);
      renderAttributedString(refEl, after);
      reconcileAttributedString(testEl, after);
      assertEquivalent(refEl, testEl);
    });

    it("goes from 3 spans to 2 spans (first two merge after format removal)", () => {
      const before = spans(["a", { bold: true }], ["b", {}], ["c", { italic: true }]);
      const after = spans(["ab", { bold: true }], ["c", { italic: true }]);
      renderAttributedString(testEl, before);
      renderAttributedString(refEl, after);
      reconcileAttributedString(testEl, after);
      assertEquivalent(refEl, testEl);
    });

    it("goes from 1 span to 3 spans (format applied at start, middle, end)", () => {
      const before = str("abc");
      const after = spans(["a", { bold: true }], ["b", {}], ["c", { italic: true }]);
      renderAttributedString(testEl, before);
      renderAttributedString(refEl, after);
      reconcileAttributedString(testEl, after);
      assertEquivalent(refEl, testEl);
    });

    it("completely replaces spans with different structure", () => {
      const before = spans(["foo", { bold: true }], [" bar", {}], ["baz", { code: true }]);
      const after = spans(["xyz", { italic: true }], ["abc", {}]);
      renderAttributedString(testEl, before);
      renderAttributedString(refEl, after);
      reconcileAttributedString(testEl, after);
      assertEquivalent(refEl, testEl);
    });
  });

  describe("multi-span: text inserted at span boundary", () => {
    it("inserts text before the first formatted span (at offset 0)", () => {
      const before = spans(["Bold", { bold: true }], [" suffix", {}]);
      const after = spans(["prefix ", {}], ["Bold", { bold: true }], [" suffix", {}]);
      renderAttributedString(testEl, before);
      renderAttributedString(refEl, after);
      reconcileAttributedString(testEl, after);
      assertEquivalent(refEl, testEl);
    });

    it("inserts text between two formatted spans", () => {
      const before = spans(["A", { bold: true }], ["B", { italic: true }]);
      const after = spans(["A", { bold: true }], [" mid ", {}], ["B", { italic: true }]);
      renderAttributedString(testEl, before);
      renderAttributedString(refEl, after);
      reconcileAttributedString(testEl, after);
      assertEquivalent(refEl, testEl);
    });

    it("inserts text after the last span (at end)", () => {
      const before = spans(["Hello", { bold: true }]);
      const after = spans(["Hello", { bold: true }], [" world", {}]);
      renderAttributedString(testEl, before);
      renderAttributedString(refEl, after);
      reconcileAttributedString(testEl, after);
      assertEquivalent(refEl, testEl);
    });
  });

  describe("multi-span: text deleted across span boundary", () => {
    it("deletes text that spans the boundary between two formatted runs", () => {
      // Before: "Hel|lo Bo|ld" where | marks the span boundary
      const before = spans(["Hello ", {}], ["Bold", { bold: true }]);
      // After deleting " Bo": "Hello ld" → but "ld" inherits plain attrs
      // Actually the result depends on AttributedString semantics, let's
      // test a concrete case: [plain:"abc", bold:"def"] → delete "c" + "d" → [plain:"ab", bold:"ef"]
      const c1 = spans(["abc", {}], ["def", { bold: true }]);
      const c2 = spans(["ab", {}], ["ef", { bold: true }]);
      renderAttributedString(testEl, c1);
      renderAttributedString(refEl, c2);
      reconcileAttributedString(testEl, c2);
      assertEquivalent(refEl, testEl);
    });

    it("deletes entire first span, second span remains", () => {
      const before = spans(["gone", {}], ["kept", { bold: true }]);
      const after = str("kept", { bold: true });
      renderAttributedString(testEl, before);
      renderAttributedString(refEl, after);
      reconcileAttributedString(testEl, after);
      assertEquivalent(refEl, testEl);
    });

    it("deletes entire last span, first span remains", () => {
      const before = spans(["kept", { italic: true }], ["gone", {}]);
      const after = str("kept", { italic: true });
      renderAttributedString(testEl, before);
      renderAttributedString(refEl, after);
      reconcileAttributedString(testEl, after);
      assertEquivalent(refEl, testEl);
    });
  });

  describe("mixed: link + plain + formatted combination", () => {
    it("updates text adjacent to a link", () => {
      const c1 = spans(["See ", {}], ["docs", { href: "https://example.com" }], [" here", {}]);
      const c2 = spans(["See the ", {}], ["docs", { href: "https://example.com" }], [" here", {}]);
      renderAttributedString(testEl, c1);
      renderAttributedString(refEl, c2);
      reconcileAttributedString(testEl, c2);
      assertEquivalent(refEl, testEl);
    });

    it("updates link text, surrounding spans unchanged", () => {
      const c1 = spans(["See ", {}], ["doc", { href: "https://example.com" }], [" for more", {}]);
      const c2 = spans(["See ", {}], ["docs", { href: "https://example.com" }], [" for more", {}]);
      renderAttributedString(testEl, c1);
      renderAttributedString(refEl, c2);
      reconcileAttributedString(testEl, c2);
      assertEquivalent(refEl, testEl);
    });
  });

  // ── 4. Node identity / reuse ────────────────────────────────────────────────

  describe("DOM node reuse (unchanged spans keep identity)", () => {
    it("preserves first node when only second span changes", () => {
      const c1 = spans(["keep", { bold: true }], ["change", { italic: true }]);
      const c2 = spans(["keep", { bold: true }], ["changed!", { italic: true }]);

      // Warm up with reconcile so nodes carry data-attr-sig
      reconcileAttributedString(testEl, c1);
      const firstNode = testEl.childNodes[0];

      reconcileAttributedString(testEl, c2);

      expect(testEl.childNodes[0]).toBe(firstNode);
    });

    it("preserves last node when only first span changes", () => {
      const c1 = spans(["change", {}], ["keep", { bold: true }]);
      const c2 = spans(["changed", {}], ["keep", { bold: true }]);

      reconcileAttributedString(testEl, c1);
      const lastNode = testEl.childNodes[1];

      reconcileAttributedString(testEl, c2);

      expect(testEl.childNodes[1]).toBe(lastNode);
    });

    it("preserves middle nodes when only the ends change", () => {
      const c1 = spans(["a", {}], ["MIDDLE", { bold: true }], ["c", { italic: true }]);
      const c2 = spans(["aa", {}], ["MIDDLE", { bold: true }], ["cc", { italic: true }]);

      reconcileAttributedString(testEl, c1);
      const middleNode = testEl.childNodes[1];

      reconcileAttributedString(testEl, c2);

      expect(testEl.childNodes[1]).toBe(middleNode);
    });

    it("preserves ALL nodes when content is identical (pure no-op)", () => {
      const content = spans(["a", {}], ["b", { bold: true }], ["c", { italic: true }]);
      reconcileAttributedString(testEl, content);

      const nodes = Array.from(testEl.childNodes);

      reconcileAttributedString(testEl, content);

      expect(Array.from(testEl.childNodes)).toStrictEqual(nodes);
    });

    it("does not preserve a node when its attributes change", () => {
      const c1 = spans(["text", { bold: true }]);
      const c2 = spans(["text", { italic: true }]);

      reconcileAttributedString(testEl, c1);
      const original = testEl.childNodes[0];

      reconcileAttributedString(testEl, c2);

      // Attribute change means the node CANNOT be reused
      expect(testEl.childNodes[0]).not.toBe(original);
    });
  });

  // ── 5. Special content ──────────────────────────────────────────────────────

  describe("special content", () => {
    it("handles emoji correctly", () => {
      const before = str("Hello 👋");
      const after = str("Hello 👋🌍");
      renderAttributedString(testEl, before);
      renderAttributedString(refEl, after);
      reconcileAttributedString(testEl, after);
      assertEquivalent(refEl, testEl);
    });

    it("handles multi-codepoint emoji sequences", () => {
      const content = str("👨‍👩‍👧‍👦 family");
      renderAttributedString(refEl, content);
      reconcileAttributedString(testEl, content);
      assertEquivalent(refEl, testEl);
    });

    it("handles HTML special characters safely (<, >, &, \")", () => {
      // These must go through textContent, NOT innerHTML
      const content = str('<script>alert("xss")</script> & <b>not bold</b>');
      renderAttributedString(refEl, content);
      reconcileAttributedString(testEl, content);
      assertEquivalent(refEl, testEl);
      // Extra safety: verify the literal text is present, not parsed as HTML
      expect(testEl.textContent).toContain("<script>");
      expect(testEl.querySelector("script")).toBeNull();
    });

    it("handles newlines in text content", () => {
      const content = str("line1\nline2\nline3");
      renderAttributedString(refEl, content);
      reconcileAttributedString(testEl, content);
      assertEquivalent(refEl, testEl);
    });

    it("handles trailing newline (code block pattern)", () => {
      const content = str("function foo() {\n  return 1;\n}\n", { code: true });
      renderAttributedString(refEl, content);
      reconcileAttributedString(testEl, content);
      assertEquivalent(refEl, testEl);
    });

    it("handles very long text (10,000 characters)", () => {
      const longText = "a".repeat(10_000);
      const before = str(longText);
      const after = str(longText + "b");
      renderAttributedString(testEl, before);
      renderAttributedString(refEl, after);
      reconcileAttributedString(testEl, after);
      assertEquivalent(refEl, testEl);
    });

    it("handles zero-width space characters", () => {
      const content = str("hello\u200bworld"); // zero-width space
      renderAttributedString(refEl, content);
      reconcileAttributedString(testEl, content);
      assertEquivalent(refEl, testEl);
    });

    it("handles RTL text (Arabic)", () => {
      const content = str("مرحبا بالعالم");
      renderAttributedString(refEl, content);
      reconcileAttributedString(testEl, content);
      assertEquivalent(refEl, testEl);
    });

    it("handles mixed LTR and RTL text", () => {
      const content = spans(["Hello ", {}], ["مرحبا", {}], [" World", {}]);
      renderAttributedString(refEl, content);
      reconcileAttributedString(testEl, content);
      assertEquivalent(refEl, testEl);
    });

    it("handles tab characters", () => {
      const content = str("col1\tcol2\tcol3");
      renderAttributedString(refEl, content);
      reconcileAttributedString(testEl, content);
      assertEquivalent(refEl, testEl);
    });

    it("handles only whitespace", () => {
      const content = str("   ");
      renderAttributedString(refEl, content);
      reconcileAttributedString(testEl, content);
      assertEquivalent(refEl, testEl);
    });

    it("handles content that was previously empty (warm start after br)", () => {
      // First reconcile: empty → should produce <br>
      reconcileAttributedString(testEl, EMPTY);
      expect(testEl.querySelector("br")).not.toBeNull();

      // Second reconcile: empty → content → should remove <br> and add text
      const content = str("hello");
      renderAttributedString(refEl, content);
      reconcileAttributedString(testEl, content);
      assertEquivalent(refEl, testEl);
      expect(testEl.querySelector("br")).toBeNull();
    });
  });

  // ── 6. Sequential multi-step sequences (stateful reconciler) ────────────────

  describe("sequential multi-step sequences", () => {
    /**
     * Applies a sequence of AttributedString states via both render (ref)
     * and reconcile (test), asserting equivalence at every step.
     */
    function runSequence(steps: AttributedString[]): void {
      for (const content of steps) {
        renderAttributedString(refEl, content);
        reconcileAttributedString(testEl, content);
        assertEquivalent(refEl, testEl);
      }
    }

    it("simulates typing 'hello' character by character", () => {
      runSequence([
        str("h"),
        str("he"),
        str("hel"),
        str("hell"),
        str("hello"),
      ]);
    });

    it("simulates typing then deleting (backspace loop)", () => {
      runSequence([
        str("h"),
        str("he"),
        str("hel"),
        str("he"),
        str("h"),
        EMPTY,
      ]);
    });

    it("simulates building formatted text step by step", () => {
      runSequence([
        EMPTY,
        str("H"),
        str("He"),
        str("Hel"),
        // Bold applied to "Hel"
        spans(["Hel", { bold: true }]),
        spans(["Hell", { bold: true }]),
        spans(["Hello", { bold: true }]),
        // Plain suffix added
        spans(["Hello", { bold: true }], [" ", {}]),
        spans(["Hello", { bold: true }], [" w", {}]),
        spans(["Hello", { bold: true }], [" wo", {}]),
        spans(["Hello", { bold: true }], [" wor", {}]),
        spans(["Hello", { bold: true }], [" worl", {}]),
        spans(["Hello", { bold: true }], [" world", {}]),
      ]);
    });

    it("simulates applying then removing bold", () => {
      runSequence([
        str("hello"),
        spans(["hello", { bold: true }]),
        str("hello"),
      ]);
    });

    it("simulates inline code being typed and completed", () => {
      runSequence([
        str("`"),
        str("`f"),
        str("`fn"),
        str("`fn`"),
        // After the closing backtick, markdown shortcut converts to code
        spans(["`fn`", {}]), // before shortcut fires (for test purposes: different span)
        spans(["fn", { code: true }]),
        // Continue typing after code span
        spans(["fn", { code: true }], [" more", {}]),
      ]);
    });

    it("simulates link being typed out and href changed", () => {
      runSequence([
        str("link"),
        spans(["link", { href: "https://a.example" }]),
        spans(["link text", { href: "https://a.example" }]),
        spans(["link text", { href: "https://b.example" }]),
        str("link text"),
      ]);
    });

    it("handles oscillating between 1, 2, and 3 spans", () => {
      runSequence([
        str("abc"),
        spans(["a", {}], ["bc", { bold: true }]),
        spans(["a", {}], ["b", { bold: true }], ["c", {}]),
        spans(["ab", {}], ["c", { bold: true }]),
        str("abc"),
        EMPTY,
        str("x"),
      ]);
    });

    it("handles complete content replacement at each step", () => {
      runSequence([
        str("alpha"),
        str("beta"),
        spans(["gamma", { bold: true }]),
        spans(["delta", { italic: true }], [" omega", {}]),
        EMPTY,
        str("final"),
      ]);
    });
  });

  // ── 7. Calling reconcile on a fresh element (never been renderAttributedString'd) ──

  describe("cold start (testEl never had renderAttributedString)", () => {
    it("cold reconcile produces same result as render on empty content", () => {
      // testEl has never been touched — reconcile should treat it as starting empty
      renderAttributedString(refEl, EMPTY);
      reconcileAttributedString(testEl, EMPTY);
      assertEquivalent(refEl, testEl);
    });

    it("cold reconcile produces same result as render on plain text", () => {
      const content = str("hello world");
      renderAttributedString(refEl, content);
      reconcileAttributedString(testEl, content);
      assertEquivalent(refEl, testEl);
    });

    it("cold reconcile produces same result as render on formatted content", () => {
      const content = spans(["Hello", { bold: true }], [" world", {}]);
      renderAttributedString(refEl, content);
      reconcileAttributedString(testEl, content);
      assertEquivalent(refEl, testEl);
    });
  });

  // ── 8. Fuzzy / property-based testing ──────────────────────────────────────

  describe("fuzzy: reconcile always matches render for random edit sequences", () => {
    /**
     * Minimal seeded LCG for reproducible pseudo-random sequences.
     * Using Numerical Recipes parameters (Knuth).
     */
    class Rng {
      private s: number;
      constructor(seed: number) { this.s = seed >>> 0; }
      /** Returns float in [0, 1) */
      next(): number {
        this.s = Math.imul(this.s, 1664525) + 1013904223 >>> 0;
        return this.s / 0x100000000;
      }
      int(max: number): number { return Math.floor(this.next() * max); }
      bool(p = 0.5): boolean { return this.next() < p; }
    }

    const PRINTABLE = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789 !?.,;:'-()";
    const ATTR_KEYS_BOOLEAN = ["bold", "italic", "underline", "strikethrough", "code"] as const;
    const NAMED_HIGHLIGHTS = ["yellow", "green", "blue", "pink", "orange", "purple"];
    const TEST_COLORS = ["red", "blue", "#ff0000", "rgb(0,128,0)"];
    const TEST_HREFS = ["https://a.example", "https://b.example", "https://c.example"];

    function randomText(rng: Rng, maxLen = 15): string {
      const len = 1 + rng.int(maxLen);
      return Array.from({ length: len }, () => PRINTABLE[rng.int(PRINTABLE.length)]).join("");
    }

    function randomAttrs(rng: Rng): Attributes {
      const attrs: Attributes = {};
      for (const key of ATTR_KEYS_BOOLEAN) {
        if (rng.bool(0.15)) attrs[key] = true;
      }
      if (rng.bool(0.08)) attrs.color = TEST_COLORS[rng.int(TEST_COLORS.length)];
      if (rng.bool(0.08)) attrs.backgroundColor = rng.bool() ? NAMED_HIGHLIGHTS[rng.int(NAMED_HIGHLIGHTS.length)] : "#abcdef";
      if (rng.bool(0.06)) attrs.href = TEST_HREFS[rng.int(TEST_HREFS.length)];
      if (rng.bool(0.04)) attrs.blockRef = `blk-${rng.int(100)}`;
      return attrs;
    }

    function randomAttributedString(rng: Rng, maxSpans = 4): AttributedString {
      const numSpans = rng.int(maxSpans + 1);
      if (numSpans === 0) return AttributedString.empty();
      const rawSpans = Array.from({ length: numSpans }, () => ({
        text: randomText(rng),
        attributes: randomAttrs(rng),
      }));
      return AttributedString.fromSpans(rawSpans);
    }

    function applyRandomEdit(rng: Rng, content: AttributedString): AttributedString {
      const len = content.length;
      const op = rng.next();

      // Always allow insert (even on empty content)
      if (len === 0 || op < 0.35) {
        const offset = rng.int(len + 1);
        const text = randomText(rng, 8);
        const attrs = randomAttrs(rng);
        return content.insertAt(offset, text, attrs);
      }

      if (op < 0.55 && len > 0) {
        // Delete a contiguous range
        const start = rng.int(len);
        const maxDel = Math.min(10, len - start);
        const end = start + 1 + rng.int(maxDel);
        return content.deleteRange(start, Math.min(end, len));
      }

      if (op < 0.72 && len > 0) {
        // Apply attributes to a range
        const start = rng.int(len);
        const maxRange = Math.min(8, len - start);
        const end = start + 1 + rng.int(maxRange);
        const attrs = randomAttrs(rng);
        if (Object.keys(attrs).length === 0) attrs.bold = true; // ensure non-empty
        return content.applyAttributes(start, Math.min(end, len), attrs);
      }

      if (op < 0.87 && len > 0) {
        // Remove attributes from a range
        const start = rng.int(len);
        const maxRange = Math.min(8, len - start);
        const end = start + 1 + rng.int(maxRange);
        const keys = ATTR_KEYS_BOOLEAN.filter(() => rng.bool(0.4));
        if (keys.length === 0) keys.push("bold");
        return content.removeAttributes(start, Math.min(end, len), [...keys]);
      }

      // Replace entire content with a fresh random string
      return randomAttributedString(rng, 3);
    }

    /**
     * Core fuzzy property: for any sequence of edits applied step by step,
     * reconcileAttributedString(testEl, newContent) must always produce the
     * same observable DOM as renderAttributedString(refEl, newContent).
     */
    function runFuzzySequence(seed: number, steps: number): void {
      const rng = new Rng(seed);
      let content = randomAttributedString(rng, 3);

      // Initialize both elements identically
      renderAttributedString(refEl, content);
      renderAttributedString(testEl, content);

      for (let i = 0; i < steps; i++) {
        content = applyRandomEdit(rng, content);
        renderAttributedString(refEl, content);
        reconcileAttributedString(testEl, content);

        const refSnap = snap(refEl);
        const testSnap = snap(testEl);

        if (JSON.stringify(refSnap) !== JSON.stringify(testSnap)) {
          // Detailed failure message for debugging
          throw new Error(
            `Fuzzy divergence at step ${i + 1} (seed=${seed}):\n` +
            `  content.text = ${JSON.stringify(content.text)}\n` +
            `  content.spans = ${JSON.stringify(content.spans)}\n` +
            `  ref  = ${JSON.stringify(refSnap, null, 2)}\n` +
            `  test = ${JSON.stringify(testSnap, null, 2)}`
          );
        }
      }
    }

    // Run 50 independent sequences of 30 steps each = 1,500 random operations.
    // Seeds are fixed so failures are reproducible.
    const SEEDS = Array.from({ length: 50 }, (_, i) => i * 997 + 1);

    for (const seed of SEEDS) {
      it(`seed=${seed}: 30-step random edit sequence matches render`, () => {
        runFuzzySequence(seed, 30);
      });
    }

    // A few deeper sequences (100 steps) with specific interesting seeds
    for (const seed of [42, 1337, 99999, 271828, 314159]) {
      it(`deep seed=${seed}: 100-step sequence matches render`, () => {
        runFuzzySequence(seed, 100);
      });
    }

    it("fuzzy: formatting-heavy sequences (30% attribute operations)", () => {
      const rng = new Rng(55555);
      let content = str("Hello world this is a test");

      renderAttributedString(refEl, content);
      renderAttributedString(testEl, content);

      for (let i = 0; i < 200; i++) {
        // Bias towards format operations
        const r = rng.next();
        if (r < 0.5 && content.length > 0) {
          const start = rng.int(content.length);
          const end = Math.min(start + 1 + rng.int(5), content.length);
          const attrs = randomAttrs(rng);
          if (Object.keys(attrs).length === 0) attrs.bold = true;
          content = content.applyAttributes(start, end, attrs);
        } else if (r < 0.7 && content.length > 0) {
          const start = rng.int(content.length);
          const end = Math.min(start + 1 + rng.int(5), content.length);
          content = content.removeAttributes(start, end, [...ATTR_KEYS_BOOLEAN]);
        } else {
          content = applyRandomEdit(rng, content);
        }

        renderAttributedString(refEl, content);
        reconcileAttributedString(testEl, content);
        expect(snap(testEl)).toStrictEqual(snap(refEl));
      }
    });

    it("fuzzy: empty-heavy sequences (frequently empties and restarts)", () => {
      const rng = new Rng(77777);
      let content = AttributedString.empty();

      renderAttributedString(refEl, content);
      renderAttributedString(testEl, content);

      for (let i = 0; i < 200; i++) {
        if (rng.bool(0.15)) {
          content = AttributedString.empty();
        } else {
          content = applyRandomEdit(rng, content);
        }

        renderAttributedString(refEl, content);
        reconcileAttributedString(testEl, content);
        expect(snap(testEl)).toStrictEqual(snap(refEl));
      }
    });

    it("fuzzy: link-heavy sequences", () => {
      const rng = new Rng(11111);
      let content = AttributedString.empty();

      renderAttributedString(refEl, content);
      renderAttributedString(testEl, content);

      for (let i = 0; i < 100; i++) {
        const r = rng.next();
        if (r < 0.4 || content.length === 0) {
          // Insert with link attr
          const offset = content.length > 0 ? rng.int(content.length + 1) : 0;
          const href = TEST_HREFS[rng.int(TEST_HREFS.length)];
          content = content.insertAt(offset, randomText(rng, 5), { href });
        } else if (r < 0.6) {
          // Insert plain text
          const offset = rng.int(content.length + 1);
          content = content.insertAt(offset, randomText(rng, 5), {});
        } else if (r < 0.8) {
          content = applyRandomEdit(rng, content);
        } else {
          content = AttributedString.empty();
        }

        renderAttributedString(refEl, content);
        reconcileAttributedString(testEl, content);
        expect(snap(testEl)).toStrictEqual(snap(refEl));
      }
    });
  });
});
