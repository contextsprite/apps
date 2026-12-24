import type { AutoCompleteEntry } from "./types";
import { ContextMenu, type MenuItem } from "../ui/context-menu";

/**
 * Floating menu showing autocomplete results.
 * Triggered by `[[` in the editor; wraps ContextMenu.
 */
export class AutoCompleteMenu {
  private menu: ContextMenu;
  private items: AutoCompleteEntry[] = [];
  private onSelectCb: (entry: AutoCompleteEntry) => void;

  constructor(
    onSelect: (entry: AutoCompleteEntry) => void,
    onClose: () => void,
  ) {
    this.onSelectCb = onSelect;

    this.menu = new ContextMenu({
      className: "blx-autocomplete-menu",
      emptyText: "No results",
    });
    this.menu.onSelect = (mi: MenuItem) => {
      this.onSelectCb(mi.data as AutoCompleteEntry);
    };
    this.menu.onClose = onClose;
  }

  get element(): HTMLElement {
    return this.menu.el;
  }

  get visible(): boolean {
    return this.menu.visible;
  }

  get hasItems(): boolean {
    return this.menu.hasItems;
  }

  show(anchorRect: DOMRect): void {
    this.menu.show(anchorRect, this.toMenuItems(this.items));
  }

  /** Reposition the menu relative to a new anchor rect (e.g. caret moved). */
  reposition(anchorRect: DOMRect): void {
    this.menu.reposition(anchorRect);
  }

  hide(): void {
    this.menu.hide();
  }

  /** Update displayed results. Resets selection to first item. */
  updateResults(entries: AutoCompleteEntry[]): void {
    this.items = entries;
    this.menu.setItems(this.toMenuItems(entries));
  }

  /** Handle keyboard events. Returns true if the event was consumed. */
  handleKeyDown(e: KeyboardEvent): boolean {
    return this.menu.handleKeyDown(e);
  }

  destroy(): void {
    this.menu.destroy();
  }

  private toMenuItems(entries: AutoCompleteEntry[]): MenuItem[] {
    return entries.map((entry) => ({
      id: entry.id,
      label: entry.label,
      description: entry.description,
      icon: entry.icon,
      data: entry,
    }));
  }
}
