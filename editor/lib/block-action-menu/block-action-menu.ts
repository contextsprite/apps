/**
 * Block action menu: a ⊞ trigger button that appears on hover and opens
 * a context menu of block-level actions (convert, delete, copy link, etc.).
 */

import { ContextMenu, type MenuItem } from "../ui/context-menu";
import { dismissOnClickOutside, type DismissHandle } from "../ui/dismiss";
import { firstLineCenterY } from "../drag-handle/drag-handle";
import { iconHtml, Plus } from "../util/icons";

export interface BlockActionMenuEntry {
  key: string;
  label: string;
  icon?: string | ((container: HTMLElement) => void);
  danger?: boolean;
  section?: "convert" | "action" | "task" | "danger";
  disabled?: boolean;
  /** Dynamic disabled check — called when menu opens with the target block IDs. */
  isDisabled?: (blockIds: string[]) => boolean;
  hint?: string;         // pre-computed display hint (e.g. "⌫") passed to ContextMenu
  commandName?: string;  // informational: editor command this action triggers
  onAction: (blockIds: string[]) => void;
}

export class BlockActionMenu {
  private editorRoot: HTMLElement;
  private gutterEl: HTMLElement;
  private btn: HTMLElement;
  private menu: ContextMenu;
  private getTargetBlockIds: () => string[];
  private getMenuItems: () => BlockActionMenuEntry[];

  private hoveredBlockEl: HTMLElement | null = null;
  private menuOpen = false;
  private _dragActive = false;

  /** Called when the action menu opens/closes — used by editor to hide drag handle */
  onOpen: (() => void) | null = null;
  onClose: (() => void) | null = null;

  private keyHandler: ((e: KeyboardEvent) => void) | null = null;
  private dismissHandle: DismissHandle | null = null;
  private scrollHandler: ((e: Event) => void) | null = null;
  private shouldShowForBlock: ((blockId: string) => boolean) | null = null;

  constructor(
    editorRoot: HTMLElement,
    gutterEl: HTMLElement,
    getTargetBlockIds: () => string[],
    getMenuItems: () => BlockActionMenuEntry[],
    options?: {
      shouldShowForBlock?: (blockId: string) => boolean;
    },
  ) {
    this.editorRoot = editorRoot;
    this.gutterEl = gutterEl;
    this.getTargetBlockIds = getTargetBlockIds;
    this.getMenuItems = getMenuItems;
    this.shouldShowForBlock = options?.shouldShowForBlock ?? null;

    // Create trigger button
    this.btn = document.createElement("div");
    this.btn.classList.add("blx-action-btn");
    this.btn.setAttribute("contenteditable", "false");
    this.btn.innerHTML = iconHtml(Plus, 14);
    this.gutterEl.appendChild(this.btn);

    // Create ContextMenu for the dropdown
    this.menu = new ContextMenu({ className: "blx-action-menu" });
    this.menu.onSelect = (mi: MenuItem) => {
      const entry = mi.data as BlockActionMenuEntry;
      const blockIds = this.getTargetBlockIds();
      this.closeMenu();
      entry.onAction(blockIds);
    };
    this.menu.onClose = () => this.closeMenu();

    this.attachListeners();
  }

  /** The block ID the trigger button is currently associated with */
  get hoveredBlockId(): string | null {
    return this.btn.dataset.blockId ?? null;
  }

  /** Hide the button and close menu if open (e.g. when user starts typing or dragging) */
  hide(): void {
    if (this.menuOpen) {
      this.closeMenu();
    }
    this.hideBtn();
    this.hoveredBlockEl = null;
  }

  /** Called by the editor when a block drag starts — suppresses the action button */
  notifyDragStart(): void {
    this._dragActive = true;
    this.hide();
  }

  /** Called by the editor when a block drag ends */
  notifyDragEnd(): void {
    this._dragActive = false;
  }

  destroy(): void {
    this.closeMenu();
    this.editorRoot.removeEventListener("mousemove", this.handleMouseMove);
    this.editorRoot.removeEventListener("mouseleave", this.handleMouseLeave);
    this.btn.removeEventListener("click", this.handleBtnClick);
    this.btn.removeEventListener("mouseleave", this.handleBtnLeave);
    // Touch listeners
    this.editorRoot.removeEventListener("touchstart", this.handleTouchStart);
    this.btn.removeEventListener("touchend", this.handleBtnTouchEnd);
    this.btn.remove();
    this.menu.destroy();
  }

  private attachListeners(): void {
    // Mouse (desktop)
    this.editorRoot.addEventListener("mousemove", this.handleMouseMove);
    this.editorRoot.addEventListener("mouseleave", this.handleMouseLeave);
    this.btn.addEventListener("click", this.handleBtnClick);
    this.btn.addEventListener("mouseleave", this.handleBtnLeave);

    // Touch (mobile): show the button when tapping a block
    this.editorRoot.addEventListener("touchstart", this.handleTouchStart, { passive: true });
    this.btn.addEventListener("touchend", this.handleBtnTouchEnd);
  }

  // ── Touch: show button on block tap ─────────────────────────

