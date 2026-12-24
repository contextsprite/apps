/**
 * Single floating drag handle that repositions on hover.
 * Uses pointer-based drag (mousedown/mousemove/mouseup) for reordering
 * with animated gap and a ghost element.
 *
 * Supports multi-block drag when a block selection is active.
 * On touch devices, the handle appears on tap and supports touch-based dragging.
 */
import { iconHtml, GripVertical } from "../util/icons";

/**
 * Return the vertical center of a block's first line for gutter widget alignment.
 * Non-text blocks (image, youtube, hr) have contenteditable="false" on their
 * direct child — for those we use the editor's computed line-height so the
 * widgets sit near the top, matching paragraph positioning.
 */
export function firstLineCenterY(blockEl: HTMLElement, editorRoot: HTMLElement): number {
  const firstChild = blockEl.firstElementChild as HTMLElement | null;
  const isNonTextBlock = firstChild?.getAttribute("contenteditable") === "false";

  if (isNonTextBlock) {
    // Tables: center on the heading row (first <tr>)
    const headingRow = firstChild!.querySelector(".blx-table-row") as HTMLElement | null;
    if (headingRow) {
      const rowRect = headingRow.getBoundingClientRect();
      return rowRect.top + rowRect.height / 2;
    }

    // HR: center vertically
    if (firstChild!.classList.contains("blx-horizontal-rule")) {
      const rect = firstChild!.getBoundingClientRect();
      return rect.top + rect.height / 2;
    }

    const rect = firstChild!.getBoundingClientRect();
    const lineHeight = parseFloat(getComputedStyle(editorRoot).lineHeight) || 24;
    return rect.top + lineHeight;
  }

  // Text block — original logic: align to first line of contenteditable
  const contentEl = blockEl.querySelector('[contenteditable="true"]') as HTMLElement | null
    ?? firstChild;
  const contentRect = contentEl ? contentEl.getBoundingClientRect() : blockEl.getBoundingClientRect();
  const style = contentEl ? getComputedStyle(contentEl) : null;
  const lineHeight = style ? parseFloat(style.lineHeight) || contentRect.height : contentRect.height;
  const paddingTop = style ? parseFloat(style.paddingTop) || 0 : 0;
  return contentRect.top + paddingTop + Math.min(lineHeight, contentRect.height - paddingTop) / 2;
}

export class DragHandle {
  private editorRoot: HTMLElement;
  private gutterEl: HTMLElement;
  private handle: HTMLElement;
  private onMoveBlock: (blockId: string, toIndex: number) => void;
  private onMoveBlocks: ((blockIds: string[], toIndex: number) => void) | null;
  private getSelectedBlockIds: (() => string[] | null) | null;
  private onDragStart: (() => void) | null;
  private onDragEnd: (() => void) | null;
  private onDoubleTap: ((blockId: string) => void) | null;
  private isBlockDraggable: ((blockId: string) => boolean) | null;

  /** The block element the handle is currently positioned next to */
  private hoveredBlockEl: HTMLElement | null = null;
  private _menuActive = false;

  /** Drag state — single or multi block */
  private dragBlockIds: string[] = [];
  private dragFromIndices: number[] = [];
  private ghost: HTMLElement | null = null;
  private ghostOffsetY: number = 0;
  private currentDropSlot: number = -1;
  private sourceHeight: number = 0;
  /** Original midpoints cached at drag start (immune to CSS transition drift) */
  private cachedMidpoints: number[] = [];

  /** Bound handlers for document-level listeners (so we can remove them) */
  private boundDocMouseMove: ((e: MouseEvent) => void) | null = null;
  private boundDocMouseUp: ((e: MouseEvent) => void) | null = null;

  /** Bound handlers for touch-based document-level listeners */
  private boundDocTouchMove: ((e: TouchEvent) => void) | null = null;
  private boundDocTouchEnd: ((e: TouchEvent) => void) | null = null;

  /** Touch drag state: timer for long-press detection */
  private longPressTimer: ReturnType<typeof setTimeout> | null = null;
  private longPressTriggered = false;
  private touchStartY = 0;
  private touchStartX = 0;

