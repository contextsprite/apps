/**
 * Parse external paste content (HTML or plain text) into BlockJSON arrays.
 *
 * When pasting from external apps (browsers, Google Docs, VS Code, etc.),
 * the clipboard may contain HTML structure or multi-paragraph plain text.
 * This module converts that content into BLX blocks so the editor can
 * create proper multi-block structure instead of dumping everything into
 * a single block.
 */

import type { BlockJSON } from "../types";
import type { Attributes, Span } from "../attributed-string";
import { generateId } from "../util/id";

// ── HTML → Blocks ────────────────────────────────────────────────

/**
 * Parse an HTML string from the clipboard into an array of BlockJSON.
 * Returns null if the HTML doesn't contain meaningful block structure
 * (i.e., it's just a single text fragment with no block-level elements).
 */
export function htmlToBlocks(html: string): BlockJSON[] | null {
  const parser = new DOMParser();
  const doc = parser.parseFromString(html, "text/html");
  const body = doc.body;
  if (!body || !body.hasChildNodes()) return null;

  const blocks: BlockJSON[] = [];
  collectBlocks(body, blocks);

  // Only return multi-block results — if it's just one paragraph,
  // let the default single-block paste handle it so the text merges
  // into the current block instead of creating a new one.
  if (blocks.length <= 1) return null;

  return blocks;
}

/** Walk DOM nodes and collect block-level elements into BlockJSON entries */
function collectBlocks(parent: Node, blocks: BlockJSON[]): void {
  for (const node of parent.childNodes) {
    if (node.nodeType === Node.TEXT_NODE) {
      const text = node.textContent?.trim();
      if (text) {
        blocks.push(makeParagraph(text));
      }
      continue;
    }

    if (node.nodeType !== Node.ELEMENT_NODE) continue;
    const el = node as HTMLElement;
    const tag = el.tagName.toLowerCase();

    // Headings
    if (/^h[1-6]$/.test(tag)) {
      const level = parseInt(tag[1], 10);
      const spans = inlineToSpans(el);
      if (spans.length > 0) {
        blocks.push({
          id: generateId(),
          type: "heading",
          content: { spans },
          metadata: { level: Math.min(level, 4) },
        });
      }
      continue;
    }

    // Paragraphs and divs (treated as paragraphs)
    if (tag === "p" || tag === "div") {
      const spans = inlineToSpans(el);
      if (spans.length > 0) {
        blocks.push({
          id: generateId(),
          type: "paragraph",
          content: { spans },
          metadata: {},
        });
      }
      continue;
    }

    // Lists (ordered and unordered)
    if (tag === "ul" || tag === "ol") {
      const ordered = tag === "ol";
      for (const li of el.querySelectorAll(":scope > li")) {
        const spans = inlineToSpans(li as HTMLElement);
        if (spans.length > 0) {
          blocks.push({
            id: generateId(),
            type: "list",
            content: { spans },
            metadata: { ordered },
          });
        }
      }
      continue;
    }

    // Preformatted / code blocks
    if (tag === "pre") {
      const codeEl = el.querySelector("code");
      const text = (codeEl ?? el).textContent ?? "";
      if (text.trim()) {
        // Try to detect language from class (e.g. "language-js", "hljs javascript")
        const langClass = codeEl?.className ?? "";
        const langMatch = langClass.match(/(?:language-|lang-)(\w+)/);
        blocks.push({
          id: generateId(),
          type: "code",
          content: { spans: [{ text, attributes: {} }] },
          metadata: { language: langMatch?.[1] ?? "" },
        });
      }
      continue;
    }

    // Horizontal rules
    if (tag === "hr") {
      blocks.push({
        id: generateId(),
        type: "horizontal-rule",
        content: { spans: [] },
        metadata: {},
      });
      continue;
    }

    // Blockquotes
    if (tag === "blockquote") {
      collectBlockquote(el, blocks, 0);
      continue;
    }

    // Tables, figures, etc. — skip for now, could be extended later

    // Unknown block-level element — recurse into children
    if (isBlockElement(tag)) {
      collectBlocks(el, blocks);
      continue;
    }

    // Inline-level element that's a direct child of body — treat as paragraph
    const spans = inlineToSpans(el);
    if (spans.length > 0) {
      blocks.push({
        id: generateId(),
        type: "paragraph",
        content: { spans },
        metadata: {},
      });
    }
  }
}

