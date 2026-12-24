import { describe, it, expect } from "vitest";
import { detectEmoticon, EMOTICON_MAP } from "@/markdown/emoticon-substitutions";

describe("detectEmoticon", () => {
  describe("basic emoticon detection", () => {
    it("detects :) at start of text", () => {
      const result = detectEmoticon(":", 1, ")");
      expect(result).not.toBeNull();
      expect(result!.emoji).toBe("😊");
      expect(result!.start).toBe(0);
      expect(result!.end).toBe(1);
    });

    it("detects :( at start of text", () => {
      const result = detectEmoticon(":", 1, "(");
      expect(result).not.toBeNull();
      expect(result!.emoji).toBe("😢");
      expect(result!.start).toBe(0);
      expect(result!.end).toBe(1);
    });

    it("detects :D at start of text", () => {
      const result = detectEmoticon(":", 1, "D");
      expect(result).not.toBeNull();
      expect(result!.emoji).toBe("😁");
      expect(result!.start).toBe(0);
      expect(result!.end).toBe(1);
    });

    it("detects :P at start of text", () => {
      const result = detectEmoticon(":", 1, "P");
      expect(result).not.toBeNull();
      expect(result!.emoji).toBe("😜");
      expect(result!.start).toBe(0);
      expect(result!.end).toBe(1);
    });

    it("detects :/ at start of text", () => {
      const result = detectEmoticon(":", 1, "/");
      expect(result).not.toBeNull();
      expect(result!.emoji).toBe("😕");
      expect(result!.start).toBe(0);
      expect(result!.end).toBe(1);
    });

    it("detects :O at start of text", () => {
      const result = detectEmoticon(":", 1, "O");
      expect(result).not.toBeNull();
      expect(result!.emoji).toBe("😮");
      expect(result!.start).toBe(0);
      expect(result!.end).toBe(1);
    });

    it("detects ;) at start of text", () => {
      const result = detectEmoticon(";", 1, ")");
      expect(result).not.toBeNull();
      expect(result!.emoji).toBe("😉");
      expect(result!.start).toBe(0);
      expect(result!.end).toBe(1);
    });

    it("detects <3 at start of text", () => {
      const result = detectEmoticon("<", 1, "3");
      expect(result).not.toBeNull();
      expect(result!.emoji).toBe("❤️");
      expect(result!.start).toBe(0);
      expect(result!.end).toBe(1);
    });

    it("detects XD at start of text", () => {
      const result = detectEmoticon("X", 1, "D");
      expect(result).not.toBeNull();
      expect(result!.emoji).toBe("🤣");
      expect(result!.start).toBe(0);
      expect(result!.end).toBe(1);
    });

    it("detects B) at start of text", () => {
      const result = detectEmoticon("B", 1, ")");
      expect(result).not.toBeNull();
      expect(result!.emoji).toBe("😎");
      expect(result!.start).toBe(0);
      expect(result!.end).toBe(1);
    });

    it("detects :* at start of text", () => {
      const result = detectEmoticon(":", 1, "*");
      expect(result).not.toBeNull();
      expect(result!.emoji).toBe("😘");
      expect(result!.start).toBe(0);
      expect(result!.end).toBe(1);
    });
  });

  describe("3-character emoticons", () => {
    it("detects :'( at start of text", () => {
      const result = detectEmoticon(":'", 2, "(");
      expect(result).not.toBeNull();
      expect(result!.emoji).toBe("😭");
      expect(result!.start).toBe(0);
      expect(result!.end).toBe(2);
    });

    it("detects >:( at start of text", () => {
      const result = detectEmoticon(">:", 2, "(");
      expect(result).not.toBeNull();
      expect(result!.emoji).toBe("😡");
      expect(result!.start).toBe(0);
      expect(result!.end).toBe(2);
    });

    it("detects :'( after a space", () => {
      const result = detectEmoticon("hello :'", 8, "(");
      expect(result).not.toBeNull();
      expect(result!.emoji).toBe("😭");
      expect(result!.start).toBe(6);
      expect(result!.end).toBe(8);
    });

    it("detects >:( after a space", () => {
      const result = detectEmoticon("hello >:", 8, "(");
      expect(result).not.toBeNull();
      expect(result!.emoji).toBe("😡");
      expect(result!.start).toBe(6);
      expect(result!.end).toBe(8);
    });
  });

  describe("after whitespace", () => {
    it("detects :) after a space", () => {
      const result = detectEmoticon("hello :", 7, ")");
      expect(result).not.toBeNull();
      expect(result!.emoji).toBe("😊");
      expect(result!.start).toBe(6);
      expect(result!.end).toBe(7);
    });

    it("detects :) after a newline", () => {
      const result = detectEmoticon("hello\n:", 7, ")");
      expect(result).not.toBeNull();
      expect(result!.emoji).toBe("😊");
      expect(result!.start).toBe(6);
      expect(result!.end).toBe(7);
    });

    it("detects <3 after a space", () => {
      const result = detectEmoticon("love <", 6, "3");
      expect(result).not.toBeNull();
      expect(result!.emoji).toBe("❤️");
      expect(result!.start).toBe(5);
      expect(result!.end).toBe(6);
    });
  });

  describe("no false positives", () => {
    it("does not detect :/ in http:/", () => {
      const result = detectEmoticon("http:", 5, "/");
      expect(result).toBeNull();
    });

    it("does not detect :) without preceding whitespace", () => {
      const result = detectEmoticon("word:", 5, ")");
      expect(result).toBeNull();
    });

    it("does not detect :( without preceding whitespace", () => {
      const result = detectEmoticon("sad:", 4, "(");
      expect(result).toBeNull();
    });

    it("does not detect ;) without preceding whitespace", () => {
      const result = detectEmoticon("wink;", 5, ")");
      expect(result).toBeNull();
    });

    it("does not detect <3 without preceding whitespace", () => {
      const result = detectEmoticon("x<", 2, "3");
      expect(result).toBeNull();
    });

    it("does not detect XD without preceding whitespace", () => {
      const result = detectEmoticon("loX", 3, "D");
      expect(result).toBeNull();
    });

    it("does not detect B) without preceding whitespace", () => {
      const result = detectEmoticon("coolB", 5, ")");
      expect(result).toBeNull();
    });

    it("does not match >:( without preceding whitespace", () => {
      const result = detectEmoticon("abc>:", 5, "(");
      expect(result).toBeNull();
    });

    it("does not match :'( without preceding whitespace", () => {
      const result = detectEmoticon("abc:'", 5, "(");
      expect(result).toBeNull();
    });
  });

  describe("edge cases", () => {
    it("returns null for empty text with non-matching char", () => {
      const result = detectEmoticon("", 0, "a");
      expect(result).toBeNull();
    });

    it("returns null for multi-char input", () => {
      const result = detectEmoticon(":", 1, "ab");
      expect(result).toBeNull();
    });

    it("prefers 3-char >:( over 2-char :( when both could match", () => {
      // Text is ">:" and user types "(" — should match >:( not :(
      const result = detectEmoticon(" >:", 3, "(");
      expect(result).not.toBeNull();
      expect(result!.emoji).toBe("😡");
      expect(result!.start).toBe(1);
      expect(result!.end).toBe(3);
    });

    it("prefers 3-char :'( over 2-char :( when both could match", () => {
      const result = detectEmoticon(" :'", 3, "(");
      expect(result).not.toBeNull();
      expect(result!.emoji).toBe("😭");
      expect(result!.start).toBe(1);
      expect(result!.end).toBe(3);
    });

    it("covers all emoticons in the map", () => {
      // Verify that all emoticons in the map are detectable
      for (const [pattern, emoji] of Object.entries(EMOTICON_MAP)) {
        const prefix = pattern.slice(0, -1);
        const lastChar = pattern[pattern.length - 1];
        const text = " " + prefix;
        const result = detectEmoticon(text, text.length, lastChar);
        expect(result, `Expected ${pattern} to be detected`).not.toBeNull();
        expect(result!.emoji, `Expected ${pattern} → ${emoji}`).toBe(emoji);
      }
    });
  });
});
