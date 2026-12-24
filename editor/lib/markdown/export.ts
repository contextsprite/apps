import type { Span } from "../attributed-string";
import type { BlockJSON } from "../types";

/** 4-space indent per nesting level — maximally compatible across CommonMark parsers. */
const INDENT = "    ";

/**
 * Convert an array of editor blocks to a Markdown string.
 */
export function blocksToMarkdown(blocks: BlockJSON[]): string {
  const lines: string[] = [];
  let orderedCounter = 0;
  let prevWasList = false;

  for (let i = 0; i < blocks.length; i++) {
    const block = blocks[i];
    const isList = block.type === "list" || block.type === "checklist";
    const isOrdered = block.type === "list" &&
      (block.metadata.listType === "ordered" || block.metadata.ordered === true);

    // Reset ordered counter when switching away from ordered list
    if (!isOrdered) {
      orderedCounter = 0;
    }

    // Add blank line when transitioning from list to non-list
    if (prevWasList && !isList) {
      lines.push("");
    }
    prevWasList = isList;

    switch (block.type) {
      case "title": {
        const text = spansToMarkdown(block.content.spans);
        if (text) {
          lines.push("# " + text);
          lines.push("");
        }
        break;
      }

      case "paragraph": {
        const text = spansToMarkdown(block.content.spans);
        lines.push(text);
        lines.push("");
        break;
      }

      case "heading": {
        const level = Math.min(Math.max((block.metadata.level as number) || 1, 1), 4);
        const prefix = "#".repeat(level) + " ";
        const text = spansToMarkdown(block.content.spans);
        lines.push(prefix + text);
        lines.push("");
        break;
      }

      case "checklist": {
        const indentLevel = (block.metadata.indentLevel as number) || (block.metadata.indent as number) || 0;
        const indent = INDENT.repeat(indentLevel);
        const text = spansToMarkdown(block.content.spans);
        const checked = block.metadata.checked ? "x" : " ";
        lines.push(`${indent}- [${checked}] ${text}`);
        break;
      }

      case "list": {
        const indentLevel = (block.metadata.indentLevel as number) || (block.metadata.indent as number) || 0;
        const indent = INDENT.repeat(indentLevel);
        const text = spansToMarkdown(block.content.spans);

        if (block.metadata.listType === "task") {
          const checked = block.metadata.checked ? "x" : " ";
          lines.push(`${indent}- [${checked}] ${text}`);
        } else if (block.metadata.listType === "ordered" || block.metadata.ordered === true) {
          orderedCounter++;
          lines.push(`${indent}${orderedCounter}. ${text}`);
        } else {
          lines.push(`${indent}- ${text}`);
        }
        break;
      }

      case "code": {
        const lang = (block.metadata.language as string) || "";
        const text = block.content.spans.map((s) => s.text).join("");
        lines.push("```" + lang);
        lines.push(text);
        lines.push("```");
        lines.push("");
        break;
      }

      case "horizontal-rule": {
        lines.push("---");
        lines.push("");
        break;
      }

      case "image": {
        const src = (block.metadata.src as string) || "";
        const alt = (block.metadata.alt as string) || "";
        const caption = (block.metadata.caption as string) || "";
        lines.push(`![${alt}](${src})`);
        if (caption) {
          lines.push(`_${caption}_`);
        }
        lines.push("");
        break;
      }

      case "youtube": {
        const videoId = (block.metadata.videoId as string) || "";
        lines.push(`[YouTube](https://youtube.com/watch?v=${videoId})`);
        lines.push("");
        break;
      }

      case "table": {
        exportTable(block.metadata, lines);
        break;
      }

      default: {
        // Unknown block type — output plain text
        const text = spansToMarkdown(block.content.spans);
        if (text) {
          lines.push(text);
          lines.push("");
        }
        break;
      }
    }
  }

  // Trim trailing blank lines
  while (lines.length > 0 && lines[lines.length - 1] === "") {
    lines.pop();
  }

  return lines.join("\n") + "\n";
}

/** Extract plain text from a table cell (Span[] or AttributedString with .spans) */
function cellToText(cell: unknown): string {
  if (!cell) return "";
  if (typeof cell === "string") return cell;
  // AttributedString instance or object with .spans
  if (typeof cell === "object" && "spans" in (cell as Record<string, unknown>)) {
    const spans = (cell as { spans: ReadonlyArray<Span> }).spans;
    return spansToMarkdown(spans);
  }
  // Raw Span[]
  if (Array.isArray(cell)) {
    return spansToMarkdown(cell as Span[]);
  }
  return "";
}

/** Export a table block to Markdown lines */
function exportTable(metadata: Record<string, unknown>, lines: string[]): void {
  // Format A: header (Span[][]) + rows (Span[][][])
  if (Array.isArray(metadata.header)) {
    const header = metadata.header as unknown[];
    const rows = Array.isArray(metadata.rows) ? metadata.rows as unknown[][] : [];
    const numCols = header.length;
    if (numCols === 0) return;

    // Header row
    const headerCells = header.map((cell) => escapePipe(cellToText(cell)));
    lines.push("| " + headerCells.join(" | ") + " |");

    // Separator row
    const sep = Array(numCols).fill("---");
    lines.push("| " + sep.join(" | ") + " |");

    // Data rows
    for (const row of rows) {
      const rowCells: string[] = [];
      for (let c = 0; c < numCols; c++) {
        rowCells.push(escapePipe(cellToText(Array.isArray(row) ? row[c] : "")));
      }
      lines.push("| " + rowCells.join(" | ") + " |");
    }
    lines.push("");
    return;
  }

  // Format B: rows (number), columns (number), cells (Record<string, string>)
  const numRows = (metadata.rows as number) || 0;
  const numCols = (metadata.columns as number) || 0;
  const cells = (metadata.cells && typeof metadata.cells === "object" && !Array.isArray(metadata.cells))
    ? metadata.cells as Record<string, string>
    : {};

  if (numRows > 0 && numCols > 0) {
    // Header row
    const headerCells: string[] = [];
    for (let c = 0; c < numCols; c++) {
      headerCells.push(escapePipe(cells[`0,${c}`] || ""));
    }
    lines.push("| " + headerCells.join(" | ") + " |");

    // Separator row
    const sep = Array(numCols).fill("---");
    lines.push("| " + sep.join(" | ") + " |");

    // Data rows
    for (let r = 1; r < numRows; r++) {
      const rowCells: string[] = [];
      for (let c = 0; c < numCols; c++) {
        rowCells.push(escapePipe(cells[`${r},${c}`] || ""));
      }
      lines.push("| " + rowCells.join(" | ") + " |");
    }
    lines.push("");
  }
}

/**
 * Convert attributed spans to inline Markdown.
 */
/** Escape pipe characters in table cell text for Markdown export */
function escapePipe(text: string): string {
  return text.replace(/\|/g, "\\|");
}

function spansToMarkdown(spans: ReadonlyArray<Span>): string {
  let result = "";

  for (const span of spans) {
    let text = span.text;
    const attrs = span.attributes;

    // Apply inline formatting (inner to outer)
    if (attrs.code) {
      text = "`" + text + "`";
    } else {
      if (attrs.bold) {
        text = "**" + text + "**";
      }
      if (attrs.italic) {
        text = "_" + text + "_";
      }
      if (attrs.strikethrough) {
        text = "~~" + text + "~~";
      }
    }

    if (attrs.href) {
      text = `[${text}](${attrs.href})`;
    }

    result += text;
  }

  return result;
}
