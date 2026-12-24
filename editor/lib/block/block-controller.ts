import type { Block } from "../types";
import type { BlockView } from "./types";
import type { EventBus } from "../event-bus";
import type { EditorEventMap } from "../event-bus";
import type { BlockTypePlugin } from "../schema";
import { Transaction } from "../transaction";
import { AttributedString } from "../attributed-string";
import { detectInlineShortcut } from "../markdown/inline-shortcuts";
import { detectBlockShortcut, detectImmediateBlockShortcut, matchBlockShortcutPattern } from "../markdown/block-shortcuts";
import { detectEmoticon } from "../markdown/emoticon-substitutions";
import { prevGraphemeBoundary, nextGraphemeBoundary } from "../grapheme";
import { searchEmoji } from "../emoji-picker";

/**
 * Per-block controller that bridges model and DOM.
 *
 * Strategy:
 * - `beforeinput` → preventDefault → create Transaction → apply → re-render
 * - MutationObserver as fallback for IME / spell-check
 * - Model is always source of truth
 */
export class BlockController implements BlockView {
  readonly blockId: string;
  readonly container: HTMLElement;
  private _contentEditable: HTMLElement | null = null;
  private _mounted = false;
  private _contentRendered = false;
  private _listenersAttached = false;
  private block: Block;
  private plugin: BlockTypePlugin;
  private bus: EventBus<EditorEventMap>;
  private observer: MutationObserver | null = null;
  private scrollCaretRaf: number | null = null;
  private suppressObserver = false;
  /** One-shot attribute override for the next insertText, set after inline shortcuts */
  private nextInsertAttrs: Record<string, unknown> | null = null;
  /**
   * Persistent attribute overrides set by format shortcuts (Ctrl-B/I/U) on a
   * collapsed cursor. Unlike nextInsertAttrs, these persist across multiple
   * character inserts until the cursor moves or a non-insert action occurs.
   * Keys are attribute names, values indicate desired state (true = add, false = remove).
   */
  private _pendingMarks: Record<string, boolean> | null = null;
  /** Flag to suppress clearing pendingMarks on the next selectionchange event */
  private _suppressPendingMarksClear = false;
  /** Offset of the opening ':' for emoji picker, or null when inactive */
  private emojiColonOffset: number | null = null;
  /** Offset of the opening '/' for slash command menu, or null when inactive */
  private slashCommandOffset: number | null = null;
  /** Offset of a pending first '[' for autocomplete trigger */
  private pendingBracketOffset: number | null = null;
  /** Offset of the opening '[[' for autocomplete menu, or null when inactive */
  private autoCompleteOffset: number | null = null;
  /** Offset of the '@' that triggered the agenda picker, or null when inactive */
  private agendaAtOffset: number | null = null;
  /** Detected role prefix from inline syntax like @due( or @scheduled( */
  private agendaRole: "due" | "scheduled" | "event" | undefined = undefined;
  /** Length of the prefix portion (e.g., "due(" = 4) that has been typed, used to strip from query */
  private agendaPrefixLen = 0;

  constructor(
    block: Block,
    plugin: BlockTypePlugin,
    bus: EventBus<EditorEventMap>,
  ) {
    this.block = block;
    this.blockId = block.id;
    this.plugin = plugin;
    this.bus = bus;
    this.container = document.createElement("div");
    this.container.classList.add("blx-block");
    this.container.dataset.blockId = block.id;
    this.container.dataset.blockType = block.type;
    // Prevent the browser's built-in scroll anchoring from selecting this
    // element as an anchor. BlockViewport does its own scroll compensation
    // when mounting/unmounting content, and browser anchoring would
    // double-compensate, causing a reverse stutter.
    this.container.style.overflowAnchor = "none";
  }

  get contentEditable(): HTMLElement | null {
    return this._contentEditable;
  }

  get mounted(): boolean {
    return this._mounted;
  }

  /** Whether block content is currently rendered into the container */
  get contentRendered(): boolean {
    return this._contentRendered;
  }

  /** Mount this block — render into container and attach event listeners */
  mount(parent: HTMLElement, before?: HTMLElement | null): void {
    if (this._mounted) return;
    this.mountContainer(parent, before);
    this.mountContent();
  }

  /**
   * Insert the container element into the DOM without rendering content.
   * Used by the viewport system to place all block containers for scroll
   * position stability while deferring expensive content rendering.
   */
  mountContainer(parent: HTMLElement | DocumentFragment, before?: HTMLElement | null): void {
    if (this._mounted) return;

    if (before) {
      parent.insertBefore(this.container, before);
    } else {
      parent.appendChild(this.container);
    }

    this._mounted = true;
  }

  /**
   * Render content into an already-mounted container and attach event
   * listeners. If the block was previously ejected (content hidden but
   * still in the DOM), restores it without re-rendering.
   */
  mountContent(): void {
    if (!this._mounted) return;

    // Fast path: block was ejected — just restore visibility + listeners
    if (this._contentRendered && !this._listenersAttached) {
      this.restoreContent();
      return;
    }

    if (this._contentRendered) return;

    this._contentEditable = this.plugin.render(
      this.container,
      this.block.content,
      this.block.metadata,
    );

    this._contentRendered = true;
    // Don't clear minHeight here — the viewport manages it after scroll
    // compensation to avoid layout shift during first-mount batches.
    this.attachListeners();
    this._listenersAttached = true;
    this.applyIndentation();
  }

  /**
   * Eject block content: detach listeners and hide rendering via CSS.
   * The DOM stays intact so the container height is perfectly preserved —
   * no layout shift, no scroll compensation needed.
   */
  ejectContent(preReadHeight?: number): void {
    if (!this._contentRendered || !this._listenersAttached) return;
    // Capture real height before ejecting — content-visibility: hidden
    // collapses to 0 without an explicit height (contain-intrinsic-size
    // auto only remembers size for content-visibility: auto, not hidden).
    const h = preReadHeight ?? this.container.offsetHeight;
    this.container.style.height = `${h}px`;
    this.detachListeners();
    this._listenersAttached = false;
    this.container.classList.add("blx-block-ejected");
  }

  /**
   * Restore a previously ejected block: re-attach listeners and show content.
   * Since the DOM was never cleared, this is a zero-cost operation with no
   * layout shift.
   */
  restoreContent(): void {
    if (!this._contentRendered || this._listenersAttached) return;
    this.container.classList.remove("blx-block-ejected");
    this.container.style.height = "";
    this.attachListeners();
    this._listenersAttached = true;
  }

  /**
   * Remove rendered content and event listeners but keep the container
   * in the DOM. Saves the current height as minHeight for scroll stability.
   * The block data model is preserved — only the DOM representation is removed.
   *
   * Used for full cleanup (block deletion, deep eviction). For normal
   * viewport cycling, prefer ejectContent/restoreContent which preserve
   * the DOM and avoid layout shifts.
   *
   * @param preReadHeight — If provided, skip the offsetHeight read and use
   *   this value instead. This avoids forced layout when the caller has
   *   already batched height reads (e.g. BlockViewport.handleIntersection).
   */
  unmountContent(preReadHeight?: number): void {
    if (!this._contentRendered) return;

    // Save current height to prevent scroll jumps
    const height = preReadHeight ?? this.container.offsetHeight;
    this.detachListeners();
    this._listenersAttached = false;
    this.container.classList.remove("blx-block-ejected");
    this.container.innerHTML = "";
    this.container.style.minHeight = height > 0 ? `${height}px` : "";
    this._contentRendered = false;
    this._contentEditable = null;
  }

  /** Apply a transaction — updates the model and re-renders */
  applyTransaction(tx: Transaction): void {
    const previousContent = this.block.content;
    const previousMetadata = { ...this.block.metadata };
    const previousCursorOffset = this.getCursorOffset() ?? 0;
    const result = tx.apply(this.block.content, this.block.metadata);
    this.block = {
      ...this.block,
      content: result.content,
      metadata: result.metadata,
    };
    this.renderContent();
    this.bus.emit("block:contentChanged", {
      blockId: this.blockId,
      content: this.block.content,
      metadata: this.block.metadata,
      previousContent,
      previousMetadata,
      previousCursorOffset,
    });

    // Defer caret visibility checks so we don't force another synchronous
    // layout read in the same cycle as DOM reconciliation + selection restore.
    this.scheduleScrollCaretIntoView();
  }

  /** Get current block data (read-only snapshot) */
  getBlock(): Block {
    return { ...this.block };
  }

  /** Update the block data directly (used by editor for split/merge/type-change) */
  updateBlock(updates: Partial<Pick<Block, "content" | "metadata" | "type">>): void {
    this.block = { ...this.block, ...updates };
    if (updates.type && updates.type !== this.container.dataset.blockType) {
      this.container.dataset.blockType = updates.type;
    }
  }