  /** Delay in ms before a touch becomes a drag (long-press) */
  private static LONG_PRESS_DELAY = 300;
  /** Max movement in px during long-press before it's cancelled */
  private static LONG_PRESS_TOLERANCE = 8;
  /** Max interval in ms between two taps to count as double-tap */
  private static DOUBLE_TAP_DELAY = 300;
  /** Timestamp of the last quick tap on the handle (for double-tap detection) */
  private lastHandleTapTime = 0;

  /** Pending mouse drag: mousedown recorded but drag not started until mousemove */
  private pendingMouseDrag = false;
  private mouseDownX = 0;
  private mouseDownY = 0;

  constructor(
    editorRoot: HTMLElement,
    gutterEl: HTMLElement,
    onMoveBlock: (blockId: string, toIndex: number) => void,
    options?: {
      getSelectedBlockIds?: () => string[] | null;
      onMoveBlocks?: (blockIds: string[], toIndex: number) => void;
      onDragStart?: () => void;
      onDragEnd?: () => void;
      onDoubleTap?: (blockId: string) => void;
      isBlockDraggable?: (blockId: string) => boolean;
    },
  ) {
    this.editorRoot = editorRoot;
    this.gutterEl = gutterEl;
    this.onMoveBlock = onMoveBlock;
    this.getSelectedBlockIds = options?.getSelectedBlockIds ?? null;
    this.onMoveBlocks = options?.onMoveBlocks ?? null;
    this.onDragStart = options?.onDragStart ?? null;
    this.onDragEnd = options?.onDragEnd ?? null;
    this.onDoubleTap = options?.onDoubleTap ?? null;
    this.isBlockDraggable = options?.isBlockDraggable ?? null;

    // Create handle element
    this.handle = document.createElement("div");
    this.handle.classList.add("blx-drag-handle");
    this.handle.setAttribute("contenteditable", "false");
    this.handle.innerHTML = iconHtml(GripVertical, 14);
    this.gutterEl.appendChild(this.handle);

    this.attachListeners();
  }

  /** Hide the handle and clear hover state (e.g. when user starts typing) */
  hide(): void {
    if (this.dragBlockIds.length > 0) return; // don't interfere with active drag
    this.hideHandle();
    this.hoveredBlockEl = null;
  }

  /** Called by the editor when the block action menu opens — suppresses the drag handle */
  notifyMenuOpen(): void {
    this._menuActive = true;
    this.hide();
  }

  /** Called by the editor when the block action menu closes */
  notifyMenuClosed(): void {
    this._menuActive = false;
  }

  destroy(): void {
    this.editorRoot.removeEventListener("mousemove", this.handleMouseMove);
    this.editorRoot.removeEventListener("mouseleave", this.handleMouseLeave);
    this.handle.removeEventListener("mousedown", this.handleMouseDown);
    this.handle.removeEventListener("mouseleave", this.handleHandleLeave);
    this.handle.removeEventListener("dblclick", this.handleDblClick);
    // Touch listeners
    this.editorRoot.removeEventListener("touchstart", this.handleEditorTouchStart);
    this.handle.removeEventListener("touchstart", this.handleHandleTouchStart);
    this.cancelLongPress();
    this.cleanupDrag();
    this.handle.remove();
  }

  private attachListeners(): void {
    // Mouse listeners (desktop)
    this.editorRoot.addEventListener("mousemove", this.handleMouseMove);
    this.editorRoot.addEventListener("mouseleave", this.handleMouseLeave);
    this.handle.addEventListener("mousedown", this.handleMouseDown);
    this.handle.addEventListener("mouseleave", this.handleHandleLeave);
    this.handle.addEventListener("dblclick", this.handleDblClick);

    // Touch listeners (mobile)
    this.editorRoot.addEventListener("touchstart", this.handleEditorTouchStart, { passive: true });
    this.handle.addEventListener("touchstart", this.handleHandleTouchStart, { passive: false });
  }

  // ── Hover positioning ────────────────────────────────────────

