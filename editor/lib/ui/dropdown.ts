/**
 * Dropdown widget — a select-like component composing ContextMenu.
 *
 * Features:
 * - Keyboard navigation (Enter/Space/ArrowDown opens; ArrowUp/Down navigates; Enter selects; Escape closes)
 * - Type-ahead filtering with 500ms buffer reset
 * - ARIA: role="listbox" on menu, role="option" on items, aria-haspopup/aria-expanded on trigger
 * - Programmatic value get/set
 * - dismissOnClickOutside for click-outside handling
 */

import { ContextMenu } from "./context-menu";
import type { MenuItem } from "./context-menu";
import { dismissOnClickOutside } from "./dismiss";
import type { DismissHandle } from "./dismiss";
import { Check, iconHtml } from "../util/icons";

/** A single item in a {@link Dropdown}. */
export interface DropdownItem {
  /** Unique identifier for this item. */
  id: string;
  /** Human-readable display name shown in trigger and menu. */
  label: string;
  /** Optional secondary description shown below the label. */
  description?: string;
  /**
   * Optional icon: either an HTML string or a render function.
   * Render functions receive the icon container element.
   */
  icon?: string | ((container: HTMLElement) => void);
  /** Group key — separator inserted between different sections. */
  section?: string;
  /** When true, the item is rendered dimmed and cannot be selected. */
  disabled?: boolean;
}

/** Construction options for {@link Dropdown}. */
export interface DropdownOptions {
  /** Available items. */
  items: DropdownItem[];
  /** Called when an item is selected. */
  onSelect?: (item: DropdownItem) => void;
  /** Initially selected item id. */
  value?: string;
  /** Placeholder text when nothing selected (default: "Select..."). */
  placeholder?: string;
  /** Additional CSS class on the trigger button. */
  className?: string;
}

export class Dropdown {
  private triggerEl: HTMLButtonElement;
  private menu: ContextMenu;
  private currentItems: DropdownItem[];
  private selectedId: string | null;
  private onSelectCallback: ((item: DropdownItem) => void) | undefined;
  private placeholder: string;
  private dismissHandle: DismissHandle | null = null;
  private docKeyHandler: ((e: KeyboardEvent) => void) | null = null;

  /** Type-ahead state */
  private typeAheadBuffer = "";
  private typeAheadTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(options: DropdownOptions) {
    this.currentItems = options.items;
    this.selectedId = options.value ?? null;
    this.onSelectCallback = options.onSelect;
    this.placeholder = options.placeholder ?? "Select...";

    // Create trigger button
    this.triggerEl = document.createElement("button");
    this.triggerEl.type = "button";
    this.triggerEl.classList.add("blx-dropdown-trigger");
    if (options.className) {
      this.triggerEl.classList.add(options.className);
    }
    this.triggerEl.setAttribute("aria-haspopup", "listbox");
    this.triggerEl.setAttribute("aria-expanded", "false");
    this.updateTriggerLabel();

    // Create ContextMenu with listbox role
    this.menu = new ContextMenu({
      role: "listbox",
      className: "blx-dropdown-menu",
    });

    // Wire up ContextMenu callbacks
    this.menu.onSelect = (menuItem: MenuItem) => {
      const item = this.currentItems.find((it) => it.id === menuItem.id);
      if (!item) return;
      this.selectedId = item.id;
      this.updateTriggerLabel();
      this.close();
      this.onSelectCallback?.(item);
    };

    this.menu.onClose = () => {
      this.close();
    };
  }

  /**
   * Append trigger button and menu to the given container.
   * The menu element is appended to the nearest `.blx-editor` ancestor (for
   * CSS variable inheritance) or document.body as a fallback.
   * Call before interacting with the dropdown.
   */
  attachTo(container: HTMLElement): void {
    container.appendChild(this.triggerEl);
    // Append menu to the nearest .blx-editor ancestor so it can inherit
    // CSS custom properties (--blx-surface, --blx-text, etc.).
    // position:fixed in .blx-menu means placement is viewport-relative regardless.
    const editorRoot = container.closest(".blx-editor") as HTMLElement | null;
    (editorRoot ?? document.body).appendChild(this.menu.el);

    // Wire trigger event listeners
    this.triggerEl.addEventListener("click", this.handleTriggerClick);
    this.triggerEl.addEventListener("keydown", this.handleTriggerKeyDown);
  }

  /** Currently selected item id, or null if nothing is selected. */
  get value(): string | null {
    return this.selectedId;
  }

  /**
   * Programmatically set the selected item.
   * Updates trigger label. Does not call onSelect.
   */
  setValue(id: string): void {
    this.selectedId = id;
    this.updateTriggerLabel();
  }