  private handleTouchStart = (e: TouchEvent): void => {
    if (this.menuOpen) return;

    const touch = e.touches[0];
    if (!touch) return;

    const target = touch.target as HTMLElement;

    // If touching the button itself, keep it visible
    if (this.btn.contains(target)) return;

    const blockEl = target.closest?.(".blx-block") as HTMLElement | null;
    if (!blockEl || !this.editorRoot.contains(blockEl)) {
      this.hideBtn();
      this.hoveredBlockEl = null;
      return;
    }

    this.hoveredBlockEl = blockEl;
    this.positionBtn(blockEl);
  };

  // ── Hover positioning ────────────────────────────────────────

  private handleMouseMove = (e: MouseEvent): void => {
    // Don't reposition while menu is open or a drag is in progress
    if (this.menuOpen || this._dragActive) return;

    const target = e.target as HTMLElement;

    // If hovering over the button itself, keep it visible
    if (this.btn.contains(target)) {
      this.showBtn();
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
        this.positionBtn(blockAtY);
        return;
      }
      this.hideBtn();
      this.hoveredBlockEl = null;
      return;
    }

    this.hoveredBlockEl = blockEl;
    this.positionBtn(blockEl);
  };

  private showBtn(): void {
    this.btn.style.opacity = "1";
    this.btn.style.transform = "translateX(0)";
  }

  private hideBtn(): void {
    this.btn.style.opacity = "0";
    this.btn.style.transform = "translateX(-4px)";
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
    if (this.menuOpen) return;
    this.hideBtn();
    this.hoveredBlockEl = null;
  };

  private handleBtnLeave = (e: MouseEvent): void => {
    if (this.menuOpen) return;
    // If cursor is still within the editor's horizontal extent (including left
    // whitespace outside .blx-content), let handleMouseMove take over instead
    // of hiding immediately. This supports full-width .blx-editor layouts.
    const editorRect = this.editorRoot.getBoundingClientRect();
    if (e.clientX >= editorRect.left && e.clientX <= editorRect.right) return;
    this.hideBtn();
    this.hoveredBlockEl = null;
  };

  private positionBtn(blockEl: HTMLElement): void {
    const blockId = blockEl.dataset.blockId;
    if (blockId && this.shouldShowForBlock && !this.shouldShowForBlock(blockId)) {
      this.hideBtn();
      return;
    }

    const gutterRect = this.gutterEl.getBoundingClientRect();
    const firstLineCenter = firstLineCenterY(blockEl, this.editorRoot);

    this.showBtn();
    this.btn.style.top = `${firstLineCenter - gutterRect.top - this.btn.offsetHeight / 2}px`;
    this.btn.dataset.blockId = blockEl.dataset.blockId ?? "";
  }

  // ── Menu open / close ────────────────────────────────────────

  private handleBtnClick = (e: MouseEvent): void => {
    e.preventDefault();
    e.stopPropagation();

    if (this.menuOpen) {
      this.closeMenu();
      return;
    }

    this.openMenu();
  };

  /** Touch equivalent of click for the action button */
  private handleBtnTouchEnd = (e: TouchEvent): void => {
    e.preventDefault();

    if (this.menuOpen) {
      this.closeMenu();
      return;
    }

    this.openMenu();
  };

  private openMenu(): void {
    const entries = this.getMenuItems();
    if (entries.length === 0) return;

    const menuItems = this.toMenuItems(entries);

    // Append menu el to editor root so CSS custom properties are inherited
    this.editorRoot.appendChild(this.menu.el);

    const btnRect = this.btn.getBoundingClientRect();
    this.menu.show(btnRect, menuItems);
    this.menuOpen = true;
    this.onOpen?.();

    // Close on external scroll (but not scrolling within the menu itself)
    this.scrollHandler = (e: Event) => {
      if (this.menu.el.contains(e.target as Node)) return;
      this.closeMenu();
    };
    window.addEventListener("scroll", this.scrollHandler, true);

    // Keyboard handler (capture phase)
    this.keyHandler = (e: KeyboardEvent) => {
      if (!this.menuOpen) return;
      const consumed = this.menu.handleKeyDown(e);
      if (consumed) {
        e.stopPropagation();
      }
    };
    document.addEventListener("keydown", this.keyHandler, true);

    // Close on outside click/touch (defer to avoid instant dismiss)
    this.dismissHandle = dismissOnClickOutside(
      this.menu.el,
      () => this.closeMenu(),
      { ignoreElements: [this.btn] },
    );
  }

  closeMenu(): void {
    this.menu.hide();
    this.menu.el.remove();
    this.menuOpen = false;
    this.onClose?.();

    if (this.scrollHandler) {
      window.removeEventListener("scroll", this.scrollHandler, true);
      this.scrollHandler = null;
    }
    if (this.keyHandler) {
      document.removeEventListener("keydown", this.keyHandler, true);
      this.keyHandler = null;
    }
    this.dismissHandle?.remove();
    this.dismissHandle = null;
  }

  private toMenuItems(entries: BlockActionMenuEntry[]): MenuItem[] {
    const blockIds = this.getTargetBlockIds();
    return entries.map((entry) => ({
      id: entry.key,
      label: entry.label,
      icon: entry.icon,
      danger: entry.danger,
      section: entry.section,
      disabled: entry.disabled ?? entry.isDisabled?.(blockIds) ?? false,
      hint: entry.hint,
      data: entry,
    }));
  }
}
