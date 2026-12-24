/**
 * Remote cursor renderer — positions colored caret indicators and selection
 * highlights as absolute overlays above the editor, using getBoundingClientRect
 * to compute positions.
 *
 * Cursors are rendered into a dedicated overlay container that sits outside
 * the contenteditable DOM. This avoids contaminating textContent,
 * Range.toString(), and TreeWalker traversals that the editor relies on
 * for offset calculations.
 */

import type { RemoteCursor } from "./types";

/** CSS class prefix for remote cursor elements */
const CURSOR_CLASS = "blx-remote-cursor";
const LABEL_CLASS = "blx-remote-cursor-label";
const SELECTION_CLASS = "blx-remote-cursor-selection";
const OVERLAY_CLASS = "blx-remote-cursor-overlay";
const BLOCK_BORDER_CLASS = "blx-remote-block-border";

/**
 * Render remote cursors (and optional selection highlights) as absolutely
 * positioned overlays.
 *
 * @param contentEditable - The block's contenteditable element (used for position measurement)
 * @param cursors - Array of remote cursors targeting this block
 */
export function renderRemoteCursors(
  contentEditable: HTMLElement,
  cursors: RemoteCursor[],
): void {
  // Find the editor root (closest .blx-editor ancestor)
  const editorRoot = contentEditable.closest(".blx-editor");
  if (!editorRoot) return;

  // Get or create the overlay container
  let overlay = editorRoot.querySelector<HTMLElement>(`.${OVERLAY_CLASS}`);
  if (!overlay) {
    overlay = document.createElement("div");
    overlay.className = OVERLAY_CLASS;
    editorRoot.appendChild(overlay);
  }

  // Get the block's ID from the closest [data-block-id] ancestor
  const blockContainer = contentEditable.closest("[data-block-id]");
  const blockId = blockContainer?.getAttribute("data-block-id") ?? "";

  // Remove existing cursors for this block
  for (const el of overlay.querySelectorAll(`[data-cursor-block="${blockId}"]`)) {
    el.remove();
  }

  if (cursors.length === 0) return;

  const rootRect = editorRoot.getBoundingClientRect();

  for (const cursor of cursors) {
    // Render selection highlight if the cursor has a range
    if (cursor.endOffset != null && cursor.endOffset !== cursor.offset) {
      const selRects = getSelectionRects(contentEditable, cursor.offset, cursor.endOffset);
      for (const sr of selRects) {
        const sel = document.createElement("div");
        sel.className = SELECTION_CLASS;
        sel.dataset.peerId = cursor.peerId;
        sel.dataset.cursorBlock = blockId;
        sel.style.left = `${sr.x - rootRect.x}px`;
        sel.style.top = `${sr.y - rootRect.y}px`;
        sel.style.width = `${sr.width}px`;
        sel.style.height = `${sr.height}px`;
        sel.style.backgroundColor = cursor.color;
        overlay.appendChild(sel);
      }
    }

    // Render the caret at the selection head (endOffset) or at the cursor position
    const caretOffset = cursor.endOffset != null ? cursor.endOffset : cursor.offset;
    const rect = getCaretRect(contentEditable, caretOffset);
    if (!rect) continue;

    // Determine if the cursor is active (updated within last 3s) or idle
    const isActive =
      cursor.lastUpdated != null && Date.now() - cursor.lastUpdated < 3000;

    const el = document.createElement("div");
    el.className = isActive
      ? `${CURSOR_CLASS} ${CURSOR_CLASS}--active`
      : CURSOR_CLASS;
    el.dataset.peerId = cursor.peerId;
    el.dataset.cursorBlock = blockId;

    // Position relative to editor root
    el.style.left = `${rect.x - rootRect.x}px`;
    el.style.top = `${rect.y - rootRect.y}px`;
    el.style.height = `${rect.height}px`;
    el.style.borderLeftColor = cursor.color;

    // Name label — only shown for active cursors
    if (isActive) {
      const label = document.createElement("span");
      label.className = LABEL_CLASS;
      label.textContent = cursor.displayName;
      label.style.backgroundColor = cursor.color;
      el.appendChild(label);
    }

    overlay.appendChild(el);
  }
}

/** Remove all remote cursor elements for a specific block (or all blocks) */
export function clearRemoteCursors(contentEditable: HTMLElement): void {
  const editorRoot = contentEditable.closest(".blx-editor");
  if (!editorRoot) return;
  const overlay = editorRoot.querySelector<HTMLElement>(`.${OVERLAY_CLASS}`);
  if (!overlay) return;

  const blockContainer = contentEditable.closest("[data-block-id]");
  const blockId = blockContainer?.getAttribute("data-block-id");

  if (blockId) {
    for (const el of overlay.querySelectorAll(`[data-cursor-block="${blockId}"], [data-border-block="${blockId}"]`)) {
      el.remove();
    }
  } else {
    overlay.innerHTML = "";
  }
}

