/**
 * Reusable floating context menu component.
 * Renders a list of selectable items with keyboard navigation,
 * mouse interaction, sections, disabled/danger states, and viewport-aware positioning.
 *
 * Used internally by SlashMenu, AutoCompleteMenu, BlockActionMenu, and table context menu.
 */

import { positionFixed } from "./position-fixed";

/** A single item in a {@link ContextMenu}. */
export interface MenuItem {
  /** Unique identifier for this item — returned in {@link ContextMenu.onSelect}. */
  id: string;
  /** Human-readable display name. */
  label: string;
  /** Optional secondary description displayed below the label. */
  description?: string;
  /**
   * Optional icon: either an HTML string or a render function.
   * Render functions receive the icon container element and may append
   * arbitrary DOM nodes (e.g. SVGs).
   */
  icon?: string | ((container: HTMLElement) => void);
  /** Group key — separator inserted between different sections */
  section?: string;
  /** When true, the item is rendered dimmed and cannot be selected. */
  disabled?: boolean;
  /** When true, the label is rendered in danger (red) color. */
  danger?: boolean;
  /** Keyboard shortcut hint displayed right-aligned, e.g. "⌫" or "Del" */
  hint?: string;
  /** Arbitrary payload passed back in onSelect */
  data?: unknown;
}

/** Construction options for {@link ContextMenu}. */
export interface ContextMenuOptions {
  /** Additional CSS class on the container (e.g. "blx-slash-menu") */
  className?: string;
  /** If set, shows empty state when items is empty */
  emptyText?: string;
  /** Arrow nav skips disabled items (default: true) */
  skipDisabled?: boolean;
  /**
   * ARIA role for the container and its items.
   * - "menu" (default): container gets role="menu", items get implicit button role
   * - "listbox": container gets role="listbox", items get role="option"
   * Used by Dropdown widget for accessible select-like behavior.
   */
  role?: "menu" | "listbox";
}

export class ContextMenu {
  /** The root DOM element of the menu. Append to the document before calling {@link show}. */
  readonly el: HTMLElement;

  private items: MenuItem[] = [];
  private selectedIndex = 0;
  private _visible = false;
  private opts: Required<Pick<ContextMenuOptions, "skipDisabled">> & ContextMenuOptions;
  /** Remembered placement so reposition() doesn't flicker */
  private placement: "above" | "below" = "below";
  /** Stored anchor rect for repositioning after content changes */
  private anchorRect: DOMRect | null = null;

  /** Called when the user selects an item (click, Enter, or Tab). */
  onSelect: ((item: MenuItem) => void) | null = null;
  /** Called when Escape is pressed while the menu is visible. */
  onClose: (() => void) | null = null;

  constructor(options?: ContextMenuOptions) {
    this.opts = {
      skipDisabled: true,
      ...options,
    };

    this.el = document.createElement("div");
    this.el.classList.add("blx-menu");
    if (this.opts.className) {
      this.el.classList.add(this.opts.className);
    }
    if (this.opts.role === "listbox") {
      this.el.setAttribute("role", "listbox");
    }
    this.el.style.display = "none";
  }

  /** Whether the menu is currently visible. */
  get visible(): boolean {
    return this._visible;
  }

  /** Whether the menu has at least one item. */
  get hasItems(): boolean {
    return this.items.length > 0;
  }

  /** The currently highlighted {@link MenuItem}, or `undefined` if empty. */
  get selectedItem(): MenuItem | undefined {
    return this.items[this.selectedIndex];
  }

  /**
   * Show the menu anchored to `anchorRect` and populate it with `items`.
   * The menu is positioned below the anchor by default and flips above if
   * it would overflow the viewport bottom.
   * @param anchorRect - Bounding rect of the element to anchor to.
   * @param items - List of items to render.
   */
  show(anchorRect: DOMRect, items: MenuItem[]): void {
    this.items = items;
    this.selectedIndex = this.findFirstEnabled(0, 1);
    this.placement = "below";
    this.anchorRect = anchorRect;
    this.renderItems();
    this.el.style.display = "block";
    this.el.style.maxHeight = ""; // reset so positionFixed can constrain
    this._visible = true;

    positionFixed(this.el, anchorRect, {
      placement: "below",
      onPlaced: (p) => { this.placement = p; },
    });
  }

  /** Hide the menu. Does not remove it from the DOM. */
  hide(): void {
    this.el.style.display = "none";
    this._visible = false;
    this.placement = "below";
    this.anchorRect = null;
  }

  /** Hide the menu and remove its element from the DOM. */
  destroy(): void {
    this.hide();
    this.el.remove();
  }

  /** Replace items and reanchor when placed above (used for filter-as-you-type) */
  setItems(items: MenuItem[]): void {
    this.items = items;
    this.selectedIndex = this.findFirstEnabled(0, 1);
    this.renderItems();

    // When placed above the caret, the menu's bottom must stay anchored.
    // Re-derive top from the new height so items don't drift away.
    if (this.placement === "above" && this.anchorRect) {
      this.reposition(this.anchorRect);
    }
  }

  /** Reposition relative to a new anchor rect (e.g. caret moved or content resized) */
  reposition(anchorRect: DOMRect): void {
    if (!this._visible) return;
    this.anchorRect = anchorRect;
    this.el.style.left = `${anchorRect.left}px`;
    if (this.placement === "above") {
      const menuHeight = this.el.getBoundingClientRect().height;
      this.el.style.top = `${anchorRect.top - menuHeight - 4}px`;
    } else {
      this.el.style.top = `${anchorRect.bottom + 4}px`;
    }
  }