/** Walk a <blockquote> element, tracking nesting depth */
function collectBlockquote(el: HTMLElement, blocks: BlockJSON[], depth: number): void {
  for (const child of el.childNodes) {
    if (child.nodeType === Node.TEXT_NODE) {
      const text = child.textContent?.trim();
      if (text) {
        blocks.push({
          id: generateId(),
          type: "blockquote",
          content: { spans: [{ text, attributes: {} }] },
          metadata: depth > 0 ? { indentLevel: depth } : {},
        });
      }
      continue;
    }
    if (child.nodeType !== Node.ELEMENT_NODE) continue;
    const childEl = child as HTMLElement;
    const childTag = childEl.tagName.toLowerCase();

    if (childTag === "blockquote") {
      collectBlockquote(childEl, blocks, depth + 1);
    } else {
      const spans = inlineToSpans(childEl);
      if (spans.length > 0) {
        blocks.push({
          id: generateId(),
          type: "blockquote",
          content: { spans },
          metadata: depth > 0 ? { indentLevel: depth } : {},
        });
      }
    }
  }
}

/** Convert an element's inline content to attributed string spans */
function inlineToSpans(el: HTMLElement): Span[] {
  const spans: Span[] = [];
  walkInline(el, {}, spans);
  // Merge adjacent spans with identical attributes
  return mergeSpans(spans);
}

/** Recursively walk inline nodes, accumulating formatting attributes */
function walkInline(
  node: Node,
  inheritedAttrs: Attributes,
  spans: Span[],
): void {
  for (const child of node.childNodes) {
    if (child.nodeType === Node.TEXT_NODE) {
      const text = child.textContent ?? "";
      if (text) {
        spans.push({ text, attributes: { ...inheritedAttrs } });
      }
      continue;
    }

    if (child.nodeType !== Node.ELEMENT_NODE) continue;
    const el = child as HTMLElement;
    const tag = el.tagName.toLowerCase();

    // Build attributes based on inline formatting tags
    const attrs = { ...inheritedAttrs };

    if (tag === "b" || tag === "strong") attrs.bold = true;
    if (tag === "i" || tag === "em") attrs.italic = true;
    if (tag === "u") attrs.underline = true;
    if (tag === "s" || tag === "del" || tag === "strike") attrs.strikethrough = true;
    if (tag === "code") attrs.code = true;
    if (tag === "a") {
      const href = el.getAttribute("href");
      if (href) attrs.href = href;
    }

    // Handle line breaks
    if (tag === "br") {
      spans.push({ text: "\n", attributes: { ...inheritedAttrs } });
      continue;
    }

    walkInline(el, attrs, spans);
  }
}

/** Merge adjacent spans with identical attributes */
function mergeSpans(spans: Span[]): Span[] {
  if (spans.length === 0) return [];

  const merged: Span[] = [{ ...spans[0], attributes: { ...spans[0].attributes } }];
  for (let i = 1; i < spans.length; i++) {
    const prev = merged[merged.length - 1];
    const curr = spans[i];
    if (attrsEqual(prev.attributes, curr.attributes)) {
      merged[merged.length - 1] = {
        text: prev.text + curr.text,
        attributes: prev.attributes,
      };
    } else {
      merged.push({ ...curr, attributes: { ...curr.attributes } });
    }
  }
  return merged;
}

function attrsEqual(a: Attributes, b: Attributes): boolean {
  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  if (keysA.length !== keysB.length) return false;
  return keysA.every((k) => a[k] === b[k]);
}

function isBlockElement(tag: string): boolean {
  return [
    "address", "article", "aside", "details", "dialog",
    "fieldset", "figcaption", "figure", "footer", "form",
    "header", "hgroup", "main", "nav", "section",
    "summary", "table", "thead", "tbody", "tfoot", "tr",
  ].includes(tag);
}

// ── Markdown → Blocks ─────────────────────────────────────────────

/**
 * Parse a Markdown string into an array of BlockJSON.
 * Handles headings, lists, checklists, code fences, horizontal rules,
 * and inline formatting (**bold**, *italic*, `code`, ~~strikethrough~~, [links](url)).
 * Returns null if the text doesn't look like Markdown (no Markdown-specific
 * syntax found) so the caller can fall back to plain text splitting.
 */
