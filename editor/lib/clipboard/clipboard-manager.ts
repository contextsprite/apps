/**
 * Clipboard manager: handles copy/cut/paste of blocks.
 *
 * Uses the Clipboard API to write both a custom MIME type
 * (`application/x-blx-blocks+json`) for lossless block round-trips
 * and `text/plain` (Markdown) for interop with other apps.
 *
 * Since the Clipboard API only supports `text/plain` and `text/html`,
 * we embed the JSON payload inside an HTML comment in the `text/html`
 * slot so both rich paste (back into BLX) and plain paste (into other
 * apps) work seamlessly.
 */

import type { Block, BlockJSON } from "../types";
import { blockToJSON } from "../types";
import { blocksToMarkdown } from "../markdown";

/** MIME marker used to detect BLX block data inside HTML clipboard content */
const BLX_MARKER_START = "<!--blx-blocks:";
const BLX_MARKER_END = ":blx-blocks-->";

/**
 * Copy an array of blocks to the system clipboard.
 * Writes both `text/plain` (Markdown) and `text/html` (with embedded JSON).
 */
export async function copyBlocksToClipboard(blocks: ReadonlyArray<Block>): Promise<void> {
  const jsonBlocks = blocks.map((b) => blockToJSON(b));
  const markdown = blocksToMarkdown(jsonBlocks);
  const jsonPayload = JSON.stringify(jsonBlocks);
  const html = `${BLX_MARKER_START}${jsonPayload}${BLX_MARKER_END}`;

  try {
    const items = [
      new ClipboardItem({
        "text/plain": new Blob([markdown], { type: "text/plain" }),
        "text/html": new Blob([html], { type: "text/html" }),
      }),
    ];
    await navigator.clipboard.write(items);
  } catch {
    // Fallback: legacy execCommand approach (plain text only)
    try {
      const textarea = document.createElement("textarea");
      textarea.value = markdown;
      textarea.style.position = "fixed";
      textarea.style.opacity = "0";
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand("copy");
      document.body.removeChild(textarea);
    } catch {
      // execCommand not available (e.g. test environment)
    }
  }
}

/**
 * Read BLX block data from the clipboard.
 * Returns the array of BlockJSON if found, or null if the clipboard
 * contains no BLX data.
 */
export async function readBlocksFromClipboard(): Promise<BlockJSON[] | null> {
  try {
    const items = await navigator.clipboard.read();
    for (const item of items) {
      if (item.types.includes("text/html")) {
        const blob = await item.getType("text/html");
        const html = await blob.text();
        const blocks = extractBlocksFromHtml(html);
        if (blocks) return blocks;
      }
    }
  } catch {
    // Clipboard API not available or permission denied
  }
  return null;
}

/**
 * Extract BLX block JSON from an HTML string (e.g. from ClipboardEvent.clipboardData).
 */
export function extractBlocksFromHtml(html: string): BlockJSON[] | null {
  const startIdx = html.indexOf(BLX_MARKER_START);
  if (startIdx === -1) return null;

  const payloadStart = startIdx + BLX_MARKER_START.length;
  const endIdx = html.indexOf(BLX_MARKER_END, payloadStart);
  if (endIdx === -1) return null;

  try {
    const json = html.slice(payloadStart, endIdx);
    const parsed = JSON.parse(json);
    if (Array.isArray(parsed)) return parsed as BlockJSON[];
  } catch {
    // Malformed JSON — ignore
  }
  return null;
}
