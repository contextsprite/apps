import { describe, it, expect } from "vitest";
import { prevGraphemeBoundary, nextGraphemeBoundary } from "@/grapheme";

describe("prevGraphemeBoundary", () => {
  it("returns 0 for offset 0", () => {
    expect(prevGraphemeBoundary("hello", 0)).toBe(0);
  });

  it("moves back 1 for plain ASCII", () => {
    expect(prevGraphemeBoundary("abc", 3)).toBe(2);
    expect(prevGraphemeBoundary("abc", 2)).toBe(1);
    expect(prevGraphemeBoundary("abc", 1)).toBe(0);
  });

  it("skips entire surrogate pair emoji", () => {
    // 😊 is U+1F60A, length 2 in UTF-16
    const text = "a😊b";
    // offsets: a=0, 😊=1-2, b=3
    expect(prevGraphemeBoundary(text, 3)).toBe(1);
    // from middle of emoji, still goes to start
    expect(prevGraphemeBoundary(text, 2)).toBe(1);
  });

  it("skips emoji with variation selector (❤️)", () => {
    // ❤️ is U+2764 + U+FE0F, length 2 in UTF-16
    const text = "a❤️b";
    // offsets: a=0, ❤=1, \uFE0F=2, b=3
    expect(prevGraphemeBoundary(text, 3)).toBe(1);
    // from middle of ❤️
    expect(prevGraphemeBoundary(text, 2)).toBe(1);
  });

  it("skips ZWJ sequence emoji (👨‍👩‍👧)", () => {
    // 👨‍👩‍👧 = U+1F468 U+200D U+1F469 U+200D U+1F467
    const emoji = "👨‍👩‍👧";
    const text = "a" + emoji + "b";
    const emojiEnd = 1 + emoji.length;
    expect(prevGraphemeBoundary(text, emojiEnd)).toBe(1);
  });

  it("skips flag emoji (🇺🇸)", () => {
    const emoji = "🇺🇸";
    const text = "a" + emoji + "b";
    const emojiEnd = 1 + emoji.length;
    expect(prevGraphemeBoundary(text, emojiEnd)).toBe(1);
  });

  it("handles text starting with emoji", () => {
    const text = "😊b";
    expect(prevGraphemeBoundary(text, 2)).toBe(0);
  });

  it("handles consecutive emoji", () => {
    // 😊😊 = 4 code units
    const text = "😊😊";
    expect(prevGraphemeBoundary(text, 4)).toBe(2);
    expect(prevGraphemeBoundary(text, 2)).toBe(0);
  });
});

describe("nextGraphemeBoundary", () => {
  it("returns text.length when at end", () => {
    expect(nextGraphemeBoundary("hello", 5)).toBe(5);
  });

  it("moves forward 1 for plain ASCII", () => {
    expect(nextGraphemeBoundary("abc", 0)).toBe(1);
    expect(nextGraphemeBoundary("abc", 1)).toBe(2);
    expect(nextGraphemeBoundary("abc", 2)).toBe(3);
  });

  it("skips entire surrogate pair emoji", () => {
    const text = "a😊b";
    expect(nextGraphemeBoundary(text, 1)).toBe(3);
  });

  it("skips emoji with variation selector (❤️)", () => {
    const text = "a❤️b";
    expect(nextGraphemeBoundary(text, 1)).toBe(3);
  });

  it("skips ZWJ sequence emoji (👨‍👩‍👧)", () => {
    const emoji = "👨‍👩‍👧";
    const text = "a" + emoji + "b";
    expect(nextGraphemeBoundary(text, 1)).toBe(1 + emoji.length);
  });

  it("skips flag emoji (🇺🇸)", () => {
    const emoji = "🇺🇸";
    const text = "a" + emoji + "b";
    expect(nextGraphemeBoundary(text, 1)).toBe(1 + emoji.length);
  });

  it("handles emoji at start of text", () => {
    const text = "😊b";
    expect(nextGraphemeBoundary(text, 0)).toBe(2);
  });

  it("handles consecutive emoji", () => {
    const text = "😊😊";
    expect(nextGraphemeBoundary(text, 0)).toBe(2);
    expect(nextGraphemeBoundary(text, 2)).toBe(4);
  });
});