  private handleMouseMove = (e: MouseEvent): void => {
    // Don't reposition during drag, pending drag, or while action menu is open
    if (this.dragBlockIds.length > 0 || this.pendingMouseDrag || this._menuActive) return;

    const target = e.target as HTMLElement;

    // If hovering over the handle itself, keep it visible at current position
    if (this.handle.contains(target)) {
      this.showHandle();
      return;
    }

    const blockEl = target.closest?.(".blx-block") as HTMLElement | null;
    if (!blockEl || !this.editorRoot.contains(blockEl)) {
      // Cursor not directly over a block (gap, left/right whitespace, etc.)
      // Fast path: already tracking a block and cursor is within its vertical range
      if (this.hoveredBlockEl) {
        const rect = this.hoveredBlockEl.getBoundingClientRect();
        if (e.clientY >= rect.top && e.clientY <= rect.bottom) return;
      }
      // Slow path: find the block at this Y position (handles whitespace approach)
      const blockAtY = this.findBlockAtY(e.clientY, e.clientX);
      if (blockAtY) {
        this.hoveredBlockEl = blockAtY;
        this.positionHandle(blockAtY);
        return;
      }
      this.hideHandle();
      this.hoveredBlockEl = null;
      return;
    }

    this.hoveredBlockEl = blockEl;
    this.positionHandle(blockEl);
  };

  private showHandle(): void {
    this.handle.style.opacity = "1";
    this.handle.style.transform = "translateX(0)";
  }

  private hideHandle(): void {
    this.handle.style.opacity = "0";
    this.handle.style.transform = "translateX(-4px)";
  }

  private findBlockAtY(clientY: number, clientX: number): HTMLElement | null {
    const blocks = this.editorRoot.querySelectorAll<HTMLElement>(".blx-block");
    for (const block of blocks) {
      const r = block.getBoundingClientRect();
      if (clientY >= r.top && clientY <= r.bottom && clientX <= r.right) return block;
    }
    return null;
  }

  private handleMouseLeave = (_e: MouseEvent): void => {
    if (this.dragBlockIds.length === 0) {
      this.hideHandle();
      this.hoveredBlockEl = null;
    }
  };

  /** Hide handle when mouse leaves it away from the editor */
  private handleHandleLeave = (e: MouseEvent): void => {
    if (this.dragBlockIds.length > 0) return;
    // If cursor is still within the editor's horizontal extent (including left
    // whitespace), let handleMouseMove take over instead of hiding immediately.
    const editorRect = this.editorRoot.getBoundingClientRect();
    if (e.clientX >= editorRect.left && e.clientX <= editorRect.right) return;
    this.hideHandle();
    this.hoveredBlockEl = null;
  };

  private positionHandle(blockEl: HTMLElement): void {
    const blockId = blockEl.dataset.blockId;
    if (blockId && this.isBlockDraggable && !this.isBlockDraggable(blockId)) {
      this.hideHandle();
      return;
    }

    const gutterRect = this.gutterEl.getBoundingClientRect();
    const firstLineCenter = firstLineCenterY(blockEl, this.editorRoot);

    this.showHandle();
    this.handle.style.top = `${firstLineCenter - gutterRect.top - this.handle.offsetHeight / 2}px`;
    this.handle.dataset.blockId = blockEl.dataset.blockId ?? "";
  }

  // ── Double-click / double-tap ────────────────────────────────

  private handleDblClick = (e: MouseEvent): void => {
    e.preventDefault();
    e.stopPropagation();
    const blockId = this.handle.dataset.blockId;
    if (blockId) this.onDoubleTap?.(blockId);
  };

  // ── Touch: show handle on block tap ─────────────────────────

  private handleEditorTouchStart = (e: TouchEvent): void => {
    // Don't reposition during drag
    if (this.dragBlockIds.length > 0) return;

    const touch = e.touches[0];
    if (!touch) return;

    const target = touch.target as HTMLElement;

    // If touching the handle itself, keep it visible
    if (this.handle.contains(target)) return;

    const blockEl = target.closest?.(".blx-block") as HTMLElement | null;
    if (!blockEl || !this.editorRoot.contains(blockEl)) {
      this.hideHandle();
      this.hoveredBlockEl = null;
      return;
    }

    this.hoveredBlockEl = blockEl;
    this.positionHandle(blockEl);
  };

