/**
 * Grapheme-cluster boundary utilities.
 *
 * JavaScript string `.length` counts UTF-16 code units, so multi-codepoint
 * characters like ❤️ (U+2764 + U+FE0F, length 2) or 👨‍👩‍👧 (length 8)
 * span more than 1 unit.  When deleting "one character" on backspace or
 * forward-delete we must remove the entire grapheme cluster, not just a
 * single code unit.
 *
 * Uses `Intl.Segmenter` (supported in all modern browsers and Node 16+).
 */

const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });

/**
 * Return the UTF-16 offset of the start of the grapheme cluster that
 * ends at (or contains) `offset`.  If `offset` is 0, returns 0.
 *
 * Example: for text "a❤️b" (UTF-16 units: a ❤ \uFE0F b),
 * prevGraphemeBoundary(text, 3) → 1  (skips both code units of ❤️)
 */
export function prevGraphemeBoundary(text: string, offset: number): number {
  if (offset <= 0) return 0;

  let prev = 0;
  for (const { index, segment } of segmenter.segment(text)) {
    const end = index + segment.length;
    if (end >= offset) return index;
    prev = end;
  }
  return prev;
}

/**
 * Return the UTF-16 offset just past the grapheme cluster that starts
 * at (or contains) `offset`.  If `offset` is at/past the end, returns
 * `text.length`.
 *
 * Example: for text "a❤️b" (UTF-16 units: a ❤ \uFE0F b),
 * nextGraphemeBoundary(text, 1) → 3  (skips both code units of ❤️)
 */
export function nextGraphemeBoundary(text: string, offset: number): number {
  if (offset >= text.length) return text.length;

  for (const { index, segment } of segmenter.segment(text)) {
    const end = index + segment.length;
    if (end > offset) return end;
  }
  return text.length;
}