describe("non-Latin grapheme clusters", () => {
  // ── Devanagari ──────────────────────────────────────────────────

  describe("Devanagari — ka + halant + sha conjunct (क्ष)", () => {
    // U+0915 U+094D U+0937 — 3 code units, 1 grapheme cluster
    const text = "a\u0915\u094D\u0937b";
    // offsets: a=0, क=1, ्=2, ष=3, b=4

    it("nextGraphemeBoundary skips entire conjunct", () => {
      expect(nextGraphemeBoundary(text, 1)).toBe(4);
    });

    it("prevGraphemeBoundary skips entire conjunct", () => {
      expect(prevGraphemeBoundary(text, 4)).toBe(1);
    });
  });

  describe("Devanagari — ka + i-matra (कि)", () => {
    // U+0915 U+093F — 2 code units, 1 grapheme cluster
    const text = "a\u0915\u093Fb";
    // offsets: a=0, क=1, ि=2, b=3

    it("nextGraphemeBoundary skips ka + i-matra", () => {
      expect(nextGraphemeBoundary(text, 1)).toBe(3);
    });

    it("prevGraphemeBoundary skips ka + i-matra", () => {
      expect(prevGraphemeBoundary(text, 3)).toBe(1);
    });
  });

  // ── Thai ────────────────────────────────────────────────────────

  describe("Thai — ko kai + sara am (กำ)", () => {
    // U+0E01 U+0E33 — 2 code units, 1 grapheme cluster
    const text = "a\u0E01\u0E33b";
    // offsets: a=0, ก=1, ำ=2, b=3

    it("nextGraphemeBoundary skips ko kai + sara am", () => {
      expect(nextGraphemeBoundary(text, 1)).toBe(3);
    });

    it("prevGraphemeBoundary skips ko kai + sara am", () => {
      expect(prevGraphemeBoundary(text, 3)).toBe(1);
    });
  });

  describe("Thai — ko kai + mai tai khu (ก็)", () => {
    // U+0E01 U+0E47 — 2 code units, 1 grapheme cluster
    const text = "a\u0E01\u0E47b";
    // offsets: a=0, ก=1, ็=2, b=3

    it("nextGraphemeBoundary skips ko kai + mai tai khu", () => {
      expect(nextGraphemeBoundary(text, 1)).toBe(3);
    });

    it("prevGraphemeBoundary skips ko kai + mai tai khu", () => {
      expect(prevGraphemeBoundary(text, 3)).toBe(1);
    });
  });

  // ── Korean ──────────────────────────────────────────────────────

  describe("Korean — pre-composed syllable ga (가)", () => {
    // U+AC00 — 1 code unit, 1 grapheme cluster
    const text = "a\uAC00b";
    // offsets: a=0, 가=1, b=2

    it("nextGraphemeBoundary moves forward 1 for pre-composed syllable", () => {
      expect(nextGraphemeBoundary(text, 1)).toBe(2);
    });

    it("prevGraphemeBoundary moves back 1 for pre-composed syllable", () => {
      expect(prevGraphemeBoundary(text, 2)).toBe(1);
    });
  });

  describe("Korean — decomposed jamo G + A (ㄱ + ㅏ)", () => {
    // U+1100 U+1161 — 2 code units, 1 grapheme cluster (Intl.Segmenter on Node 18+)
    const text = "a\u1100\u1161b";
    // offsets: a=0, ㄱ=1, ㅏ=2, b=3

    it("nextGraphemeBoundary treats decomposed jamo pair as 1 grapheme", () => {
      expect(nextGraphemeBoundary(text, 1)).toBe(3);
    });

    it("prevGraphemeBoundary treats decomposed jamo pair as 1 grapheme", () => {
      expect(prevGraphemeBoundary(text, 3)).toBe(1);
    });
  });

  // ── Arabic ──────────────────────────────────────────────────────

  describe("Arabic — lam + alef (لا) — TWO graphemes, not one", () => {
    // U+0644 U+0627 — lam+alef is a font LIGATURE, NOT a Unicode grapheme cluster.
    // Unicode grapheme cluster rules treat each letter independently.
    const text = "\u0644\u0627";
    // offsets: ل=0, ا=1

    it("nextGraphemeBoundary treats lam as 1 grapheme (moves to offset 1)", () => {
      expect(nextGraphemeBoundary(text, 0)).toBe(1);
    });

    it("nextGraphemeBoundary treats alef as 1 grapheme (moves to offset 2)", () => {
      expect(nextGraphemeBoundary(text, 1)).toBe(2);
    });

    it("prevGraphemeBoundary from end treats alef as 1 grapheme (moves to offset 1)", () => {
      expect(prevGraphemeBoundary(text, 2)).toBe(1);
    });

    it("prevGraphemeBoundary from offset 1 treats lam as 1 grapheme (moves to offset 0)", () => {
      expect(prevGraphemeBoundary(text, 1)).toBe(0);
    });
  });

  // ── Extended Emoji ───────────────────────────────────────────────

  describe("Extended Emoji — skin-tone modifier sequence (👍🏽)", () => {
    // U+1F44D U+1F3FD — surrogate pairs: \uD83D\uDC4D \uD83C\uDFFD
    // 4 code units total, 1 grapheme cluster
    const text = "a\uD83D\uDC4D\uD83C\uDFFDb";
    // offsets: a=0, 👍=1-2, 🏽=3-4, b=5

    it("nextGraphemeBoundary skips entire skin-tone emoji sequence", () => {
      expect(nextGraphemeBoundary(text, 1)).toBe(5);
    });

    it("prevGraphemeBoundary skips entire skin-tone emoji sequence", () => {
      expect(prevGraphemeBoundary(text, 5)).toBe(1);
    });
  });

  describe("Extended Emoji — keycap sequence (1️⃣)", () => {
    // U+0031 U+FE0F U+20E3 — digit one + variation selector + combining enclosing keycap
    // 3 code units, 1 grapheme cluster
    const text = "a\u0031\uFE0F\u20E3b";
    // offsets: a=0, 1=1, VS=2, ⃣=3, b=4

    it("nextGraphemeBoundary skips entire keycap sequence", () => {
      expect(nextGraphemeBoundary(text, 1)).toBe(4);
    });

    it("prevGraphemeBoundary skips entire keycap sequence", () => {
      expect(prevGraphemeBoundary(text, 4)).toBe(1);
    });
  });

  describe("Extended Emoji — country flag (🇯🇵)", () => {
    // U+1F1EF U+1F1F5 — regional indicator J + regional indicator P
    // 4 code units (2 surrogate pairs), 1 grapheme cluster
    const emoji = "\uD83C\uDDEF\uD83C\uDDF5"; // 🇯🇵
    const text = "a" + emoji + "b";
    // offsets: a=0, 🇯=1-2, 🇵=3-4, b=5

    it("nextGraphemeBoundary skips entire flag sequence", () => {
      expect(nextGraphemeBoundary(text, 1)).toBe(5);
    });

    it("prevGraphemeBoundary skips entire flag sequence", () => {
      expect(prevGraphemeBoundary(text, 5)).toBe(1);
    });
  });

  // ── Mixed script edge cases ───────────────────────────────────────

  describe("Mixed script: ASCII + Devanagari conjunct + emoji", () => {
    // "hi" + क्ष (3 code units) + 😊 (2 code units) + "!"
    // offsets: h=0, i=1, क=2, ्=3, ष=4, 😊=5-6, !=7
    const text = "hi\u0915\u094D\u0937\uD83D\uDE0A!";

    it("nextGraphemeBoundary at ASCII h moves to i", () => {
      expect(nextGraphemeBoundary(text, 0)).toBe(1);
    });

    it("nextGraphemeBoundary at i moves past ASCII i", () => {
      expect(nextGraphemeBoundary(text, 1)).toBe(2);
    });

    it("nextGraphemeBoundary at Devanagari conjunct start skips all 3 code units", () => {
      expect(nextGraphemeBoundary(text, 2)).toBe(5);
    });

    it("nextGraphemeBoundary at emoji start skips surrogate pair", () => {
      expect(nextGraphemeBoundary(text, 5)).toBe(7);
    });

    it("prevGraphemeBoundary from emoji end skips surrogate pair", () => {
      expect(prevGraphemeBoundary(text, 7)).toBe(5);
    });

    it("prevGraphemeBoundary from Devanagari conjunct end skips all 3 code units", () => {
      expect(prevGraphemeBoundary(text, 5)).toBe(2);
    });
  });

  describe("Consecutive non-Latin graphemes: two Devanagari clusters", () => {
    // क्ष (U+0915 U+094D U+0937, 3 code units) + कि (U+0915 U+093F, 2 code units)
    // Total: 5 code units, 2 grapheme clusters
    const text = "\u0915\u094D\u0937\u0915\u093F";
    // offsets: क=0, ्=1, ष=2, क=3, ि=4

    it("nextGraphemeBoundary from 0 skips first conjunct (3 code units)", () => {
      expect(nextGraphemeBoundary(text, 0)).toBe(3);
    });

    it("nextGraphemeBoundary from 3 skips second cluster (2 code units)", () => {
      expect(nextGraphemeBoundary(text, 3)).toBe(5);
    });

    it("prevGraphemeBoundary from end skips second cluster (2 code units)", () => {
      expect(prevGraphemeBoundary(text, 5)).toBe(3);
    });

    it("prevGraphemeBoundary from 3 skips first conjunct (3 code units)", () => {
      expect(prevGraphemeBoundary(text, 3)).toBe(0);
    });
  });
});