  // ── Touch: drag via long-press on handle ──────────────────

  private handleHandleTouchStart = (e: TouchEvent): void => {
    const touch = e.touches[0];
    if (!touch) return;

    // Detect double-tap: if second tap arrives within DOUBLE_TAP_DELAY, fire callback
    const now = Date.now();
    if (now - this.lastHandleTapTime < DragHandle.DOUBLE_TAP_DELAY) {
      e.preventDefault();
      this.lastHandleTapTime = 0;
      const blockId = this.handle.dataset.blockId;
      if (blockId) this.onDoubleTap?.(blockId);
      return;
    }

    // Prevent default to avoid scrolling and text selection while on handle
    e.preventDefault();

    this.touchStartX = touch.clientX;
    this.touchStartY = touch.clientY;
    this.longPressTriggered = false;

    // Start long-press timer
    this.longPressTimer = setTimeout(() => {
      this.longPressTriggered = true;
      this.startDrag(this.touchStartX, this.touchStartY);

      // Haptic feedback if available
      if (navigator.vibrate) {
        navigator.vibrate(30);
      }
    }, DragHandle.LONG_PRESS_DELAY);

    // Listen for move/end to potentially cancel the long-press
    this.boundDocTouchMove = this.handleDocTouchMoveDuringLongPress.bind(this);
    this.boundDocTouchEnd = this.handleDocTouchEndDuringLongPress.bind(this);
    document.addEventListener("touchmove", this.boundDocTouchMove, { passive: false });
    document.addEventListener("touchend", this.boundDocTouchEnd, true);
    document.addEventListener("touchcancel", this.boundDocTouchEnd, true);
  };

  private handleDocTouchMoveDuringLongPress(e: TouchEvent): void {
    const touch = e.touches[0];
    if (!touch) return;

    if (!this.longPressTriggered) {
      // Long-press hasn't fired yet — check if movement exceeds tolerance
      const dx = touch.clientX - this.touchStartX;
      const dy = touch.clientY - this.touchStartY;
      if (Math.abs(dx) > DragHandle.LONG_PRESS_TOLERANCE ||
          Math.abs(dy) > DragHandle.LONG_PRESS_TOLERANCE) {
        this.cancelLongPress();
        this.cleanupLongPressListeners();
        return;
      }
      // Prevent scrolling during long-press wait
      e.preventDefault();
      return;
    }

    // Long-press was triggered — we're in drag mode
    e.preventDefault();
    this.handleDragMove(touch.clientX, touch.clientY);
  }

  private handleDocTouchEndDuringLongPress(e: TouchEvent): void {
    if (!this.longPressTriggered) {
      // Long-press didn't fire — record tap time for double-tap detection
      this.lastHandleTapTime = Date.now();
      this.cancelLongPress();
      this.cleanupLongPressListeners();
      return;
    }

    // Long-press drag completed — finalize
    this.cleanupLongPressListeners();
    this.handleDragEnd();
  }

  private cancelLongPress(): void {
    if (this.longPressTimer) {
      clearTimeout(this.longPressTimer);
      this.longPressTimer = null;
    }
    this.longPressTriggered = false;
  }

  private cleanupLongPressListeners(): void {
    if (this.boundDocTouchMove) {
      document.removeEventListener("touchmove", this.boundDocTouchMove);
      this.boundDocTouchMove = null;
    }
    if (this.boundDocTouchEnd) {
      document.removeEventListener("touchend", this.boundDocTouchEnd, true);
      document.removeEventListener("touchcancel", this.boundDocTouchEnd, true);
      this.boundDocTouchEnd = null;
    }
  }

  // ── Pointer-based drag ───────────────────────────────────────