/** Remove cursor overlays for a non-text block (uses the block container directly) */
export function clearRemoteCursorsFromContainer(container: HTMLElement): void {
  const editorRoot = container.closest(".blx-editor");
  if (!editorRoot) return;
  const overlay = editorRoot.querySelector<HTMLElement>(`.${OVERLAY_CLASS}`);
  if (!overlay) return;

  const blockId = container.getAttribute("data-block-id")
    ?? container.closest("[data-block-id]")?.getAttribute("data-block-id");
  if (blockId) {
    for (const el of overlay.querySelectorAll(`[data-cursor-block="${blockId}"], [data-border-block="${blockId}"]`)) {
      el.remove();
    }
  }
}

/**
 * Render a colored left-border indicator on a block to show it's part of
 * a remote peer's multi-block selection.
 */
export function renderBlockSelectionBorder(
  container: HTMLElement,
  cursors: RemoteCursor[],
): void {
  const editorRoot = container.closest(".blx-editor");
  if (!editorRoot) return;

  let overlay = editorRoot.querySelector<HTMLElement>(`.${OVERLAY_CLASS}`);
  if (!overlay) {
    overlay = document.createElement("div");
    overlay.className = OVERLAY_CLASS;
    editorRoot.appendChild(overlay);
  }

  const blockId = container.getAttribute("data-block-id")
    ?? container.closest("[data-block-id]")?.getAttribute("data-block-id") ?? "";

  // Remove existing border indicators for this block
  for (const el of overlay.querySelectorAll(`[data-border-block="${blockId}"]`)) {
    el.remove();
  }

  if (cursors.length === 0) return;

  const rootRect = editorRoot.getBoundingClientRect();
  const blockRect = container.getBoundingClientRect();

  for (const cursor of cursors) {
    const bar = document.createElement("div");
    bar.className = BLOCK_BORDER_CLASS;
    bar.dataset.peerId = cursor.peerId;
    bar.dataset.borderBlock = blockId;
    bar.style.left = `${blockRect.x - rootRect.x - 2}px`;
    bar.style.top = `${blockRect.y - rootRect.y}px`;
    bar.style.height = `${blockRect.height}px`;
    bar.style.backgroundColor = cursor.color;
    overlay.appendChild(bar);
  }
}

/**
 * Get an array of DOMRects covering a character range within a contenteditable.
 * Multi-line selections produce multiple rects (one per line fragment).
 */
function getSelectionRects(
  container: HTMLElement,
  startOffset: number,
  endOffset: number,
): DOMRect[] {
  const start = findTextPosition(container, Math.min(startOffset, endOffset));
  const end = findTextPosition(container, Math.max(startOffset, endOffset));
  if (!start.node || !end.node) return [];

  const range = document.createRange();
  try {
    range.setStart(start.node, start.offset);
    range.setEnd(end.node, end.offset);
  } catch {
    return [];
  }

  // Guard for environments where getClientRects is unavailable (e.g. jsdom)
  if (typeof range.getClientRects !== "function") return [];
  const rects = range.getClientRects();
  return Array.from(rects);
}

/**
 * Get a DOMRect for a character offset within a contenteditable.
 * Creates a zero-width range at the offset and measures it.
 */
function getCaretRect(
  container: HTMLElement,
  offset: number,
): DOMRect | null {
  const pos = findTextPosition(container, offset);
  if (!pos.node) return null;

  const range = document.createRange();
  try {
    range.setStart(pos.node, pos.offset);
    range.collapse(true);
  } catch {
    return null;
  }

  if (typeof range.getClientRects === "function") {
    const rects = range.getClientRects();
    if (rects.length > 0) return rects[0];
  }
  const containerRect = container.getBoundingClientRect();
  return new DOMRect(containerRect.x, containerRect.y, 0, containerRect.height);
}

/**
 * Walk text nodes to find the DOM position for a character offset.
 */
function findTextPosition(
  container: HTMLElement,
  offset: number,
): { node: Node | null; offset: number } {
  const walker = document.createTreeWalker(
    container,
    NodeFilter.SHOW_TEXT,
  );
  let remaining = offset;
  let node = walker.nextNode();

  while (node) {
    const len = node.textContent?.length ?? 0;
    if (remaining <= len) {
      return { node, offset: remaining };
    }
    remaining -= len;
    node = walker.nextNode();
  }

  // Past end — position at end of last text node
  const lastChild = container.lastChild;
  if (lastChild && lastChild.nodeType === Node.TEXT_NODE) {
    return { node: lastChild, offset: lastChild.textContent?.length ?? 0 };
  }

  return { node: container, offset: 0 };
}