  /**
   * Handle keyboard events for menu navigation.
   * @param e - The keyboard event to process.
   * @returns `true` if the event was consumed (ArrowUp, ArrowDown, Enter, Tab, Escape),
   *          `false` otherwise. When `true`, callers should stop further event processing.
   */
  handleKeyDown(e: KeyboardEvent): boolean {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (this.items.length === 0) return true;
      this.moveSelection(1);
      return true;
    }
    if (e.key === "ArrowUp") {
      e.preventDefault();
      if (this.items.length === 0) return true;
      this.moveSelection(-1);
      return true;
    }
    if (e.key === "Enter" || e.key === "Tab") {
      e.preventDefault();
      const item = this.items[this.selectedIndex];
      if (item && !item.disabled) {
        this.onSelect?.(item);
      }
      return true;
    }
    if (e.key === "Escape") {
      e.preventDefault();
      this.onClose?.();
      return true;
    }
    return false;
  }

  /**
   * Programmatically select item by index.
   * Used by Dropdown type-ahead to highlight the matching item.
   */
  selectIndex(index: number): void {
    if (index < 0 || index >= this.items.length) return;
    this.selectedIndex = index;
    this.updateSelection();
  }

  // ── Internal ──────────────────────────────────────────────

  private moveSelection(direction: 1 | -1): void {
    const next = this.findFirstEnabled(
      (this.selectedIndex + direction + this.items.length) % this.items.length,
      direction,
    );
    this.selectedIndex = next;
    this.updateSelection();
  }

  private findFirstEnabled(start: number, direction: 1 | -1): number {
    if (this.items.length === 0) return 0;
    if (!this.opts.skipDisabled) return start;
    let idx = start;
    for (let i = 0; i < this.items.length; i++) {
      if (!this.items[idx]?.disabled) return idx;
      idx = (idx + direction + this.items.length) % this.items.length;
    }
    return start; // all disabled — stay put
  }

  private renderItems(): void {
    this.el.innerHTML = "";

    if (this.items.length === 0 && this.opts.emptyText) {
      const empty = document.createElement("div");
      empty.classList.add("blx-menu-empty");
      empty.textContent = this.opts.emptyText;
      this.el.appendChild(empty);
      return;
    }

    let lastSection: string | undefined;

    this.items.forEach((item, i) => {
      // Section separator
      if (item.section && lastSection && item.section !== lastSection) {
        const sep = document.createElement("div");
        sep.classList.add("blx-menu-sep");
        this.el.appendChild(sep);
      }
      lastSection = item.section;

      const btn = document.createElement("button");
      btn.classList.add("blx-menu-item");
      if (i === this.selectedIndex) btn.classList.add("blx-menu-item-selected");
      if (item.disabled) btn.classList.add("blx-menu-item-disabled");
      if (item.danger) btn.classList.add("blx-menu-item-danger");
      btn.type = "button";
      if (this.opts.role === "listbox") {
        btn.setAttribute("role", "option");
        btn.setAttribute("aria-selected", i === this.selectedIndex ? "true" : "false");
      }

      // Icon
      if (item.icon) {
        const iconEl = document.createElement("span");
        iconEl.classList.add("blx-menu-icon");
        if (typeof item.icon === "function") {
          item.icon(iconEl);
        } else {
          iconEl.innerHTML = item.icon;
        }
        btn.appendChild(iconEl);
      }

      // Text container (label + optional description)
      const textWrap = document.createElement("div");
      textWrap.classList.add("blx-menu-text");

      const label = document.createElement("span");
      label.classList.add("blx-menu-label");
      label.textContent = item.label;
      textWrap.appendChild(label);

      if (item.description) {
        const desc = document.createElement("span");
        desc.classList.add("blx-menu-description");
        desc.textContent = item.description;
        textWrap.appendChild(desc);
      }

      btn.appendChild(textWrap);

      if (item.hint) {
        const hintEl = document.createElement("span");
        hintEl.classList.add("blx-menu-hint");
        hintEl.textContent = item.hint;
        btn.appendChild(hintEl);
      }

      // Mouse/touch interaction
      btn.addEventListener("mouseenter", () => {
        if (!item.disabled) {
          this.selectedIndex = i;
          this.updateSelection();
        }
      });

      btn.addEventListener("mousedown", (e) => {
        e.preventDefault(); // prevent blur
        if (item.disabled) return;
        this.onSelect?.(item);
      });

      btn.addEventListener("touchend", (e) => {
        e.preventDefault();
        if (item.disabled) return;
        this.onSelect?.(item);
      });

      this.el.appendChild(btn);
    });
  }

  private updateSelection(): void {
    const buttons = this.el.querySelectorAll(".blx-menu-item");
    const isListbox = this.opts.role === "listbox";
    buttons.forEach((btn, i) => {
      btn.classList.toggle("blx-menu-item-selected", i === this.selectedIndex);
      if (isListbox) {
        btn.setAttribute("aria-selected", i === this.selectedIndex ? "true" : "false");
      }
    });

    // Scroll selected item into view within the menu (without affecting ancestors)
    const selected = this.el.querySelector(".blx-menu-item-selected") as HTMLElement | null;
    if (selected) {
      const menuRect = this.el.getBoundingClientRect();
      const itemRect = selected.getBoundingClientRect();
      if (itemRect.bottom > menuRect.bottom) {
        this.el.scrollTop += itemRect.bottom - menuRect.bottom;
      } else if (itemRect.top < menuRect.top) {
        this.el.scrollTop += itemRect.top - menuRect.top;
      }
    }
  }
}