  private handleMouseDown = (e: MouseEvent): void => {
    // Only left button
    if (e.button !== 0) return;
    e.preventDefault();

    // Record position but don't start drag yet — wait for mousemove.
    // This lets dblclick fire on clicks without movement.
    this.pendingMouseDrag = true;
    this.mouseDownX = e.clientX;
    this.mouseDownY = e.clientY;

    // Attach document-level mouse listeners (capture phase)
    this.boundDocMouseMove = this.handleDocMouseMove.bind(this);
    this.boundDocMouseUp = this.handleDocMouseUp.bind(this);
    document.addEventListener("mousemove", this.boundDocMouseMove, true);
    document.addEventListener("mouseup", this.boundDocMouseUp, true);
  };

  private handleDocMouseMove(e: MouseEvent): void {
    if (this.pendingMouseDrag) {
      // First movement after mousedown — initiate drag now
      const dx = e.clientX - this.mouseDownX;
      const dy = e.clientY - this.mouseDownY;
      if (Math.abs(dx) < 3 && Math.abs(dy) < 3) return; // ignore micro-jitter
      this.pendingMouseDrag = false;
      this.startDrag(this.mouseDownX, this.mouseDownY);
    }
    this.handleDragMove(e.clientX, e.clientY);
  }

  private handleDocMouseUp(_e: MouseEvent): void {
    if (this.pendingMouseDrag) {
      // Mouseup without movement — no drag. Clean up listeners.
      this.pendingMouseDrag = false;
      if (this.boundDocMouseMove) {
        document.removeEventListener("mousemove", this.boundDocMouseMove, true);
        this.boundDocMouseMove = null;
      }
      if (this.boundDocMouseUp) {
        document.removeEventListener("mouseup", this.boundDocMouseUp, true);
        this.boundDocMouseUp = null;
      }
      return;
    }
    this.handleDragEnd();
  }

  // ── Unified drag logic (shared by mouse and touch) ─────────

  /**
   * Begin a drag operation from the given screen coordinates.
   * Called by both mousedown and touch long-press.
   */
  private startDrag(clientX: number, clientY: number): void {
    const blockId = this.handle.dataset.blockId;
    if (!blockId) return;

    const blockEl = this.editorRoot.querySelector<HTMLElement>(
      `.blx-block[data-block-id="${blockId}"]`,
    );
    if (!blockEl) return;

    const blocks = Array.from(this.editorRoot.querySelectorAll<HTMLElement>(".blx-block"));

    // Determine which blocks to drag: if block selection is active and the
    // hovered block is part of it, drag the entire selection
    const selectedIds = this.getSelectedBlockIds?.() ?? null;
    const isPartOfSelection = selectedIds && selectedIds.includes(blockId);

    if (isPartOfSelection && selectedIds!.length > 1) {
      this.dragBlockIds = selectedIds!;
    } else {
      this.dragBlockIds = [blockId];
    }

    // Find indices of all dragged blocks
    this.dragFromIndices = this.dragBlockIds.map((id) => {
      const el = this.editorRoot.querySelector<HTMLElement>(
        `.blx-block[data-block-id="${id}"]`,
      );
      return el ? blocks.indexOf(el) : -1;
    }).filter((i) => i >= 0);

    // Use the first dragged index as the "from" anchor
    this.dragFromIndices.sort((a, b) => a - b);
    const firstDragIndex = this.dragFromIndices[0];
    this.currentDropSlot = firstDragIndex;

    // Compute combined source height from all dragged blocks
    const firstBlockRect = blocks[firstDragIndex].getBoundingClientRect();
    const lastDragIndex = this.dragFromIndices[this.dragFromIndices.length - 1];
    const lastBlockRect = blocks[lastDragIndex].getBoundingClientRect();
    this.sourceHeight = lastBlockRect.bottom - firstBlockRect.top;
    this.ghostOffsetY = clientY - firstBlockRect.top;

    // Cache original midpoints before any transforms are applied
    this.cachedMidpoints = [];
    for (let i = 0; i < blocks.length; i++) {
      const rect = blocks[i].getBoundingClientRect();
      this.cachedMidpoints.push(rect.top + rect.height / 2);
    }

    // Create ghost — for multi-block, create a container with all selected blocks
    this.ghost = document.createElement("div");
    this.ghost.classList.add("blx-drag-ghost", "blx-editor");
    // Inherit --blx-* CSS custom properties via the blx-editor class,
    // but override layout properties that would conflict with the ghost.
    this.ghost.style.padding = "0";
    this.ghost.style.minWidth = "0";
    // Copy theme attribute so dark-mode variables resolve
    const theme = this.editorRoot.getAttribute("data-blx-theme");
    if (theme) {
      this.ghost.setAttribute("data-blx-theme", theme);
    }
    this.ghost.style.width = `${firstBlockRect.width}px`;
    this.ghost.style.top = `${firstBlockRect.top}px`;
    this.ghost.style.left = `${firstBlockRect.left}px`;

    for (const dragIdx of this.dragFromIndices) {
      const clone = blocks[dragIdx].cloneNode(true) as HTMLElement;
      clone.style.transform = "";
      this.ghost.appendChild(clone);
    }

    // Add handle icon to ghost
    const ghostHandle = this.handle.cloneNode(true) as HTMLElement;
    const handleRect = this.handle.getBoundingClientRect();
    ghostHandle.style.opacity = "1";
    ghostHandle.style.left = `${handleRect.left - firstBlockRect.left}px`;
    ghostHandle.style.top = `${handleRect.top - firstBlockRect.top}px`;
    this.ghost.appendChild(ghostHandle);
    document.body.appendChild(this.ghost);

    // Hide originals (keep layout space)
    for (const dragIdx of this.dragFromIndices) {
      blocks[dragIdx].classList.add("blx-block-dragging");
    }

    // Enable transitions on all blocks
    for (const b of blocks) {
      b.classList.add("blx-block-shift");
    }

    // Hide handle during drag
    this.hideHandle();

    // Notify listeners (e.g. to hide action menu button)
    this.onDragStart?.();

    // Set grabbing cursor globally (no effect on touch, but harmless)
    document.body.style.cursor = "grabbing";
  }