  /** Re-render with a new plugin (after type change) */
  setPlugin(plugin: BlockTypePlugin): void {
    this.plugin = plugin;
    if (!this._contentRendered) return;
    this.detachListeners();
    this._contentEditable = this.plugin.render(
      this.container,
      this.block.content,
      this.block.metadata,
    );
    this.attachListeners();
    this.applyIndentation();
  }

  /**
   * Re-render block content with cursor preservation.
   * Used by remote sync (AutomergeSync) to update content without losing
   * the user's cursor position or triggering spurious MutationObserver events.
   */
  rerender(): void {
    this.renderContent();
  }

  /** Ensure the contenteditable is visible (e.g. mermaid blocks hide their editor). */
  private ensureEditable(): void {
    if (this.block.type === "mermaid" && this._contentEditable) {
      const wrapper = this._contentEditable.closest(".blx-mermaid");
      if (wrapper) wrapper.classList.add("blx-mermaid--editing");
    }
  }

  focus(offset?: number): void {
    if (!this._contentEditable) return;
    this.ensureEditable();
    this._contentEditable.focus();

    if (offset !== undefined) {
      this.setCursorOffset(offset);
    }
  }

  /** Returns the bounding rect of the current caret, or null if layout unavailable (jsdom). */
  getCaretRect(): DOMRect | null {
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0) return null;
    try {
      const range = sel.getRangeAt(0).cloneRange();
      range.collapse(true);
      const rect = range.getBoundingClientRect();
      // jsdom returns all-zero rects or may not support this
      if (rect.width === 0 && rect.height === 0 && rect.top === 0 && rect.left === 0) {
        return null;
      }
      // Empty contenteditable: range has no height but the element does — use element rect
      // for top/height so goalX (left) is still preserved for X-affinity tracking
      if (rect.height === 0 && this._contentEditable) {
        const elRect = this._contentEditable.getBoundingClientRect();
        if (elRect.height > 0) {
          return new DOMRect(rect.left || elRect.left, elRect.top, 0, elRect.height);
        }
      }
      return rect;
    } catch {
      return null;
    }
  }

  /** Is the caret on the first visual line of this block? Returns true when layout is unavailable. */
  isCaretOnFirstLine(): boolean {
    if (!this._contentEditable) return true;
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0) return true;

    // For pre-formatted blocks (code, mermaid), lines are \n-delimited —
    // use character offsets which are reliable even on empty lines where
    // getBoundingClientRect returns zero-height rects.
    if (this.block.type === "code" || this.block.type === "mermaid") {
      const offset = this.getCursorOffset() ?? 0;
      const textBefore = this.block.content.text.slice(0, offset);
      return !textBefore.includes("\n");
    }

    try {
      const caretRange = sel.getRangeAt(0).cloneRange();
      caretRange.collapse(true);
      const caretRect = caretRange.getBoundingClientRect();

      // Find the first text node for a reliable rect
      const walker = document.createTreeWalker(this._contentEditable, NodeFilter.SHOW_TEXT);
      const firstTextNode = walker.nextNode();
      if (!firstTextNode) return true;

      const startRange = document.createRange();
      startRange.setStart(firstTextNode, 0);
      startRange.collapse(true);
      const startRect = startRange.getBoundingClientRect();

      // Layout unavailable (zero rects) → treat as first line
      if (caretRect.height === 0 && startRect.height === 0) return true;

      // Same visual line if tops are close (within 2px tolerance for subpixel)
      return Math.abs(caretRect.top - startRect.top) < 2;
    } catch {
      // getBoundingClientRect not available (jsdom) → treat as first line
      return true;
    }
  }

  /** Is the caret on the last visual line of this block? Returns true when layout is unavailable. */
  isCaretOnLastLine(): boolean {
    if (!this._contentEditable) return true;
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0) return true;

    // For pre-formatted blocks (code, mermaid), lines are \n-delimited —
    // use character offsets which are reliable even on empty lines where
    // getBoundingClientRect returns zero-height rects.
    if (this.block.type === "code" || this.block.type === "mermaid") {
      const offset = this.getCursorOffset() ?? 0;
      const textAfter = this.block.content.text.slice(offset);
      return !textAfter.includes("\n");
    }

    try {
      const caretRange = sel.getRangeAt(0).cloneRange();
      // Collapse to END (false) so we check the focus/end of an extended selection,
      // not the anchor/start. This matters for Shift+Down extending text selection.
      caretRange.collapse(false);
      const caretRect = caretRange.getBoundingClientRect();

      // Find the last text node for a reliable rect
      const walker = document.createTreeWalker(this._contentEditable, NodeFilter.SHOW_TEXT);
      let lastTextNode: Node | null = null;
      let node: Node | null;
      while ((node = walker.nextNode())) lastTextNode = node;
      if (!lastTextNode) return true;

      const endRange = document.createRange();
      endRange.setStart(lastTextNode, lastTextNode.textContent?.length ?? 0);
      endRange.collapse(true);
      const endRect = endRange.getBoundingClientRect();

      // Layout unavailable (zero rects) → treat as last line
      if (caretRect.height === 0 && endRect.height === 0) return true;

      return Math.abs(caretRect.top - endRect.top) < 2;
    } catch {
      // getBoundingClientRect not available (jsdom) → treat as last line
      return true;
    }
  }

  /** Focus this block and position cursor at horizontal X on the first or last line. */
  focusAtX(x: number, line: "first" | "last"): void {
    if (!this._contentEditable) return;
    this.ensureEditable();
    this._contentEditable.focus();

    // Try caretRangeFromPoint if available
    if (typeof document.caretRangeFromPoint === "function") {
      // Find the actual Y of the target text line by positioning a range
      // at the first or last text node and reading its rect center.
      const y = this.getLineY(line);
      if (y !== null) {
        const range = document.caretRangeFromPoint(x, y);
        if (range && this._contentEditable.contains(range.startContainer)) {
          const sel = window.getSelection();
          if (sel) {
            sel.removeAllRanges();
            sel.addRange(range);
            return;
          }
        }
      }
    }

    // Fallback: position at start or end
    this.setCursorOffset(line === "first" ? 0 : this.block.content.length);
  }

  /**
   * Focus this block and position cursor at the character nearest to (x, y).
   * Uses caretRangeFromPoint with the raw click coordinates; if the point
   * falls outside the text lines it clamps to the nearest (first/last) line.
   * If the click is outside the contenteditable's horizontal bounds, x is
   * clamped inside so caretRangeFromPoint returns the nearest line edge rather
   * than falling through to an offset-0 fallback.
   */
  focusAtPoint(x: number, y: number): void {
    if (!this._contentEditable) return;
    this.ensureEditable();
    this._contentEditable.focus();

    if (typeof document.caretRangeFromPoint === "function") {
      const ceRect = this._contentEditable.getBoundingClientRect();
      const style = getComputedStyle(this._contentEditable);
      const paddingTop = parseFloat(style.paddingTop) || 0;
      const paddingBottom = parseFloat(style.paddingBottom) || 0;

      // Clamp x to within the contenteditable's horizontal bounds so that
      // left/right gutter clicks map to the start/end of the nearest line.
      const clampedX = Math.max(ceRect.left + 1, Math.min(x, ceRect.right - 1));

      // Only use the raw y when it is within the text content area (not in the
      // top/bottom padding). In the padding there is no text at that y, so
      // caretRangeFromPoint snaps to offset 0 regardless of x.
      const yInTextArea = y >= ceRect.top + paddingTop && y <= ceRect.bottom - paddingBottom;
      if (yInTextArea) {
        const range = document.caretRangeFromPoint(clampedX, y);
        if (range && this._contentEditable.contains(range.startContainer)) {
          const sel = window.getSelection();
          if (sel) {
            sel.removeAllRanges();
            sel.addRange(range);
            return;
          }
        }
      }

      // y is in the padding or outside the contenteditable — clamp to the
      // nearest line's actual y so caretRangeFromPoint can use x correctly.
      const line: "first" | "last" = y < ceRect.top + ceRect.height / 2 ? "first" : "last";
      const lineY = this.getLineY(line);
      if (lineY !== null) {
        const clamped = document.caretRangeFromPoint(clampedX, lineY);
        if (clamped && this._contentEditable.contains(clamped.startContainer)) {
          const sel = window.getSelection();
          if (sel) {
            sel.removeAllRanges();
            sel.addRange(clamped);
            return;
          }
        }
      }
    }

    // Final fallback: start or end based on x position within the contenteditable.
    const ceRect = this._contentEditable.getBoundingClientRect();
    const atEnd = x >= ceRect.left + ceRect.width / 2;
    this.setCursorOffset(atEnd ? this.block.content.length : 0);
  }

  /** Get the vertical center of the first or last text line in this block, or null. */
  private getLineY(line: "first" | "last"): number | null {
    if (!this._contentEditable) return null;
    try {
      const walker = document.createTreeWalker(this._contentEditable, NodeFilter.SHOW_TEXT);
      let textNode: Node | null = null;
      if (line === "first") {
        textNode = walker.nextNode();
      } else {
        let node: Node | null;
        while ((node = walker.nextNode())) textNode = node;
      }
      if (!textNode) return null;

      const range = document.createRange();
      if (line === "first") {
        range.setStart(textNode, 0);
      } else {
        range.setStart(textNode, textNode.textContent?.length ?? 0);
      }
      range.collapse(true);
      const rect = range.getBoundingClientRect();
      if (rect.height === 0) return null;
      return rect.top + rect.height / 2;
    } catch {
      return null;
    }
  }

  /**
   * Wrap characters [start, end) in a <mark> element with the given CSS class.
   * Handles ranges that span across multiple inline elements (bold, italic, etc.)
   * by wrapping each text node portion separately.
   * Must suppress MutationObserver to avoid treating marks as user edits.
   */
  highlightRange(start: number, end: number, className: string): void {
    if (!this._contentEditable || !this._contentRendered) return;
    if (start >= end) return;

    this.suppressObserver = true;
    try {
      // Collect text nodes and their character offsets
      const walker = document.createTreeWalker(
        this._contentEditable,
        NodeFilter.SHOW_TEXT,
      );
      const textNodes: { node: Text; start: number; end: number }[] = [];
      let pos = 0;
      let node = walker.nextNode() as Text | null;
      while (node) {
        const len = node.textContent?.length ?? 0;
        textNodes.push({ node, start: pos, end: pos + len });
        pos += len;
        node = walker.nextNode() as Text | null;
      }

      // Find text nodes that overlap with [start, end)
      for (const tn of textNodes) {
        const overlapStart = Math.max(start, tn.start);
        const overlapEnd = Math.min(end, tn.end);
        if (overlapStart >= overlapEnd) continue;

        const localStart = overlapStart - tn.start;
        const localEnd = overlapEnd - tn.start;
        const textNode = tn.node;

        // Split the text node to isolate the match portion
        const mark = document.createElement("mark");
        mark.className = className;

        if (localEnd < (textNode.textContent?.length ?? 0)) {
          textNode.splitText(localEnd);
        }
        const matchNode = localStart > 0 ? textNode.splitText(localStart) : textNode;
        matchNode.parentNode!.insertBefore(mark, matchNode);
        mark.appendChild(matchNode);
      }
    } finally {
      this.suppressObserver = false;
    }
  }

  /**
   * Remove all <mark> elements with the given CSS class, restoring the original
   * text nodes. Normalizes the parent to merge adjacent text nodes.
   */
  clearHighlights(className: string): void {
    if (!this._contentEditable) return;

    this.suppressObserver = true;
    try {
      const marks = this._contentEditable.querySelectorAll(`mark.${className}`);
      for (const mark of marks) {
        const parent = mark.parentNode;
        while (mark.firstChild) {
          parent!.insertBefore(mark.firstChild, mark);
        }
        parent!.removeChild(mark);
        parent!.normalize();
      }
    } finally {
      this.suppressObserver = false;
    }
  }

  destroy(): void {
    if (!this._mounted) return;
    if (this.scrollCaretRaf !== null) {
      cancelAnimationFrame(this.scrollCaretRaf);
      this.scrollCaretRaf = null;
    }
    if (this._contentRendered) {
      if (this._listenersAttached) {
        this.detachListeners();
        this._listenersAttached = false;
      }
      this._contentRendered = false;
    }
    this.container.classList.remove("blx-block-ejected");
    this.container.remove();
    this._mounted = false;
    this._contentEditable = null;
  }

  /** Scroll the current caret position into view if needed */
  private scrollCaretIntoView(): void {
    if (!this._contentEditable) return;

    try {
      const sel = window.getSelection();
      if (!sel || sel.rangeCount === 0) return;

      const range = sel.getRangeAt(0);
      if (!this._contentEditable.contains(range.startContainer)) return;

      const rect = range.getBoundingClientRect();
      if (rect.height === 0) return;

      // Check if caret is visible in the visible viewport.
      // Use visualViewport.height when available so the check accounts for
      // the on-screen keyboard on mobile (window.innerHeight stays at the
      // layout viewport height and does not shrink when the keyboard opens).
      const viewportHeight = window.visualViewport?.height ?? window.innerHeight;
      const isAboveViewport = rect.top < 0;
      const isBelowViewport = rect.bottom > viewportHeight;

      if (isAboveViewport || isBelowViewport) {
        // Use scrollIntoView with smooth behavior for better UX
        const target = range.startContainer.nodeType === Node.TEXT_NODE
          ? range.startContainer.parentElement
          : range.startContainer as HTMLElement;

        if (target) {
          target.scrollIntoView({
            behavior: "smooth",
            block: "nearest",
            inline: "nearest"
          });
        }
      }
    } catch {
      // Ignore errors in environments without full DOM support
    }
  }

  // ── Private ─────────────────────────────────────────────────────

  private renderContent(): void {
    // Skip DOM rendering if content is not mounted (model is still updated)
    if (!this._contentRendered) return;

    // Non-text blocks (image, youtube, hr): re-render from the plugin,
    // but skip if focus is inside the container (e.g. image caption editing)
    // since the DOM already reflects the user's input.
    if (!this.plugin.hasTextContent) {
      if (!this.container.contains(document.activeElement)) {
        this.plugin.render(this.container, this.block.content, this.block.metadata);
      }
      return;
    }
    if (!this._contentEditable) return;

    // Save cursor position and focus state BEFORE update (innerHTML may blur)
    const cursorOffset = this.getCursorOffset();
    const hadFocus =
      document.activeElement === this._contentEditable ||
      this._contentEditable.contains(document.activeElement);

    this.suppressObserver = true;
    if (this.plugin.update) {
      this.plugin.update(
        this.container,
        this._contentEditable,
        this.block.content,
        this.block.metadata,
      );
      // update might replace the contentEditable (e.g., heading level change)
      const newCE = this.container.querySelector<HTMLElement>('[contenteditable="true"]');
      if (newCE && newCE !== this._contentEditable) {
        this.detachListeners();
        this._contentEditable = newCE;
        this.attachListeners();
      }
    } else {
      this._contentEditable = this.plugin.render(
        this.container,
        this.block.content,
        this.block.metadata,
      );
    }
    this.suppressObserver = false;

    this.applyIndentation();

    // Restore cursor position (use saved hadFocus since innerHTML may have blurred)
    if (cursorOffset !== null && hadFocus) {
      if (document.activeElement !== this._contentEditable) {
        this._contentEditable?.focus();
      }
      this.setCursorOffset(cursorOffset);
    }
  }

  private scheduleScrollCaretIntoView(): void {
    if (this.scrollCaretRaf !== null) {
      cancelAnimationFrame(this.scrollCaretRaf);
    }
    this.scrollCaretRaf = requestAnimationFrame(() => {
      this.scrollCaretRaf = null;
      this.scrollCaretIntoView();
    });
  }

  private attachListeners(): void {
    if (!this._contentEditable) return;

    this._contentEditable.addEventListener("beforeinput", this.handleBeforeInput);
    this._contentEditable.addEventListener("keydown", this.handleKeyDown);
    this._contentEditable.addEventListener("paste", this.handlePaste);
    this._contentEditable.addEventListener("focus", this.handleFocus);
    this._contentEditable.addEventListener("blur", this.handleBlur);
    this.container.addEventListener("blx:codeLanguageChange", this.handleCodeLanguageChange as EventListener);
    this.container.addEventListener("blx:checklistToggle", this.handleChecklistToggle as EventListener);
    this.container.addEventListener("blx:headingTaskToggle", this.handleHeadingTaskToggle as EventListener);
    this.container.addEventListener("blx:agendaEdit", this.handleAgendaEdit as EventListener);

    // MutationObserver is attached lazily on focus and disconnected on blur
    // to avoid thousands of observers watching the DOM in large documents.
  }

  private detachListeners(): void {
    if (this._contentEditable) {
      this._contentEditable.removeEventListener("beforeinput", this.handleBeforeInput);
      this._contentEditable.removeEventListener("keydown", this.handleKeyDown);
      this._contentEditable.removeEventListener("paste", this.handlePaste);
      this._contentEditable.removeEventListener("focus", this.handleFocus);
      this._contentEditable.removeEventListener("blur", this.handleBlur);
    }
    this.container.removeEventListener("blx:codeLanguageChange", this.handleCodeLanguageChange as EventListener);
    this.container.removeEventListener("blx:checklistToggle", this.handleChecklistToggle as EventListener);
    this.container.removeEventListener("blx:headingTaskToggle", this.handleHeadingTaskToggle as EventListener);
    this.container.removeEventListener("blx:agendaEdit", this.handleAgendaEdit as EventListener);
    this.disconnectObserver();
  }

  /** Connect the MutationObserver to the contentEditable element */
  private connectObserver(): void {
    if (this.observer || !this._contentEditable) return;
    this.observer = new MutationObserver(this.handleMutation);
    this.observer.observe(this._contentEditable, {
      childList: true,
      characterData: true,
      subtree: true,
    });
  }

  /** Disconnect the MutationObserver */
  private disconnectObserver(): void {
    if (this.observer) {
      this.observer.disconnect();
      this.observer = null;
    }
  }

  private handleBeforeInput = (e: InputEvent): void => {
    // Let IME composition through — we handle it via MutationObserver.
    // Exception: block-boundary deletions (merge) are structural operations
    // that MutationObserver can't handle, so we intercept them even during
    // composition. This is critical for mobile virtual keyboards that wrap
    // all input (including backspace) in composition mode.
    if (e.isComposing) {
      const inputType = e.inputType;
      // Block-boundary deletions → merge (MutationObserver can't handle cross-block ops)
      if (inputType === "deleteContentBackward" || inputType === "deleteContentForward") {
        const sel = window.getSelection();
        if (sel?.isCollapsed) {
          const offset = this.getCursorOffset() ?? 0;
          if (inputType === "deleteContentBackward" && offset === 0) {
            e.preventDefault();
            this.bus.emit("block:merge", {
              blockId: this.blockId,
              direction: "backward",
            });
            return;
          }
          if (inputType === "deleteContentForward" && offset >= this.block.content.length) {
            e.preventDefault();
            this.bus.emit("block:merge", {
              blockId: this.blockId,
              direction: "forward",
            });
            return;
          }
        }
      }
      // Enter → split (some mobile keyboards fire insertParagraph during composition)
      if (inputType === "insertParagraph") {
        e.preventDefault();
        const offset = this.getCursorOffset() ?? this.block.content.length;
        this.bus.emit("block:split", { blockId: this.blockId, offset });
        return;
      }
      return;
    }

    const inputType = e.inputType;

    // Clear stored attributes on any non-insertText action
    if (inputType !== "insertText") {
      this.nextInsertAttrs = null;
      this._pendingMarks = null;
    }

    if (inputType === "insertText" && e.data) {
      e.preventDefault();

      // If there's a selection, delete it first (type-over-selection)
      const { start: selStart, end: selEnd } = this.getSelectionRange();
      if (selStart !== selEnd) {
        const delTx = new Transaction(this.blockId).deleteRange(selStart, selEnd);
        this.applyTransaction(delTx);
        this.setCursorOffset(selStart);
      }

      const offset = this.getCursorOffset() ?? this.block.content.length;
      const text = this.block.content.text;
      const char = e.data;

      // Consume one-shot attribute override (set by inline shortcuts)
      const storedAttrs = this.nextInsertAttrs;
      this.nextInsertAttrs = null;

      // 0. Slash command menu: "/" on any empty block
      if (
        this.block.content.isEmpty() &&
        char === "/" &&
        this.slashCommandOffset === null
      ) {
        // Insert the "/" so the user can see it and type a filter query
        const attrs2 = storedAttrs as Record<string, string | number | boolean> | undefined;
        const tx2 = new Transaction(this.blockId).insertText(offset, char, attrs2 ?? undefined);
        this.applyTransaction(tx2);
        this.setCursorOffset(offset + char.length);
        this.slashCommandOffset = offset;
        this.bus.emit("block:slashMenu", {
          blockId: this.blockId,
          query: "",
          slashOffset: offset,
        });
        return;
      }

      // 0b. Slash menu filter-as-you-type: active slash search
      if (this.slashCommandOffset !== null) {
        if (char === " ") {
          // Space cancels the slash menu; let the space be inserted normally below
          this.slashCommandOffset = null;
          this.bus.emit("block:slashClose", { blockId: this.blockId });
          // Fall through to default insertText
        } else {
          // Insert the char, then emit updated query
          const attrs2 = storedAttrs as Record<string, string | number | boolean> | undefined;
          const tx2 = new Transaction(this.blockId).insertText(offset, char, attrs2 ?? undefined);
          this.applyTransaction(tx2);
          this.setCursorOffset(offset + char.length);
          const newText = this.block.content.text;
          const query = newText.slice(this.slashCommandOffset + 1, offset + char.length);
          this.bus.emit("block:slashMenu", {
            blockId: this.blockId,
            query,
            slashOffset: this.slashCommandOffset,
          });
          return;
        }
      }

      // 1. Block shortcuts (paragraph blocks only)
      if (this.block.type === "paragraph") {
        // Immediate-completion patterns (e.g. --- → HR)
        const immediateMatch = detectImmediateBlockShortcut(text, offset, char);
        if (immediateMatch) {
          const remaining = this.block.content.slice(offset, this.block.content.length);
          const tx = new Transaction(this.blockId).replaceContent(remaining);
          this.applyTransaction(tx);
          this.bus.emit("block:convertType", {
            blockId: this.blockId,
            newType: immediateMatch.newType,
            metadata: immediateMatch.metadata,
          });
          return;
        }

        const blockMatch = detectBlockShortcut(text, offset, char);
        if (blockMatch) {
          const remaining = this.block.content.slice(offset, this.block.content.length);
          const tx = new Transaction(this.blockId).replaceContent(remaining);
          this.applyTransaction(tx);
          this.bus.emit("block:convertType", {
            blockId: this.blockId,
            newType: blockMatch.newType,
            metadata: blockMatch.metadata,
          });
          return;
        }
      }

      // 1b. Task shortcut in heading blocks: typing "[] " at start adds taskStatus
      if (
        this.block.type === "heading" &&
        !this.block.metadata.taskStatus &&
        char === " " &&
        offset === 2 &&
        text.startsWith("[]")
      ) {
        // Remove the "[]" prefix, keep the rest of the heading content
        const remaining = this.block.content.slice(2, this.block.content.length);
        const tx = new Transaction(this.blockId).replaceContent(remaining);
        tx.setMetadata("taskStatus", "todo");
        this.applyTransaction(tx);
        return;
      }

      // 2. Inline shortcuts (not in code blocks)
      const inlineMatch = this.block.type !== "code" ? detectInlineShortcut(text, offset, char) : null;
      if (inlineMatch) {
        const content = this.block.content;
        const before = content.slice(0, inlineMatch.openMarkerStart);
        const middle = content
          .slice(inlineMatch.contentStart, inlineMatch.contentEnd)
          .applyAttributes(
            0,
            inlineMatch.contentEnd - inlineMatch.contentStart,
            inlineMatch.attribute,
          );
        // "after" starts from cursorOffset: for bold the first closing `*` is
        // in existingText but we skip it; for italic/code the closing marker
        // is only the char being typed. Either way, cursorOffset is correct.
        const after = content.slice(offset, content.length);
        const newContent = before.concat(middle).concat(after);
        const tx = new Transaction(this.blockId).replaceContent(newContent);
        this.applyTransaction(tx);
        this.setCursorOffset(
          inlineMatch.openMarkerStart +
            (inlineMatch.contentEnd - inlineMatch.contentStart),
        );
        // Next insert should not inherit the shortcut's formatting
        this.nextInsertAttrs = {};
        return;
      }

      // 2b. Emoticon substitutions (not in code blocks)
      if (this.block.type !== "code") {
        const emoticon = detectEmoticon(text, offset, char);
        if (emoticon) {
          // Delete the emoticon prefix already in text
          if (emoticon.start < emoticon.end) {
            const delTx = new Transaction(this.blockId).deleteRange(emoticon.start, emoticon.end);
            this.applyTransaction(delTx);
          }
          // Insert the emoji at the start position
          const attrs2 = storedAttrs as Record<string, string | number | boolean> | undefined;
          const tx2 = new Transaction(this.blockId).insertText(emoticon.start, emoticon.emoji, attrs2 ?? undefined);
          this.applyTransaction(tx2);
          this.setCursorOffset(emoticon.start + emoticon.emoji.length);
          // Close emoji picker if it was open (e.g., user typed ":" which opened picker, then ")")
          if (this.emojiColonOffset !== null) {
            this.emojiColonOffset = null;
            this.bus.emit("block:emojiClose", { blockId: this.blockId });
          }
          return;
        }
      }

      // 3. Autocomplete menu: [[ trigger and filter-as-you-type (not in code blocks)
      if (this.block.type !== "code") {
        // Active autocomplete search — filter-as-you-type
        if (this.autoCompleteOffset !== null) {
          // Closing ]] commits — don't insert second ], emit close and let editor commit
          if (char === "]") {
            const prevChar = offset > 0 ? this.block.content.text[offset - 1] : "";
            if (prevChar === "]") {
              // User typed ]], but first ] was already inserted. Remove it and close.
              // Delete the first ], then emit close (editor handles the commit)
              this.autoCompleteOffset = null;
              this.pendingBracketOffset = null;
              this.bus.emit("block:autoCompleteClose", { blockId: this.blockId });
              return;
            }
          }

          if (char === " ") {
            // Space still filters — block references can contain spaces
            const attrs2 = storedAttrs as Record<string, string | number | boolean> | undefined;
            const tx2 = new Transaction(this.blockId).insertText(offset, char, attrs2 ?? undefined);
            this.applyTransaction(tx2);
            this.setCursorOffset(offset + char.length);
            const newText = this.block.content.text;
            const query = newText.slice(this.autoCompleteOffset + 2, offset + char.length);
            this.bus.emit("block:autoCompleteMenu", {
              blockId: this.blockId,
              query,
              bracketOffset: this.autoCompleteOffset,
            });
            return;
          }

          // Insert the char, then emit updated query
          const attrs2 = storedAttrs as Record<string, string | number | boolean> | undefined;
          const tx2 = new Transaction(this.blockId).insertText(offset, char, attrs2 ?? undefined);
          this.applyTransaction(tx2);
          this.setCursorOffset(offset + char.length);
          const newText = this.block.content.text;
          const query = newText.slice(this.autoCompleteOffset + 2, offset + char.length);
          this.bus.emit("block:autoCompleteMenu", {
            blockId: this.blockId,
            query,
            bracketOffset: this.autoCompleteOffset,
          });
          return;
        }

        // Second '[' — activate autocomplete
        if (char === "[" && this.pendingBracketOffset !== null && offset === this.pendingBracketOffset + 1) {
          const attrs2 = storedAttrs as Record<string, string | number | boolean> | undefined;
          const tx2 = new Transaction(this.blockId).insertText(offset, char, attrs2 ?? undefined);
          this.applyTransaction(tx2);
          this.setCursorOffset(offset + char.length);
          this.autoCompleteOffset = this.pendingBracketOffset;
          this.pendingBracketOffset = null;
          this.bus.emit("block:autoCompleteMenu", {
            blockId: this.blockId,
            query: "",
            bracketOffset: this.autoCompleteOffset,
          });
          return;
        }

        // First '[' — set pending state
        if (char === "[" && this.autoCompleteOffset === null) {
          this.pendingBracketOffset = offset;
          // Fall through to normal insert — the '[' is inserted below
        } else {
          // Any other char clears the pending bracket
          this.pendingBracketOffset = null;
        }
      }

      // 4. Emoji picker: colon trigger and filter-as-you-type (not in code blocks)
      if (this.block.type !== "code") {
        // Closing colon with active emoji search → try to commit
        if (this.emojiColonOffset !== null && char === ":") {
          const query = text.slice(this.emojiColonOffset + 1, offset);
          const match = searchEmoji(query, 1);
          if (match.length > 0 && query.length > 0) {
            // Commit: don't insert the closing colon; emit commit event
            this.bus.emit("block:emojiCommit", {
              blockId: this.blockId,
              colonOffset: this.emojiColonOffset,
              cursorOffset: offset,
              emoji: match[0].emoji,
            });
            this.emojiColonOffset = null;
            return;
          }
          // No match — cancel emoji picker, let colon be inserted normally
          // (it may start a new emoji search below)
          this.emojiColonOffset = null;
          this.bus.emit("block:emojiClose", { blockId: this.blockId });
        }

        // Active emoji search — filter-as-you-type
        if (this.emojiColonOffset !== null && char !== ":") {
          if (char === " ") {
            // Space cancels the emoji picker
            this.emojiColonOffset = null;
            this.bus.emit("block:emojiClose", { blockId: this.blockId });
            // Fall through to insert the space normally
          } else {
            // Insert the char, then emit updated query
            const attrs2 = storedAttrs as Record<string, string | number | boolean> | undefined;
            const tx2 = new Transaction(this.blockId).insertText(offset, char, attrs2 ?? undefined);
            this.applyTransaction(tx2);
            this.setCursorOffset(offset + char.length);
            const newText = this.block.content.text;
            const query = newText.slice(this.emojiColonOffset + 1, offset + char.length);
            this.bus.emit("block:emojiSearch", {
              blockId: this.blockId,
              query,
              colonOffset: this.emojiColonOffset,
            });
            return;
          }
        }

        // Opening colon detection — start emoji search
        if (char === ":" && this.emojiColonOffset === null) {
          const charBefore = offset > 0 ? text[offset - 1] : undefined;
          if (offset === 0 || charBefore === " " || charBefore === "\n") {
            // Insert the colon normally, then start tracking
            const attrs2 = storedAttrs as Record<string, string | number | boolean> | undefined;
            const tx2 = new Transaction(this.blockId).insertText(offset, char, attrs2 ?? undefined);
            this.applyTransaction(tx2);
            this.setCursorOffset(offset + char.length);
            this.emojiColonOffset = offset;
            this.bus.emit("block:emojiSearch", {
              blockId: this.blockId,
              query: "",
              colonOffset: offset,
            });
            return;
          }
        }
      }

      // 4b. Agenda picker: "@" trigger in blocks that support agenda dates
      const agendaTypes = new Set(["heading", "checklist", "paragraph", "list"]);
      if (agendaTypes.has(this.block.type) && this.agendaAtOffset === null) {
        if (char === "@") {
          const charBefore = offset > 0 ? text[offset - 1] : undefined;
          if (offset === 0 || charBefore === " " || charBefore === "\n") {
            // Insert the "@" so user sees it, then emit open event
            const attrs2 = storedAttrs as Record<string, string | number | boolean> | undefined;
            const tx2 = new Transaction(this.blockId).insertText(offset, char, attrs2 ?? undefined);
            this.applyTransaction(tx2);
            this.setCursorOffset(offset + char.length);
            this.agendaAtOffset = offset;
            this.bus.emit("block:agendaOpen", {
              blockId: this.blockId,
              atOffset: offset,
            });
            return;
          }
        }
      }

      // 4c. Active agenda search — filter-as-you-type after "@"
      if (this.agendaAtOffset !== null) {
        // Insert the char, then emit updated query
        const attrs2 = storedAttrs as Record<string, string | number | boolean> | undefined;
        const tx2 = new Transaction(this.blockId).insertText(offset, char, attrs2 ?? undefined);
        this.applyTransaction(tx2);
        this.setCursorOffset(offset + char.length);
        const newText = this.block.content.text;
        // Full text after the "@"
        const rawAfterAt = newText.slice(this.agendaAtOffset + 1, offset + char.length);

        // Detect role prefixes: @due(, @scheduled(, @(
        const { role, query, prefixLen } = parseAgendaRolePrefix(rawAfterAt);
        this.agendaRole = role;
        this.agendaPrefixLen = prefixLen;

        // Handle closing paren: @due(next friday) → auto-confirm
        if (role && prefixLen > 0 && char === ")") {
          this.bus.emit("block:agendaAutoConfirm", {
            blockId: this.blockId,
            query,
            role,
          });
          return;
        }

        this.bus.emit("block:agendaSearch", {
          blockId: this.blockId,
          query,
          atOffset: this.agendaAtOffset,
          role,
        });
        return;
      }

      // 5. Default: insertText
      let attrs = storedAttrs as Record<string, string | number | boolean> | undefined;
      // Apply persistent pending marks (from Ctrl-B/I/U on collapsed cursor)
      if (!attrs && this._pendingMarks) {
        // Use 'left' affinity so that at position 0 (or any span boundary)
        // we don't inherit formatting from the following span.
        const inherited = this.block.content.attributesAt(offset, "left");
        const effective: Record<string, string | number | boolean> = {};
        for (const [k, v] of Object.entries(inherited)) {
          if (typeof v === "string" || typeof v === "number" || typeof v === "boolean") {
            effective[k] = v;
          }
        }
        for (const [k, v] of Object.entries(this._pendingMarks)) {
          if (v) {
            effective[k] = true;
          } else {
            delete effective[k];
          }
        }
        attrs = effective;
      }
      const tx = new Transaction(this.blockId).insertText(offset, char, attrs ?? undefined);
      this.applyTransaction(tx);
      // Suppress the selectionchange clear since we're moving cursor programmatically
      if (this._pendingMarks) this._suppressPendingMarksClear = true;
      this.setCursorOffset(offset + char.length);
    } else if (
      inputType === "deleteContentBackward" ||
      inputType === "deleteContentForward"
    ) {
      e.preventDefault();
      const offset = this.getCursorOffset() ?? 0;
      const sel = window.getSelection();
      const hasSelection = sel && !sel.isCollapsed;

      if (hasSelection) {
        const { start, end } = this.getSelectionRange();
        const tx = new Transaction(this.blockId).deleteRange(start, end);
        this.applyTransaction(tx);
        this.setCursorOffset(start);
      } else if (inputType === "deleteContentBackward") {
        if (offset === 0) {
          // Backspace at beginning — emit merge
          this.bus.emit("block:merge", {
            blockId: this.blockId,
            direction: "backward",
          });
          return;
        }
        const delStart = prevGraphemeBoundary(this.block.content.text, offset);
        const tx = new Transaction(this.blockId).deleteRange(delStart, offset);
        this.applyTransaction(tx);
        this.setCursorOffset(delStart);

        // Emoji picker: check if we backspaced past the opening colon
        if (this.emojiColonOffset !== null) {
          if (delStart <= this.emojiColonOffset) {
            this.emojiColonOffset = null;
            this.bus.emit("block:emojiClose", { blockId: this.blockId });
          } else {
            const newText = this.block.content.text;
            const query = newText.slice(this.emojiColonOffset + 1, delStart);
            this.bus.emit("block:emojiSearch", {
              blockId: this.blockId,
              query,
              colonOffset: this.emojiColonOffset,
            });
          }
        }

        // Autocomplete: check if we backspaced past the opening [[
        if (this.autoCompleteOffset !== null) {
          // Backspace past the first '[' of '[['
          if (delStart <= this.autoCompleteOffset) {
            this.autoCompleteOffset = null;
            this.bus.emit("block:autoCompleteClose", { blockId: this.blockId });
          } else {
            const newText = this.block.content.text;
            const query = newText.slice(this.autoCompleteOffset + 2, delStart);
            this.bus.emit("block:autoCompleteMenu", {
              blockId: this.blockId,
              query,
              bracketOffset: this.autoCompleteOffset,
            });
          }
        }

        // Slash menu: check if we backspaced past the opening slash
        if (this.slashCommandOffset !== null) {
          if (delStart <= this.slashCommandOffset) {
            this.slashCommandOffset = null;
            this.bus.emit("block:slashClose", { blockId: this.blockId });
          } else {
            const newText = this.block.content.text;
            const query = newText.slice(this.slashCommandOffset + 1, delStart);
            this.bus.emit("block:slashMenu", {
              blockId: this.blockId,
              query,
              slashOffset: this.slashCommandOffset,
            });
          }
        }

        // Agenda search: check if we backspaced past the opening @
        if (this.agendaAtOffset !== null) {
          if (delStart <= this.agendaAtOffset) {
            this.agendaAtOffset = null;
            this.agendaRole = undefined;
            this.agendaPrefixLen = 0;
            this.bus.emit("block:agendaClose", { blockId: this.blockId });
          } else {
            const newText = this.block.content.text;
            const rawAfterAt = newText.slice(this.agendaAtOffset + 1, delStart);
            const { role, query, prefixLen } = parseAgendaRolePrefix(rawAfterAt);
            this.agendaRole = role;
            this.agendaPrefixLen = prefixLen;
            this.bus.emit("block:agendaSearch", {
              blockId: this.blockId,
              query,
              atOffset: this.agendaAtOffset,
              role,
            });
          }
        }
      } else {
        // deleteContentForward
        if (offset >= this.block.content.length) {
          this.bus.emit("block:merge", {
            blockId: this.blockId,
            direction: "forward",
          });
          return;
        }
        const delEnd = nextGraphemeBoundary(this.block.content.text, offset);
        const tx = new Transaction(this.blockId).deleteRange(offset, delEnd);
        this.applyTransaction(tx);
        this.setCursorOffset(offset);
      }
    } else if (inputType === "insertParagraph" || inputType === "insertLineBreak") {
      e.preventDefault();
      const offset = this.getCursorOffset() ?? this.block.content.length;
      const text = this.block.content.text;

      // Block shortcuts triggered by Enter (paragraph blocks only)
      if (this.block.type === "paragraph" && offset === text.length) {
        const blockMatch = matchBlockShortcutPattern(text);
        if (blockMatch) {
          const tx = new Transaction(this.blockId).replaceContent(
            AttributedString.empty(),
          );
          this.applyTransaction(tx);
          this.bus.emit("block:convertType", {
            blockId: this.blockId,
            newType: blockMatch.newType,
            metadata: blockMatch.metadata,
          });
          return;
        }
      }

      if (this.block.type === "code" || this.block.type === "mermaid") {
        // Normal Enter: insert newline with auto-indent
        const beforeCursor = text.slice(0, offset);
        const lastNewline = beforeCursor.lastIndexOf("\n");
        const currentLine = beforeCursor.slice(lastNewline + 1);
        const indentMatch = /^(\s*)/.exec(currentLine);
        const indent = indentMatch ? indentMatch[1] : "";
        const insertion = "\n" + indent;
        const tx = new Transaction(this.blockId).insertText(offset, insertion);
        this.applyTransaction(tx);
        this.setCursorOffset(offset + insertion.length);
        return;
      }

      this.bus.emit("block:split", { blockId: this.blockId, offset });
    } else if (inputType === "insertReplacementText") {
      // Spell-check / autocorrect: the browser wants to replace a range of text.
      // We intercept this and apply it as a model edit so formatting is preserved.
      e.preventDefault();
      const replacement = e.dataTransfer?.getData("text/plain") ?? e.data ?? "";
      if (!replacement || !this._contentEditable) return;

      const targetRanges = e.getTargetRanges();
      if (targetRanges.length === 0) return;

      const target = targetRanges[0];
      // Convert DOM range to character offsets (same technique as getCursorOffset)
      const startRange = document.createRange();
      startRange.selectNodeContents(this._contentEditable);
      startRange.setEnd(target.startContainer, target.startOffset);
      const start = startRange.toString().length;

      const endRange = document.createRange();
      endRange.selectNodeContents(this._contentEditable);
      endRange.setEnd(target.endContainer, target.endOffset);
      const end = endRange.toString().length;

      const tx = new Transaction(this.blockId)
        .deleteRange(start, end)
        .insertText(start, replacement);
      this.applyTransaction(tx);
      this.setCursorOffset(start + replacement.length);
    } else if (inputType === "insertFromPaste" && e.dataTransfer) {
      e.preventDefault();
      const text = e.dataTransfer.getData("text/plain");
      if (text) {
        const offset = this.getCursorOffset() ?? this.block.content.length;
        const { start, end } = this.getSelectionRange();
        const tx = new Transaction(this.blockId);
        if (start !== end) {
          tx.deleteRange(start, end);
        }
        tx.insertText(start, text);
        this.applyTransaction(tx);
        this.setCursorOffset(start + text.length);
      }
    }
  };

  // For code/mermaid blocks, handle paste directly and stop propagation so
  // editor-level and app-level paste handlers don't convert it into blocks.
  private handlePaste = (e: ClipboardEvent): void => {
    if (this.block.type !== "code" && this.block.type !== "mermaid") return;

    const text = e.clipboardData?.getData("text/plain");
    if (!text) return;

    e.preventDefault();
    e.stopPropagation();

    const { start, end } = this.getSelectionRange();
    const tx = new Transaction(this.blockId);
    if (start !== end) {
      tx.deleteRange(start, end);
    }
    tx.insertText(start, text);
    this.applyTransaction(tx);
    this.setCursorOffset(start + text.length);
  };

  private handleKeyDown = (e: KeyboardEvent): void => {
    if (e.isComposing) return;

    // Shift+Enter: exit code/mermaid block → split to new paragraph below
    if (e.key === "Enter" && e.shiftKey && (this.block.type === "code" || this.block.type === "mermaid")) {
      e.preventDefault();
      const offset = this.getCursorOffset() ?? this.block.content.length;
      this.bus.emit("block:split", { blockId: this.blockId, offset });
      return;
    }

    // Escape: enter block-level selection mode
    if (e.key === "Escape") {
      e.preventDefault();
      // Close emoji picker / slash menu / agenda search if open before entering block select
      if (this.emojiColonOffset !== null) {
        this.emojiColonOffset = null;
        this.bus.emit("block:emojiClose", { blockId: this.blockId });
      }
      if (this.slashCommandOffset !== null) {
        this.slashCommandOffset = null;
        this.bus.emit("block:slashClose", { blockId: this.blockId });
      }
      if (this.agendaAtOffset !== null) {
        this.agendaAtOffset = null;
        this.agendaRole = undefined;
        this.agendaPrefixLen = 0;
        this.bus.emit("block:agendaClose", { blockId: this.blockId });
      }
      this.bus.emit("block:enterBlockSelect", { blockId: this.blockId });
      return;
    }

    // Alt+Arrow: block reordering
    if (e.altKey && !e.shiftKey && !e.ctrlKey && !e.metaKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
      e.preventDefault();
      this.bus.emit(e.key === "ArrowUp" ? "block:moveUp" : "block:moveDown", { blockId: this.blockId });
      return;
    }

    // Shift+Arrow: block selection when crossing block boundaries
    if (e.shiftKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
      const shouldIntercept =
        (e.key === "ArrowUp" && this.isCaretOnFirstLine()) ||
        (e.key === "ArrowDown" && this.isCaretOnLastLine());
      if (shouldIntercept) {
        e.preventDefault();
        this.bus.emit("block:selectTo", {
          blockId: this.blockId,
          direction: e.key === "ArrowUp" ? "up" : "down",
        });
      }
      // Always return for Shift+Arrow — either we intercepted, or browser handles intra-block text selection
      return;
    }

    const offset = this.getCursorOffset() ?? 0;
    const sel = window.getSelection();
    const isCollapsed = sel?.isCollapsed ?? true;

    // Shift+Left/Right: cross-block selection at boundaries
    if (e.shiftKey && e.key === "ArrowLeft" && offset === 0 && isCollapsed) {
      e.preventDefault();
      this.bus.emit("block:selectTo", {
        blockId: this.blockId,
        direction: "up",
      });
      return;
    }
    if (e.shiftKey && e.key === "ArrowRight" && offset >= this.block.content.length && isCollapsed) {
      e.preventDefault();
      this.bus.emit("block:selectTo", {
        blockId: this.blockId,
        direction: "down",
      });
      return;
    }

    // Mod+Home/End: document-level navigation
    const mod = e.metaKey || e.ctrlKey;
    if (mod && !e.altKey && (e.key === "Home" || e.key === "End")) {
      e.preventDefault();
      if (e.shiftKey) {
        this.bus.emit(e.key === "Home" ? "block:selectToDocStart" : "block:selectToDocEnd", {
          blockId: this.blockId,
        });
      } else {
        this.bus.emit(e.key === "Home" ? "block:jumpToDocStart" : "block:jumpToDocEnd", {
          blockId: this.blockId,
        });
      }
      return;
    }

    // PageUp/PageDown
    if (e.key === "PageUp" || e.key === "PageDown") {
      e.preventDefault();
      this.bus.emit(e.key === "PageUp" ? "block:pageUp" : "block:pageDown", {
        blockId: this.blockId,
      });
      return;
    }

    if (e.key === "ArrowLeft") {
      // Cancel emoji picker on cursor movement (if not consumed by picker)
      if (this.emojiColonOffset !== null) {
        this.emojiColonOffset = null;
        this.bus.emit("block:emojiClose", { blockId: this.blockId });
      }
      // Cancel slash menu on cursor movement
      if (this.slashCommandOffset !== null) {
        this.slashCommandOffset = null;
        this.bus.emit("block:slashClose", { blockId: this.blockId });
      }
      if (offset === 0 && isCollapsed) {
        e.preventDefault();
        this.bus.emit("block:focus", { blockId: this.blockId, offset: -1 });
      }
    } else if (e.key === "ArrowRight") {
      // Cancel emoji picker on cursor movement (if not consumed by picker)
      if (this.emojiColonOffset !== null) {
        this.emojiColonOffset = null;
        this.bus.emit("block:emojiClose", { blockId: this.blockId });
      }
      // Cancel slash menu on cursor movement
      if (this.slashCommandOffset !== null) {
        this.slashCommandOffset = null;
        this.bus.emit("block:slashClose", { blockId: this.blockId });
      }
      if (offset >= this.block.content.length && isCollapsed) {
        e.preventDefault();
        this.bus.emit("block:focus", { blockId: this.blockId, offset: 1 });
      }
    } else if (e.key === "ArrowUp") {
      if (isCollapsed && this.isCaretOnFirstLine()) {
        e.preventDefault();
        const rect = this.getCaretRect();
        const payload: EditorEventMap["block:focus"] = { blockId: this.blockId, offset: -1 };
        if (rect) payload.caretX = rect.left;
        this.bus.emit("block:focus", payload);
      }
      // else: not on first line, let browser handle intra-block movement
    } else if (e.key === "ArrowDown") {
      if (isCollapsed && this.isCaretOnLastLine()) {
        e.preventDefault();
        const rect = this.getCaretRect();
        const payload: EditorEventMap["block:focus"] = { blockId: this.blockId, offset: 1 };
        if (rect) payload.caretX = rect.left;
        this.bus.emit("block:focus", payload);
      }
      // else: not on last line, let browser handle intra-block movement
    } else if (e.key === "Tab") {
      e.preventDefault();
      if (this.plugin.indentable === false) {
        // Some non-indentable blocks (e.g. code, mermaid) want Tab to insert spaces
        if (this.plugin.tabInsertsSpaces) {
          const tabOffset = this.getCursorOffset() ?? this.block.content.length;
          const tx = new Transaction(this.blockId).insertText(tabOffset, "  ");
          this.applyTransaction(tx);
          this.setCursorOffset(tabOffset + 2);
        }
      } else {
        if (e.shiftKey) {
          this.bus.emit("block:outdent", { blockId: this.blockId });
        } else {
          this.bus.emit("block:indent", { blockId: this.blockId });
        }
      }
    }
  };

  private handleFocus = (): void => {
    // Lazily connect MutationObserver only when this block has focus.
    // This avoids thousands of observers in large documents — only the
    // focused block needs IME/spell-check fallback via MutationObserver.
    this.connectObserver();
  };

  private handleBlur = (): void => {
    // Disconnect the observer when the block loses focus to free resources.
    this.disconnectObserver();
    this.bus.emit("block:blur", { blockId: this.blockId });
  };

  private handleCodeLanguageChange = (e: CustomEvent<{ language: string }>): void => {
    const tx = new Transaction(this.blockId).setMetadata("language", e.detail.language);
    this.applyTransaction(tx);
  };

  private handleChecklistToggle = (e: CustomEvent<{ checked: boolean }>): void => {
    const tx = new Transaction(this.blockId).setMetadata("checked", e.detail.checked);
    this.applyTransaction(tx);

    // Emit event to notify editor of task completion (for reordering)
    this.bus.emit("block:checklistToggled", {
      blockId: this.blockId,
      checked: e.detail.checked,
    });
  };

  /** Handle click on an agenda badge/label — open date picker for editing */
  private handleAgendaEdit = (e: CustomEvent<{ role: "due" | "scheduled" | "event"; date: string }>): void => {
    this.bus.emit("block:agendaEdit", {
      blockId: this.blockId,
      role: e.detail.role,
      date: e.detail.date,
    });
  };

  private handleHeadingTaskToggle = (e: CustomEvent<{ taskStatus: string | null }>): void => {
    const tx = new Transaction(this.blockId);
    if (e.detail.taskStatus) {
      tx.setMetadata("taskStatus", e.detail.taskStatus);
    } else {
      tx.setMetadata("taskStatus", undefined);
    }
    this.applyTransaction(tx);
  };

  private handleMutation = (): void => {
    if (this.suppressObserver) return;

    // Fallback: sync DOM text back to model while preserving inline formatting.
    // We compute a prefix/suffix diff against the current model text and apply
    // deleteRange + insertAt so that spans outside the mutated region are kept.
    // This is correct for IME composition and spell-check, both of which produce
    // a single contiguous edit.
    const newText = this._contentEditable?.textContent ?? "";
    const oldText = this.block.content.text;
    if (newText === oldText) return;

    // Compute prefix length (characters shared at the start)
    let prefixLen = 0;
    const minLen = Math.min(oldText.length, newText.length);
    while (prefixLen < minLen && oldText[prefixLen] === newText[prefixLen]) {
      prefixLen++;
    }

    // Compute suffix length (characters shared at the end, after the prefix)
    let suffixLen = 0;
    while (
      suffixLen < minLen - prefixLen &&
      oldText[oldText.length - 1 - suffixLen] === newText[newText.length - 1 - suffixLen]
    ) {
      suffixLen++;
    }

    const deleteEnd = oldText.length - suffixLen;
    const inserted = newText.slice(prefixLen, newText.length - suffixLen);

    // Apply diff-and-patch: delete changed region, then insert new text at same position
    let newContent = this.block.content;
    if (prefixLen < deleteEnd) {
      newContent = newContent.deleteRange(prefixLen, deleteEnd);
    }
    if (inserted.length > 0) {
      // Insert with no explicit attributes so IME text does not inherit
      // the formatting of adjacent spans (e.g. inserting before a bold word
      // should not make the new characters bold).  The user can apply
      // formatting explicitly afterwards.
      newContent = newContent.insertAt(prefixLen, inserted, {});
    }

    this.block = { ...this.block, content: newContent };
    this.bus.emit("block:contentChanged", {
      blockId: this.blockId,
      content: this.block.content,
    });
  };

  /** Apply visual indentation based on metadata.indentLevel */
  private applyIndentation(): void {
    const level = typeof this.block.metadata.indentLevel === "number"
      ? this.block.metadata.indentLevel
      : 0;

    // Animate only when the margin is actually changing (not on initial render)
    const prevMargin = this.container.style.marginInlineStart;
    const newMargin = level > 0 ? `${level * 28}px` : "";
    if (prevMargin && prevMargin !== newMargin) {
      this.container.classList.add("blx-indent-animated");
    }

    if (level > 0) {
      this.container.style.marginInlineStart = newMargin;
      this.container.dataset.indentLevel = String(level);
    } else {
      this.container.style.marginInlineStart = "";
      delete this.container.dataset.indentLevel;
    }
  }

  /** Clear emoji picker state (called when picker is closed externally) */
  clearEmojiState(): void {
    this.emojiColonOffset = null;
  }

  /** Clear slash menu state (called when menu is closed externally) */
  clearSlashState(): void {
    this.slashCommandOffset = null;
  }

  /** Clear autocomplete state (called when menu is closed/committed externally) */
  clearAutoCompleteState(): void {
    this.autoCompleteOffset = null;
    this.pendingBracketOffset = null;
  }

  /** Clear agenda picker state (called when picker is closed externally) */
  clearAgendaState(): void {
    this.agendaAtOffset = null;
    this.agendaRole = undefined;
    this.agendaPrefixLen = 0;
  }

  /** Get the offset of the '@' that triggered the agenda picker */
  getAgendaAtOffset(): number | null {
    return this.agendaAtOffset;
  }

  /**
   * Set a one-shot attribute override for the next inserted character.
   * Pass `{}` to force no attributes (preventing inheritance from adjacent spans).
   */
  setNextInsertAttrs(attrs: Record<string, unknown>): void {
    this.nextInsertAttrs = attrs;
    // One-shot overrides supersede persistent pending marks
    this._pendingMarks = null;
  }

  /**
   * Toggle a pending mark for format shortcuts on collapsed cursor.
   * Computes the effective state (pending override or inherited) and flips it.
   * If the new desired state matches what would be inherited, the pending
   * override is removed (since inheritance already produces the right result).
   */
  togglePendingMark(attr: string, cursorOffset: number): void {
    if (!this._pendingMarks) {
      this._pendingMarks = {};
    }

    // Use 'left' affinity so that at position 0 (or any span boundary)
    // we don't see formatting from the following span as "inherited".
    const inherited = this.block.content.attributesAt(cursorOffset, "left");
    const inheritedOn = !!inherited[attr];

    // Determine current effective state
    const effectiveOn = (attr in this._pendingMarks)
      ? this._pendingMarks[attr]
      : inheritedOn;

    // Flip to the opposite
    const desired = !effectiveOn;

    if (desired === inheritedOn) {
      // No override needed — inheritance already gives the right result
      delete this._pendingMarks[attr];
      if (Object.keys(this._pendingMarks).length === 0) {
        this._pendingMarks = null;
      }
    } else {
      this._pendingMarks[attr] = desired;
    }
  }

  /** Get the current pending marks (for UI feedback), or null if none. */
  getPendingMarks(): Record<string, boolean> | null {
    return this._pendingMarks;
  }

  /** Clear all pending marks. */
  clearPendingMarks(): void {
    this._pendingMarks = null;
  }

  /**
   * Called by selectionchange handler. Clears pending marks unless the
   * clear was suppressed (e.g. because we just inserted text).
   */
  selectionDidChange(): void {
    if (this._suppressPendingMarksClear) {
      this._suppressPendingMarksClear = false;
      return;
    }
    this._pendingMarks = null;
  }

  /** Get current cursor offset within the block's text content */
  getCursorOffset(): number | null {
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0 || !this._contentEditable) return null;

    const range = sel.getRangeAt(0);
    if (!this._contentEditable.contains(range.startContainer)) return null;

    const preRange = document.createRange();
    preRange.selectNodeContents(this._contentEditable);
    preRange.setEnd(range.startContainer, range.startOffset);
    return preRange.toString().length;
  }

  /** Set cursor to a specific offset */
  private setCursorOffset(offset: number): void {
    if (!this._contentEditable) return;

    const clamped = Math.max(0, Math.min(offset, this.block.content.length));
    const sel = window.getSelection();
    if (!sel) return;

    const { node, offset: nodeOffset } = this.findTextPosition(clamped);
    if (node) {
      const range = document.createRange();

      // When at the end of a text node ending with \n (e.g. code blocks),
      // browsers render the caret at end-of-line instead of start-of-next-line.
      // If a <br> follows (used to make the trailing empty line visible),
      // position the cursor after the <br> so the caret appears on the new line.
      if (
        node.nodeType === Node.TEXT_NODE &&
        nodeOffset === (node.textContent?.length ?? 0) &&
        node.textContent?.endsWith("\n") &&
        node.nextSibling?.nodeName === "BR"
      ) {
        range.setStartAfter(node.nextSibling);
      } else {
        range.setStart(node, nodeOffset);
      }

      range.collapse(true);
      sel.removeAllRanges();
      sel.addRange(range);
    }
  }

  private getSelectionRange(): { start: number; end: number } {
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0 || !this._contentEditable) {
      return { start: 0, end: 0 };
    }

    const range = sel.getRangeAt(0);

    const startRange = document.createRange();
    startRange.selectNodeContents(this._contentEditable);
    startRange.setEnd(range.startContainer, range.startOffset);
    const start = startRange.toString().length;

    const endRange = document.createRange();
    endRange.selectNodeContents(this._contentEditable);
    endRange.setEnd(range.endContainer, range.endOffset);
    const end = endRange.toString().length;

    return { start: Math.min(start, end), end: Math.max(start, end) };
  }

  private findTextPosition(offset: number): { node: Node | null; offset: number } {
    if (!this._contentEditable) return { node: null, offset: 0 };

    const walker = document.createTreeWalker(
      this._contentEditable,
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
    const lastChild = this._contentEditable.lastChild;
    if (lastChild && lastChild.nodeType === Node.TEXT_NODE) {
      return { node: lastChild, offset: lastChild.textContent?.length ?? 0 };
    }

    return { node: this._contentEditable, offset: 0 };
  }

}