export function markdownToBlocks(text: string): BlockJSON[] | null {
  const lines = text.split("\n");
  const blocks: BlockJSON[] = [];
  let i = 0;
  let foundMarkdown = false;

  while (i < lines.length) {
    const line = lines[i];

    // Skip blank lines (paragraph separators)
    if (line.trim() === "") {
      i++;
      continue;
    }

    // Fenced code block: ```lang ... ``` (may be indented, e.g. under a list item)
    const codeFenceMatch = /^(\s*)(`{3,})(\w*)\s*$/.exec(line);
    if (codeFenceMatch) {
      foundMarkdown = true;
      const indent = codeFenceMatch[1];
      const fence = codeFenceMatch[2];
      const language = codeFenceMatch[3] || "";
      const codeLines: string[] = [];
      i++;
      while (i < lines.length) {
        if (lines[i].trim() === fence) {
          i++;
          break;
        }
        // Strip the same indentation prefix from code content lines
        const codeLine = indent && lines[i].startsWith(indent)
          ? lines[i].slice(indent.length)
          : lines[i];
        codeLines.push(codeLine);
        i++;
      }
      blocks.push({
        id: generateId(),
        type: "code",
        content: { spans: [{ text: codeLines.join("\n"), attributes: {} }] },
        metadata: { language },
      });
      continue;
    }

    // Horizontal rule: ---, ***, ___
    if (/^([-*_])\1{2,}\s*$/.test(line)) {
      foundMarkdown = true;
      blocks.push({
        id: generateId(),
        type: "horizontal-rule",
        content: { spans: [] },
        metadata: {},
      });
      i++;
      continue;
    }

    // Heading: # to ####
    const headingMatch = /^(#{1,4})\s+(.+)/.exec(line);
    if (headingMatch) {
      foundMarkdown = true;
      const level = headingMatch[1].length;
      const spans = parseInlineMarkdown(headingMatch[2]);
      blocks.push({
        id: generateId(),
        type: "heading",
        content: { spans },
        metadata: { level },
      });
      i++;
      continue;
    }

    // Task list: - [ ] or - [x]
    const taskMatch = /^[-*+]\s+\[([ xX])\]\s+(.*)/.exec(line);
    if (taskMatch) {
      foundMarkdown = true;
      const checked = taskMatch[1].toLowerCase() === "x";
      const spans = parseInlineMarkdown(taskMatch[2]);
      blocks.push({
        id: generateId(),
        type: "checklist",
        content: { spans },
        metadata: { checked },
      });
      i++;
      continue;
    }

    // Unordered list: - , * , +
    const ulMatch = /^[-*+]\s+(.+)/.exec(line);
    if (ulMatch) {
      foundMarkdown = true;
      const spans = parseInlineMarkdown(ulMatch[1]);
      blocks.push({
        id: generateId(),
        type: "list",
        content: { spans },
        metadata: { ordered: false },
      });
      i++;
      continue;
    }

    // Ordered list: 1. or 1)
    const olMatch = /^\d+[.)]\s+(.+)/.exec(line);
    if (olMatch) {
      foundMarkdown = true;
      const spans = parseInlineMarkdown(olMatch[1]);
      blocks.push({
        id: generateId(),
        type: "list",
        content: { spans },
        metadata: { ordered: true },
      });
      i++;
      continue;
    }

    // Blockquote: > or >> or >>> etc.
    const bqMatch = /^(>+)\s?(.*)$/.exec(line);
    if (bqMatch) {
      foundMarkdown = true;
      const depth = bqMatch[1].length - 1; // 0-indexed: > = 0, >> = 1
      const text = bqMatch[2];
      if (text.trim()) {
        const spans = parseInlineMarkdown(text);
        blocks.push({
          id: generateId(),
          type: "blockquote",
          content: { spans },
          metadata: depth > 0 ? { indentLevel: depth } : {},
        });
      }
      i++;
      continue;
    }

    // Paragraph — collect consecutive non-blank, non-special lines
    const paraLines: string[] = [];
    while (i < lines.length && lines[i].trim() !== "") {
      // Stop if next line looks like a block-level element
      if (/^(#{1,4}\s|[-*+]\s|`{3,}|\d+[.)]\s|>+\s|([-*_])\2{2,}\s*$)/.test(lines[i]) && paraLines.length > 0) {
        break;
      }
      paraLines.push(lines[i]);
      i++;
    }
    const paraText = paraLines.join("\n");
    const spans = parseInlineMarkdown(paraText);
    blocks.push({
      id: generateId(),
      type: "paragraph",
      content: { spans },
      metadata: {},
    });
  }

  // If we didn't find any Markdown-specific syntax, return null
  // so the caller can fall back to plain text splitting
  if (!foundMarkdown) return null;
  if (blocks.length <= 1) return null;

  return blocks;
}

