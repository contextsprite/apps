import type { BlockShortcutMatch } from "./types";

const LANG_ALIASES: Record<string, string> = {
  js: "javascript",
  ts: "typescript",
  py: "python",
};

/**
 * Match a block shortcut pattern without checking the trigger character.
 *
 * Matches:
 * - `#` → h1, `##` → h2, `###` → h3, `####` → h4
 * - `-`, `*`, `+` → unordered list
 * - `1.`, `1)` → ordered list
 * - `[a-zA-Z][.)]` → ordered list (lettered)
 * - `` ``` `` or `` ```lang `` → code block
 * - `---` → horizontal rule
 * - `>` → blockquote
 */
export function matchBlockShortcutPattern(prefix: string): BlockShortcutMatch | null {
  // Task heading: #[] → task h1, ##[] → task h2, etc.
  const taskHeadingMatch = /^(#{1,4})\[\]$/.exec(prefix);
  if (taskHeadingMatch) {
    const level = taskHeadingMatch[1].length;
    return {
      kind: "heading",
      newType: "heading",
      metadata: { level, taskStatus: "todo" },
      prefixLength: prefix.length,
    };
  }

  // Heading: # → h1, ## → h2, ### → h3, #### → h4
  const headingMatch = /^(#{1,4})$/.exec(prefix);
  if (headingMatch) {
    const level = headingMatch[1].length;
    return {
      kind: "heading",
      newType: "heading",
      metadata: { level },
      prefixLength: prefix.length,
    };
  }

  // Unordered list: -, *, +
  if (prefix === "-" || prefix === "*" || prefix === "+") {
    return {
      kind: "unordered-list",
      newType: "list",
      metadata: { ordered: false },
      prefixLength: prefix.length,
    };
  }

  // Task list: []
  if (prefix === "[]") {
    return {
      kind: "checklist",
      newType: "checklist",
      metadata: { checked: false },
      prefixLength: prefix.length,
    };
  }

  // Ordered list (numeric): 1. or 1)
  const numericListMatch = /^(\d+)[.)]$/.exec(prefix);
  if (numericListMatch) {
    return {
      kind: "ordered-list",
      newType: "list",
      metadata: { ordered: true },
      prefixLength: prefix.length,
    };
  }

  // Ordered list (lettered): a. a) A. A)
  const letteredListMatch = /^[a-zA-Z][.)]$/.exec(prefix);
  if (letteredListMatch) {
    return {
      kind: "ordered-list",
      newType: "list",
      metadata: { ordered: true },
      prefixLength: prefix.length,
    };
  }

  // Code block: ``` or ```lang
  const codeMatch = /^```(\w*)$/.exec(prefix);
  if (codeMatch) {
    const raw = codeMatch[1].toLowerCase();
    const language = LANG_ALIASES[raw] ?? (raw || "plain");
    return {
      kind: "code-block",
      newType: "code",
      metadata: { language },
      prefixLength: prefix.length,
    };
  }

  // Horizontal rule: ---
  if (prefix === "---") {
    return {
      kind: "horizontal-rule",
      newType: "horizontal-rule",
      metadata: {},
      prefixLength: 3,
    };
  }

  // Blockquote: >
  if (prefix === ">") {
    return {
      kind: "blockquote",
      newType: "blockquote",
      metadata: {},
      prefixLength: prefix.length,
    };
  }

  return null;
}

/**
 * Detect a block-level markdown shortcut being completed by a space.
 *
 * Called BEFORE the character is inserted. Fires when:
 * - `charBeingTyped === " "`
 * - The text before the cursor matches a block shortcut pattern
 *
 * Works both on empty blocks (cursor at end) and blocks with existing
 * text (e.g. typing `# ` at the beginning of "Hello" → heading).
 */
export function detectBlockShortcut(
  existingText: string,
  cursorOffset: number,
  charBeingTyped: string,
): BlockShortcutMatch | null {
  if (charBeingTyped !== " ") {
    return null;
  }
  const prefix = existingText.slice(0, cursorOffset);
  const match = matchBlockShortcutPattern(prefix);
  if (match) {
    // +1 for the space being typed
    return { ...match, prefixLength: match.prefixLength + 1 };
  }
  return null;
}

/**
 * Detect a block shortcut that fires immediately when the pattern is complete
 * and unambiguous (no possible extensions exist).
 *
 * Currently only `---` → horizontal rule qualifies: no `----` pattern exists,
 * so the third dash completes the pattern.
 *
 * Called BEFORE the character is inserted.
 */
export function detectImmediateBlockShortcut(
  existingText: string,
  cursorOffset: number,
  charBeingTyped: string,
): BlockShortcutMatch | null {
  if (cursorOffset !== existingText.length) return null;
  const fullText = existingText + charBeingTyped;
  if (fullText === "---") {
    return { kind: "horizontal-rule", newType: "horizontal-rule", metadata: {}, prefixLength: 3 };
  }
  return null;
}