/**
 * Known role prefix patterns for inline agenda syntax.
 * Each entry maps a prefix string (after the '@') to its role.
 * The prefix must end with '(' to be detected.
 *
 * Examples:
 *   @due(next friday)      → role: "due",       query: "next friday"
 *   @scheduled(march 20)   → role: "scheduled", query: "march 20"
 *   @(tomorrow)            → role: "event",     query: "tomorrow"
 *   @tomorrow              → role: "event",     query: "tomorrow" (backward compat, no parens)
 */
const AGENDA_ROLE_PREFIXES: { prefix: string; role: "due" | "scheduled" | "event" }[] = [
  { prefix: "due(", role: "due" },
  { prefix: "scheduled(", role: "scheduled" },
  { prefix: "(", role: "event" },
];

/**
 * Parse the text after '@' to detect a role prefix.
 *
 * Returns the detected role, the cleaned query (text after the prefix),
 * and the prefix length (0 if no prefix matched).
 *
 * Detection is incremental:
 * - "d"         → no prefix yet, query is "d", role is undefined
 * - "due"       → no prefix yet, query is "due", role is undefined
 * - "due("      → prefix matched! query is "", role is "due", prefixLen is 4
 * - "due(next"  → query is "next", role is "due", prefixLen is 4
 * - "("         → prefix matched! query is "", role is "event", prefixLen is 1
 * - "(tomorrow" → query is "tomorrow", role is "event", prefixLen is 1
 */
function parseAgendaRolePrefix(textAfterAt: string): {
  role: "due" | "scheduled" | "event" | undefined;
  query: string;
  prefixLen: number;
} {
  // Check if the text starts with one of the known prefixes
  for (const { prefix, role } of AGENDA_ROLE_PREFIXES) {
    if (textAfterAt.startsWith(prefix)) {
      // Strip trailing ')' from query if present (for auto-confirm)
      const afterPrefix = textAfterAt.slice(prefix.length);
      const query = afterPrefix.endsWith(")") ? afterPrefix.slice(0, -1) : afterPrefix;
      return { role, query, prefixLen: prefix.length };
    }
  }
  // No prefix matched — default behavior (backward compat: no role, full text as query)
  return { role: undefined, query: textAfterAt, prefixLen: 0 };
}
