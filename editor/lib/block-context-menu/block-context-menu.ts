/**
 * Right-click context menu for blocks.
 *
 * Shows clipboard actions (Copy, Cut, Paste) and extensible action items
 * when the user right-clicks on a block. Reuses the shared ContextMenu
 * component for rendering and keyboard navigation.
 */

import { ContextMenu, type MenuItem } from "../ui/context-menu";
import { dismissOnClickOutside, type DismissHandle } from "../ui/dismiss";

export interface BlockContextMenuEntry {
  key: string;
  label: string;
  icon?: string | ((container: HTMLElement) => void);
  danger?: boolean;
  section?: string;
  disabled?: boolean;
  onAction: (blockIds: string[]) => void;
}

export class BlockContextMenu {
  private editorRoot: HTMLElement;
  private menu: ContextMenu;
  private getMenuItems: (blockIds: string[]) => BlockContextMenuEntry[];
  private resolveTargetBlockIds: (e: MouseEvent) => string[];

  private menuOpen = false;
  private keyHandler: ((e: KeyboardEvent) => void) | null = null;
  private dismissHandle: DismissHandle | null = null;
  private scrollHandler: (() => void) | null = null;
  private currentBlockIds: string[] = [];

  constructor(
    editorRoot: HTMLElement,
    resolveTargetBlockIds: (e: MouseEvent) => string[],
    getMenuItems: (blockIds: string[]) => BlockContextMenuEntry[],
  ) {
    this.editorRoot = editorRoot;
    this.resolveTargetBlockIds = resolveTargetBlockIds;
    this.getMenuItems = getMenuItems;

    this.menu = new ContextMenu({ className: "blx-context-menu" });
    this.menu.onSelect = (mi: MenuItem) => {
      const entry = mi.data as BlockContextMenuEntry;
      const blockIds = this.currentBlockIds;
      this.close();
      entry.onAction(blockIds);
    };
    this.menu.onClose = () => this.close();

    this.editorRoot.addEventListener("contextmenu", this.handleContextMenu);
  }

  get isOpen(): boolean {
    return this.menuOpen;
  }

  close(): void {
    this.menu.hide();
    this.menu.el.remove();
    this.menuOpen = false;
    this.currentBlockIds = [];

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

  destroy(): void {
    this.close();
    this.editorRoot.removeEventListener("contextmenu", this.handleContextMenu);
    this.menu.destroy();
  }

  private handleContextMenu = (e: MouseEvent): void => {
    const target = e.target as HTMLElement;

    // If the click is inside a contenteditable element, let the native
    // browser context menu through — it provides spellcheck suggestions,
    // "Add to Dictionary", and standard clipboard actions.
    if (target.closest?.("[contenteditable='true']")) return;

    // Resolve target blocks from the click position
    const blockIds = this.resolveTargetBlockIds(e);
    if (blockIds.length === 0) return;

    e.preventDefault();

    // Close any existing menu first
    if (this.menuOpen) {
      this.close();
    }

    this.currentBlockIds = blockIds;
    const entries = this.getMenuItems(blockIds);
    if (entries.length === 0) return;

    const menuItems = this.toMenuItems(entries);

    // Append menu to editor root for CSS variable inheritance
    this.editorRoot.appendChild(this.menu.el);

    // Create a synthetic anchor rect at the click position
    const anchorRect = new DOMRect(e.clientX, e.clientY, 0, 0);
    this.menu.show(anchorRect, menuItems);
    this.menuOpen = true;

    // Close on scroll
    this.scrollHandler = () => this.close();
    window.addEventListener("scroll", this.scrollHandler, true);

    // Keyboard handler (capture phase)
    this.keyHandler = (ev: KeyboardEvent) => {
      if (!this.menuOpen) return;
      const consumed = this.menu.handleKeyDown(ev);
      if (consumed) {
        ev.stopPropagation();
      }
    };
    document.addEventListener("keydown", this.keyHandler, true);

    // Close on outside click/touch.
    // Use defer: false because `contextmenu` fires *after* `mousedown`,
    // so the triggering mousedown has already fully dispatched and won't
    // cause an immediate false dismiss. Deferring via setTimeout(0) can
    // race with early close() calls (e.g. scroll-triggered) and leave
    // the mousedown listener uninstalled.
    this.dismissHandle = dismissOnClickOutside(
      this.menu.el,
      () => this.close(),
      { defer: false },
    );
  };

  private toMenuItems(entries: BlockContextMenuEntry[]): MenuItem[] {
    return entries.map((entry) => ({
      id: entry.key,
      label: entry.label,
      icon: entry.icon,
      danger: entry.danger,
      section: entry.section,
      disabled: entry.disabled ?? false,
      data: entry,
    }));
  }
}