  /** Update drag position from screen coordinates. */
  private handleDragMove(clientX: number, clientY: number): void {
    if (!this.ghost || this.dragBlockIds.length === 0) return;

    // Reposition ghost
    const ghostTop = clientY - this.ghostOffsetY;
    this.ghost.style.top = `${ghostTop}px`;

    // Use ghost center for predictable landing based on block bounds
    const ghostCenter = ghostTop + this.sourceHeight / 2;

    // Compute drop slot (with hysteresis to prevent jitter)
    const dropSlot = this.computeDropSlot(ghostCenter);
    if (dropSlot === this.currentDropSlot) return;
    this.currentDropSlot = dropSlot;

    // Apply transforms for animated gap
    const blocks = this.editorRoot.querySelectorAll<HTMLElement>(".blx-block");
    const isDragged = new Set(this.dragFromIndices);

    for (let i = 0; i < blocks.length; i++) {
      if (isDragged.has(i)) continue; // source blocks are hidden

      // Count how many dragged blocks are before this block's position
      const draggedBefore = this.dragFromIndices.filter((d) => d < i).length;
      // The block's "effective" position after removing dragged blocks
      const effectivePos = i - draggedBefore;

      // Where the group will land (0-based among non-dragged blocks)
      const effectiveDropSlot = dropSlot - this.dragFromIndices.filter((d) => d < dropSlot).length;

      if (effectivePos < effectiveDropSlot) {
        // Block is above the drop position — shift up by source height if needed
        const shiftUp = this.dragFromIndices.filter((d) => d < i).length;
        if (shiftUp > 0) {
          // These blocks fill the gap left by removed blocks above them
          const gapHeight = this.dragFromIndices
            .filter((d) => d < i)
            .reduce((sum, d) => {
              const rect = blocks[d].getBoundingClientRect();
              return sum + rect.height;
            }, 0);
          blocks[i].style.transform = `translateY(${-gapHeight}px)`;
        } else {
          blocks[i].style.transform = "translateY(0)";
        }
      } else {
        // Block is at or below the drop position — shift down to make room
        const gapHeight = this.sourceHeight;
        const compensation = this.dragFromIndices
          .filter((d) => d < i)
          .reduce((sum, d) => {
            const rect = blocks[d].getBoundingClientRect();
            return sum + rect.height;
          }, 0);
        blocks[i].style.transform = `translateY(${gapHeight - compensation}px)`;
      }
    }
  }

