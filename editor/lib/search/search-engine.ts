import type { Block } from "../types";

export interface SearchOptions {
  caseSensitive?: boolean;
  regex?: boolean;
  blockTypes?: string[];
}

export interface SearchMatch {
  blockId: string;
  blockType: string;
  /** Character offset within the block's text content */
  start: number;
  /** Character offset (exclusive) within the block's text content */
  end: number;
  /** The matched text */
  matchText: string;
  /** Surrounding context text */
  context: string;
}

export interface ReplaceResult {
  blockId: string;
  /** Number of replacements made in this block */
  count: number;
}

/**
 * Search engine that operates on the block model (not the DOM).
 * Stateless — takes blocks as input and returns matches.
 */
export class SearchEngine {
  /**
   * Search all blocks for a query string or regex pattern.
   */
  search(blocks: ReadonlyArray<Block>, query: string, options: SearchOptions = {}): SearchMatch[] {
    if (!query) return [];

    const matches: SearchMatch[] = [];
    const pattern = this.buildPattern(query, options);
    if (!pattern) return [];

    for (const block of blocks) {
      // Filter by block type if specified
      if (options.blockTypes && options.blockTypes.length > 0) {
        if (!options.blockTypes.includes(block.type)) continue;
      }

      const text = block.content.text;
      if (!text) continue;

      let match: RegExpExecArray | null;
      // Reset lastIndex for global regex
      pattern.lastIndex = 0;

      while ((match = pattern.exec(text)) !== null) {
        const start = match.index;
        const end = start + match[0].length;

        matches.push({
          blockId: block.id,
          blockType: block.type,
          start,
          end,
          matchText: match[0],
          context: this.extractContext(text, start, end),
        });

        // Prevent infinite loop on zero-length matches
        if (match[0].length === 0) {
          pattern.lastIndex++;
        }
      }
    }

    return matches;
  }

  /**
   * Count total matches across all blocks.
   */
  count(blocks: ReadonlyArray<Block>, query: string, options: SearchOptions = {}): number {
    return this.search(blocks, query, options).length;
  }

  private buildPattern(query: string, options: SearchOptions): RegExp | null {
    const flags = options.caseSensitive ? "g" : "gi";

    if (options.regex) {
      try {
        return new RegExp(query, flags);
      } catch {
        return null; // Invalid regex
      }
    }

    // Escape special regex characters for literal search
    const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return new RegExp(escaped, flags);
  }

  private extractContext(text: string, start: number, end: number, contextChars = 40): string {
    const ctxStart = Math.max(0, start - contextChars);
    const ctxEnd = Math.min(text.length, end + contextChars);
    let context = text.slice(ctxStart, ctxEnd);
    if (ctxStart > 0) context = "\u2026" + context;
    if (ctxEnd < text.length) context = context + "\u2026";
    return context;
  }
}