/**
 * Parse inline Markdown formatting into attributed string spans.
 * Handles: **bold**, *italic*, __bold__, _italic_, `code`,
 * ~~strikethrough~~, [text](url)
 */
function parseInlineMarkdown(text: string): Span[] {
  const spans: Span[] = [];

  // Regex matches inline formatting tokens in priority order:
  // 1. code (backtick) — highest priority, no nesting
  // 2. links [text](url)
  // 3. bold+italic (***text*** or ___text___)
  // 4. bold (**text** or __text__)
  // 5. italic (*text* or _text_)
  // 6. strikethrough (~~text~~)
  const inlineRe =
    /`([^`]+)`|\[([^\]]+)\]\(([^)]+)\)|\*{3}(.+?)\*{3}|_{3}(.+?)_{3}|\*{2}(.+?)\*{2}|_{2}(.+?)_{2}|\*(.+?)\*|_(.+?)_|~~(.+?)~~/g;

  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = inlineRe.exec(text)) !== null) {
    // Plain text before this match
    if (match.index > lastIndex) {
      spans.push({ text: text.slice(lastIndex, match.index), attributes: {} });
    }

    if (match[1] != null) {
      // `code`
      spans.push({ text: match[1], attributes: { code: true } });
    } else if (match[2] != null) {
      // [text](url)
      spans.push({ text: match[2], attributes: { href: match[3] } });
    } else if (match[4] != null) {
      // ***bold+italic*** (asterisks)
      spans.push({ text: match[4], attributes: { bold: true, italic: true } });
    } else if (match[5] != null) {
      // ___bold+italic___ (underscores)
      spans.push({ text: match[5], attributes: { bold: true, italic: true } });
    } else if (match[6] != null) {
      // **bold** (asterisks)
      spans.push({ text: match[6], attributes: { bold: true } });
    } else if (match[7] != null) {
      // __bold__ (underscores)
      spans.push({ text: match[7], attributes: { bold: true } });
    } else if (match[8] != null) {
      // *italic* (asterisks)
      spans.push({ text: match[8], attributes: { italic: true } });
    } else if (match[9] != null) {
      // _italic_ (underscores)
      spans.push({ text: match[9], attributes: { italic: true } });
    } else if (match[10] != null) {
      // ~~strikethrough~~
      spans.push({ text: match[10], attributes: { strikethrough: true } });
    }

    lastIndex = match.index + match[0].length;
  }

  // Trailing plain text
  if (lastIndex < text.length) {
    spans.push({ text: text.slice(lastIndex), attributes: {} });
  }

  // If nothing matched, return single plain span
  if (spans.length === 0) {
    spans.push({ text, attributes: {} });
  }

  return mergeSpans(spans);
}

// ── Plain text → Blocks ──────────────────────────────────────────

/**
 * Split multi-paragraph plain text into BlockJSON arrays.
 * Paragraphs are separated by blank lines (`\n\n`).
 * Returns null if the text is a single paragraph (let default paste handle it).
 */
export function plainTextToBlocks(text: string): BlockJSON[] | null {
  // Split on double newlines (paragraph breaks)
  const paragraphs = text.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);

  // If only one paragraph, let the default paste handle it
  if (paragraphs.length <= 1) return null;

  return paragraphs.map((p) => makeParagraph(p));
}

function makeParagraph(text: string): BlockJSON {
  return {
    id: generateId(),
    type: "paragraph",
    content: { spans: [{ text, attributes: {} }] },
    metadata: {},
  };
}
