import type { InlineShortcutMatch } from "./types";

/**
 * Detect an inline markdown shortcut being completed.
 *
 * Called BEFORE the character is inserted into the content.
 * Scans backward for a matching opening marker:
 * - `charBeingTyped === "*"` + `existingText[cursorOffset-1] === "*"` → bold (`**`)
 * - `charBeingTyped === "_"` → italic (`_`)
 * - `charBeingTyped === "\`"` → code (`` ` ``)
 *
 * There must be at least 1 character between the markers.
 */
export function detectInlineShortcut(
  existingText: string,
  cursorOffset: number,
  charBeingTyped: string,
): InlineShortcutMatch | null {
  if (charBeingTyped === "*") {
    // Try bold (**) first, then italic (*)
    return detectBold(existingText, cursorOffset)
      ?? detectItalicAsterisk(existingText, cursorOffset);
  }
  if (charBeingTyped === "_") {
    return detectItalic(existingText, cursorOffset);
  }
  if (charBeingTyped === "`") {
    return detectCode(existingText, cursorOffset);
  }
  if (charBeingTyped === "~") {
    return detectStrikethrough(existingText, cursorOffset);
  }
  if (charBeingTyped === ")") {
    return detectLink(existingText, cursorOffset);
  }
  return null;
}

/**
 * Bold: the user is typing the second `*` of a closing `**`.
 * So existingText[cursorOffset-1] must be `*` (the first closing star),
 * and we scan backward for `**` opening marker.
 *
 * Text state: `before**content*` with cursor at end, typing `*`
 * - cursorOffset points after the first closing `*`
 * - The first closing `*` is at cursorOffset-1
 * - Content is between openMarkerEnd and the first closing `*`
 */
function detectBold(
  existingText: string,
  cursorOffset: number,
): InlineShortcutMatch | null {
  // The char just before cursor must be `*` (first char of closing `**`)
  if (cursorOffset < 1 || existingText[cursorOffset - 1] !== "*") {
    return null;
  }

  // Content ends at the first closing `*` position
  const contentEnd = cursorOffset - 1;

  // Scan backward from contentEnd for the opening `**`
  for (let i = contentEnd - 1; i >= 1; i--) {
    if (existingText[i] === "*" && existingText[i - 1] === "*") {
      const openMarkerStart = i - 1;
      const openMarkerEnd = i + 1;
      const contentStart = openMarkerEnd;

      // Must have at least 1 char of content
      if (contentEnd - contentStart < 1) continue;

      return {
        kind: "bold",
        attribute: { bold: true },
        openMarkerStart,
        openMarkerEnd,
        contentStart,
        contentEnd,
        // closeMarkerEnd includes the `*` being typed
        closeMarkerEnd: cursorOffset + 1,
      };
    }
  }

  return null;
}

/**
 * Italic: the user is typing the closing `_`.
 * Scan backward for the opening `_`.
 *
 * Text state: `before_content` with cursor at end, typing `_`
 */
function detectItalic(
  existingText: string,
  cursorOffset: number,
): InlineShortcutMatch | null {
  const contentEnd = cursorOffset;

  // Scan backward for opening `_`
  for (let i = contentEnd - 1; i >= 0; i--) {
    if (existingText[i] === "_") {
      const openMarkerStart = i;
      const openMarkerEnd = i + 1;
      const contentStart = openMarkerEnd;

      // Must have at least 1 char of content
      if (contentEnd - contentStart < 1) continue;

      return {
        kind: "italic",
        attribute: { italic: true },
        openMarkerStart,
        openMarkerEnd,
        contentStart,
        contentEnd,
        // closeMarkerEnd includes the `_` being typed
        closeMarkerEnd: cursorOffset + 1,
      };
    }
  }

  return null;
}

/**
 * Italic (*): the user is typing the closing `*`.
 * Scan backward for the opening `*`, ensuring it's not part of `**`.
 *
 * Text state: `before*content` with cursor at end, typing `*`
 * Only called when bold detection has already failed (preceding char is not `*`).
 */
function detectItalicAsterisk(
  existingText: string,
  cursorOffset: number,
): InlineShortcutMatch | null {
  const contentEnd = cursorOffset;

  // Scan backward for opening `*`
  for (let i = contentEnd - 1; i >= 0; i--) {
    if (existingText[i] === "*") {
      // Skip if this `*` is part of `**` (adjacent to another `*`)
      if (i > 0 && existingText[i - 1] === "*") continue;
      if (i < existingText.length - 1 && existingText[i + 1] === "*") continue;

      const openMarkerStart = i;
      const openMarkerEnd = i + 1;
      const contentStart = openMarkerEnd;

      // Must have at least 1 char of content
      if (contentEnd - contentStart < 1) continue;

      return {
        kind: "italic",
        attribute: { italic: true },
        openMarkerStart,
        openMarkerEnd,
        contentStart,
        contentEnd,
        closeMarkerEnd: cursorOffset + 1,
      };
    }
  }

  return null;
}

