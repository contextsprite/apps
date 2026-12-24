/** Map of emoticon text patterns to their emoji replacements */
export const EMOTICON_MAP: Record<string, string> = {
  ":)": "😊",
  ":(": "😢",
  ":D": "😁",
  ":P": "😜",
  ":/": "😕",
  ":O": "😮",
  ";)": "😉",
  "<3": "❤️",
  ":'(": "😭",
  ">:(": "😡",
  "XD": "🤣",
  "B)": "😎",
  ":*": "😘",
};

/** Emoticon patterns sorted longest-first for greedy matching */
const SORTED_PATTERNS = Object.keys(EMOTICON_MAP).sort(
  (a, b) => b.length - a.length,
);

/** Maximum emoticon length (used to limit backward scan) */
const MAX_LEN = Math.max(...SORTED_PATTERNS.map((p) => p.length));

export interface EmoticonMatch {
  /** The emoji character to insert */
  emoji: string;
  /** Start offset in existingText where the emoticon prefix begins */
  start: number;
  /** End offset in existingText (exclusive) — the cursor position */
  end: number;
}

/**
 * Detect an emoticon being completed by the character about to be typed.
 *
 * Called BEFORE the character is inserted into the content (same convention
 * as `detectInlineShortcut`). Builds a candidate string from the last
 * N characters of `existingText` (up to `cursorOffset`) plus `charBeingTyped`,
 * then checks longest-first against the emoticon map.
 *
 * Safety: only triggers when the emoticon is preceded by whitespace or
 * is at the start of text, to avoid false positives like `http:/`.
 */
export function detectEmoticon(
  existingText: string,
  cursorOffset: number,
  charBeingTyped: string,
): EmoticonMatch | null {
  // Only single-char typing triggers emoticons
  if (charBeingTyped.length !== 1) return null;

  for (const pattern of SORTED_PATTERNS) {
    const patLen = pattern.length;
    // The last char of the pattern must be `charBeingTyped`
    if (pattern[patLen - 1] !== charBeingTyped) continue;

    // The prefix (everything except the last char) must match the end of existingText
    const prefixLen = patLen - 1;
    const startInText = cursorOffset - prefixLen;
    if (startInText < 0) continue;

    const prefixInText = existingText.slice(startInText, cursorOffset);
    if (prefixInText !== pattern.slice(0, prefixLen)) continue;

    // Safety: must be preceded by whitespace or be at start of text
    if (startInText > 0) {
      const charBefore = existingText[startInText - 1];
      if (charBefore !== " " && charBefore !== "\n") continue;
    }

    return {
      emoji: EMOTICON_MAP[pattern],
      start: startInText,
      end: cursorOffset,
    };
  }

  return null;
}
