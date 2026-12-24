import { ContextMenu, type MenuItem } from "../ui/context-menu";

export interface SlashMenuItem {
  type: string;
  label: string;
  description: string;
  metadata?: Record<string, unknown>;
}

export const SLASH_MENU_ITEMS: SlashMenuItem[] = [
  { type: "paragraph", label: "Paragraph", description: "Plain text block" },
  { type: "heading", label: "Heading 1", description: "Large heading", metadata: { level: 1 } },
  { type: "heading", label: "Heading 2", description: "Medium heading", metadata: { level: 2 } },
  { type: "heading", label: "Heading 3", description: "Small heading", metadata: { level: 3 } },
  { type: "heading", label: "Heading 4", description: "Smallest heading", metadata: { level: 4 } },
  { type: "list", label: "Bullet List", description: "Unordered list", metadata: { ordered: false } },
  { type: "list", label: "Numbered List", description: "Ordered list", metadata: { ordered: true } },
  { type: "checklist", label: "Checklist", description: "Checklist with checkboxes", metadata: { checked: false } },
  { type: "blockquote", label: "Quote", description: "Blockquote text", metadata: {} },
  { type: "code", label: "Code Block", description: "Syntax-highlighted code", metadata: { language: "plain" } },
  { type: "horizontal-rule", label: "Horizontal Rule", description: "Visual divider", metadata: {} },
  { type: "image", label: "Image", description: "Upload or embed an image", metadata: { src: "" } },
  { type: "youtube", label: "YouTube", description: "Embed a YouTube video", metadata: { videoId: "" } },
  { type: "table", label: "Table", description: "Insert a table" },
  { type: "mermaid", label: "Mermaid Diagram", description: "Create a diagram with Mermaid syntax", metadata: {} },
  { type: "excalidraw", label: "Excalidraw", description: "Draw with Excalidraw", metadata: {} },
];

export class SlashMenu {
  private menu: ContextMenu;
  private allItems: SlashMenuItem[];
  private filteredItems: SlashMenuItem[];
  private onSelectCb: (item: SlashMenuItem) => void;

  constructor(
    items: SlashMenuItem[],
    onSelect: (item: SlashMenuItem) => void,
    onClose: () => void,
  ) {
    this.allItems = items;
    this.filteredItems = items;
    this.onSelectCb = onSelect;

    this.menu = new ContextMenu({ className: "blx-slash-menu" });
    this.menu.onSelect = (mi: MenuItem) => {
      this.onSelectCb(mi.data as SlashMenuItem);
    };
    this.menu.onClose = onClose;
  }

  get element(): HTMLElement {
    return this.menu.el;
  }

  get hasItems(): boolean {
    return this.menu.hasItems;
  }

  show(anchorRect: DOMRect): void {
    this.filteredItems = this.allItems;
    this.menu.show(anchorRect, this.toMenuItems(this.filteredItems));
  }

  /** Reposition the menu relative to a new anchor rect (e.g. on scroll) */
  reposition(anchorRect: DOMRect): void {
    this.menu.reposition(anchorRect);
  }

  hide(): void {
    this.menu.hide();
  }

  get visible(): boolean {
    return this.menu.visible;
  }

  /** Update the filter query. Filters allItems, resets selection, re-renders. */
  updateFilter(query: string): void {
    if (query === "") {
      this.filteredItems = this.allItems;
    } else {
      const q = query.toLowerCase();
      this.filteredItems = this.allItems.filter(
        (item) =>
          item.label.toLowerCase().includes(q) ||
          item.type.toLowerCase().includes(q),
      );
    }
    this.menu.setItems(this.toMenuItems(this.filteredItems));
  }

  /** Handle keyboard events. Returns true if the event was consumed. */
  handleKeyDown(e: KeyboardEvent): boolean {
    return this.menu.handleKeyDown(e);
  }

  destroy(): void {
    this.menu.destroy();
  }

  private toMenuItems(items: SlashMenuItem[]): MenuItem[] {
    return items.map((item, i) => ({
      id: `${item.type}-${i}`,
      label: item.label,
      description: item.description,
      data: item,
    }));
  }
}