  /** Finalize the drag and apply the move. */
  private handleDragEnd(): void {
    if (this.dragBlockIds.length === 0) return;

    const dropSlot = this.currentDropSlot;
    const movedBlockIds = [...this.dragBlockIds];
    const firstFromIndex = this.dragFromIndices[0];

    // Compute effective target: account for dragged blocks being removed
    const draggedBeforeDrop = this.dragFromIndices.filter((d) => d < dropSlot).length;
    const effectiveIndex = dropSlot - draggedBeforeDrop;

    const firstEffectiveFrom = firstFromIndex - this.dragFromIndices.filter((d) => d < firstFromIndex).length;

    if (effectiveIndex !== firstEffectiveFrom) {
      if (movedBlockIds.length === 1) {
        const fromIndex = this.dragFromIndices[0];
        const singleEffective = dropSlot > fromIndex ? dropSlot - 1 : dropSlot;
        this.onMoveBlock(movedBlockIds[0], singleEffective);
      } else if (this.onMoveBlocks) {
        this.onMoveBlocks(movedBlockIds, effectiveIndex);
      }
    }

    this.cleanupDrag();

    // Keep handle visible on the first (possibly moved) block
    const blockEl = this.editorRoot.querySelector<HTMLElement>(
      `.blx-block[data-block-id="${movedBlockIds[0]}"]`,
    );
    if (blockEl) {
      this.hoveredBlockEl = blockEl;
      this.positionHandle(blockEl);
    }
  }

  /**
   * Compute drop slot (0..N) from ghost center Y using cached midpoints.
   * Hysteresis biases midpoints by THRESHOLD relative to the current slot
   * so the ghost must cross a midpoint by extra pixels before changing,
   * preventing jitter near boundaries.
   */
  private computeDropSlot(ghostCenter: number): number {
    const THRESHOLD = 8;
    let slot = this.cachedMidpoints.length;
    const isDragged = new Set(this.dragFromIndices);

    for (let i = 0; i < this.cachedMidpoints.length; i++) {
      if (isDragged.has(i)) continue;

      const midY = this.cachedMidpoints[i];

      // Hysteresis: bias midpoints to resist changes from current slot.
      const effectiveMidY = this.currentDropSlot >= 0
        ? midY + (i < this.currentDropSlot ? -THRESHOLD : THRESHOLD)
        : midY;

      if (ghostCenter < effectiveMidY) {
        slot = i;
        break;
      }
    }

    return slot;
  }

  private cleanupDrag(): void {
    // Remove ghost
    if (this.ghost) {
      this.ghost.remove();
      this.ghost = null;
    }

    // Remove dragging class from source blocks
    for (const id of this.dragBlockIds) {
      const blockEl = this.editorRoot.querySelector<HTMLElement>(
        `.blx-block[data-block-id="${id}"]`,
      );
      if (blockEl) {
        blockEl.classList.remove("blx-block-dragging");
      }
    }

    // Remove shift class and reset transforms on all blocks
    const blocks = this.editorRoot.querySelectorAll<HTMLElement>(".blx-block");
    for (const b of blocks) {
      b.classList.remove("blx-block-shift");
      b.style.transform = "";
    }

    // Remove document mouse listeners
    if (this.boundDocMouseMove) {
      document.removeEventListener("mousemove", this.boundDocMouseMove, true);
      this.boundDocMouseMove = null;
    }
    if (this.boundDocMouseUp) {
      document.removeEventListener("mouseup", this.boundDocMouseUp, true);
      this.boundDocMouseUp = null;
    }

    // Remove document touch listeners
    this.cleanupLongPressListeners();
    this.cancelLongPress();

    // Reset pending state
    this.pendingMouseDrag = false;

    // Reset cursor
    document.body.style.cursor = "";

    // Reset state
    this.dragBlockIds = [];
    this.dragFromIndices = [];
    this.currentDropSlot = -1;
    this.sourceHeight = 0;
    this.cachedMidpoints = [];
    this.hideHandle();

    // Notify listeners
    this.onDragEnd?.();
  }
}