/**
 * Strikethrough: the user is typing the second `~` of a closing `~~`.
 * So existingText[cursorOffset-1] must be `~` (the first closing tilde),
 * and we scan backward for `~~` opening marker.
 *
 * Text state: `before~~content~` with cursor at end, typing `~`
 */
function detectStrikethrough(
  existingText: string,
  cursorOffset: number,
): InlineShortcutMatch | null {
  // The char just before cursor must be `~` (first char of closing `~~`)
  if (cursorOffset < 1 || existingText[cursorOffset - 1] !== "~") {
    return null;
  }

  // Content ends at the first closing `~` position
  const contentEnd = cursorOffset - 1;

  // Scan backward from contentEnd for the opening `~~`
  for (let i = contentEnd - 1; i >= 1; i--) {
    if (existingText[i] === "~" && existingText[i - 1] === "~") {
      const openMarkerStart = i - 1;
      const openMarkerEnd = i + 1;
      const contentStart = openMarkerEnd;

      // Must have at least 1 char of content
      if (contentEnd - contentStart < 1) continue;

      return {
        kind: "strikethrough",
        attribute: { strikethrough: true },
        openMarkerStart,
        openMarkerEnd,
        contentStart,
        contentEnd,
        closeMarkerEnd: cursorOffset + 1,
      };
    }
  }

  return null;
}

/**
 * Code: the user is typing the closing backtick.
 * Scan backward for the opening backtick.
 *
 * Text state: `before\`content` with cursor at end, typing `` ` ``
 */
function detectCode(
  existingText: string,
  cursorOffset: number,
): InlineShortcutMatch | null {
  const contentEnd = cursorOffset;

  // Don't match when the char just before the closing backtick is also a
  // backtick — this allows typing ``` for code-block shortcuts without the
  // second backtick being swallowed as an inline-code match of "`".
  if (cursorOffset >= 1 && existingText[cursorOffset - 1] === "`") {
    return null;
  }

  // Scan backward for opening backtick
  for (let i = contentEnd - 1; i >= 0; i--) {
    if (existingText[i] === "`") {
      const openMarkerStart = i;
      const openMarkerEnd = i + 1;
      const contentStart = openMarkerEnd;

      // Must have at least 1 char of content
      if (contentEnd - contentStart < 1) continue;

      return {
        kind: "code",
        attribute: { code: true },
        openMarkerStart,
        openMarkerEnd,
        contentStart,
        contentEnd,
        // closeMarkerEnd includes the backtick being typed
        closeMarkerEnd: cursorOffset + 1,
      };
    }
  }

  return null;
}

/**
 * Link: the user is typing the closing `)`.
 * Pattern: `[text](url)`
 *
 * Text state: `before[text](url` with cursor at end, typing `)`
 * The content to keep is "text", with { href: url } applied.
 */
function detectLink(
  existingText: string,
  cursorOffset: number,
): InlineShortcutMatch | null {
  // Scan backward from cursor for `](`
  let bracketCloseParenIdx = -1;
  for (let i = cursorOffset - 1; i >= 1; i--) {
    if (existingText[i] === "(" && existingText[i - 1] === "]") {
      bracketCloseParenIdx = i - 1; // position of `]`
      break;
    }
  }

  if (bracketCloseParenIdx === -1) return null;

  // URL is between `](` and cursor
  const urlStart = bracketCloseParenIdx + 2; // after `](`
  const urlEnd = cursorOffset;
  const url = existingText.slice(urlStart, urlEnd).trim();
  if (!url) return null;

  // Scan backward from `]` for the opening `[`
  let bracketOpenIdx = -1;
  for (let i = bracketCloseParenIdx - 1; i >= 0; i--) {
    if (existingText[i] === "[") {
      bracketOpenIdx = i;
      break;
    }
  }

  if (bracketOpenIdx === -1) return null;

  const textStart = bracketOpenIdx + 1; // after `[`
  const textEnd = bracketCloseParenIdx; // before `]`

  // Must have at least 1 char of link text
  if (textEnd - textStart < 1) return null;

  return {
    kind: "link",
    attribute: { href: url },
    openMarkerStart: bracketOpenIdx, // start of `[`
    openMarkerEnd: textStart,        // after `[`
    contentStart: textStart,         // link text start
    contentEnd: textEnd,             // link text end (before `]`)
    closeMarkerEnd: cursorOffset + 1, // after `)` being typed
  };
}