  /** Open the dropdown menu. */
  open(): void {
    const rect = this.triggerEl.getBoundingClientRect();
    const checkIcon = iconHtml(Check, 14);
    const menuItems: MenuItem[] = this.currentItems.map((item) => ({
      id: item.id,
      label: item.label,
      description: item.description,
      icon: item.id === this.selectedId
        ? (container: HTMLElement) => {
            container.innerHTML = checkIcon;
            container.classList.add("blx-dropdown-check");
          }
        : item.icon ?? (() => {}), // spacer preserves label alignment
      section: item.section,
      disabled: item.disabled,
    }));

    this.menu.show(rect, menuItems);
    this.triggerEl.setAttribute("aria-expanded", "true");

    // Right-align menu with trigger when trigger is in the right half of viewport
    requestAnimationFrame(() => {
      const menuEl = this.menu.el;
      const menuWidth = menuEl.offsetWidth;
      const triggerRight = rect.right;
      if (rect.left > window.innerWidth / 2) {
        menuEl.style.left = `${triggerRight - menuWidth}px`;
      }
    });

    // Highlight currently selected item
    if (this.selectedId) {
      const idx = this.currentItems.findIndex((it) => it.id === this.selectedId);
      if (idx >= 0) {
        this.menu.selectIndex(idx);
      }
    }

    // Install keydown forwarder on document
    this.docKeyHandler = (e: KeyboardEvent) => {
      // First try ContextMenu navigation (ArrowUp/Down/Enter/Escape)
      const consumed = this.menu.handleKeyDown(e);
      if (!consumed) {
        // If not consumed, try type-ahead
        this.handleTypeAhead(e);
      }
    };
    document.addEventListener("keydown", this.docKeyHandler, true);

    // Install dismiss-on-click-outside (ignore trigger)
    this.dismissHandle = dismissOnClickOutside(
      this.menu.el,
      () => this.close(),
      {
        escapeKey: false, // Escape is handled via docKeyHandler → ContextMenu.handleKeyDown
        defer: true,
        ignoreElements: [this.triggerEl],
      },
    );
  }

  /** Close the dropdown menu and return focus to trigger. */
  close(): void {
    if (!this.menu.visible) return;
    this.menu.hide();
    this.triggerEl.setAttribute("aria-expanded", "false");

    // Remove document keydown forwarder
    if (this.docKeyHandler) {
      document.removeEventListener("keydown", this.docKeyHandler, true);
      this.docKeyHandler = null;
    }

    // Remove dismiss handler
    if (this.dismissHandle) {
      this.dismissHandle.remove();
      this.dismissHandle = null;
    }

    // Clear type-ahead buffer
    if (this.typeAheadTimer) {
      clearTimeout(this.typeAheadTimer);
      this.typeAheadTimer = null;
    }
    this.typeAheadBuffer = "";
  }

  /**
   * Clean up the dropdown: remove trigger from DOM, destroy menu, remove all listeners.
   */
  destroy(): void {
    this.close();
    this.triggerEl.removeEventListener("click", this.handleTriggerClick);
    this.triggerEl.removeEventListener("keydown", this.handleTriggerKeyDown);
    this.triggerEl.remove();
    this.menu.destroy();
  }

  // ── Private ────────────────────────────────────────────────────

  private updateTriggerLabel(): void {
    const selected = this.currentItems.find((it) => it.id === this.selectedId);
    this.triggerEl.textContent = selected?.label ?? this.placeholder;
  }

  private readonly handleTriggerClick = (): void => {
    if (this.menu.visible) {
      this.close();
    } else {
      this.open();
    }
  };

  private readonly handleTriggerKeyDown = (e: KeyboardEvent): void => {
    if (e.key === "Enter" || e.key === " " || e.key === "ArrowDown") {
      e.preventDefault();
      if (!this.menu.visible) {
        this.open();
      }
    }
  };

  private handleTypeAhead(e: KeyboardEvent): void {
    // Only single printable characters without modifier keys
    if (e.key.length !== 1 || e.ctrlKey || e.metaKey || e.altKey) return;

    this.typeAheadBuffer += e.key.toLowerCase();

    if (this.typeAheadTimer) clearTimeout(this.typeAheadTimer);
    this.typeAheadTimer = setTimeout(() => {
      this.typeAheadBuffer = "";
      this.typeAheadTimer = null;
    }, 500);

    // Find first non-disabled item whose label starts with buffer
    const match = this.currentItems.findIndex(
      (item) => !item.disabled && item.label.toLowerCase().startsWith(this.typeAheadBuffer),
    );

    if (match >= 0) {
      this.menu.selectIndex(match);
    }
  }
}
