import type { EmojiEntry } from "./emoji-data";
import { EMOJI_CATEGORIES, getEmojiByCategory } from "./emoji-data";

/** Number of columns in the emoji grid. */
const GRID_COLS = 8;

export class EmojiPicker {
  private el: HTMLElement;
  private items: EmojiEntry[] = [];
  private selectedIndex = 0;
  private onSelect: (emoji: string) => void;
  private onClose: () => void;

  /** Whether the picker is showing browse mode (all categories) vs search results. */
  private browseMode = false;
  private activeCategoryIndex = 0;

  // DOM elements
  private tabBar: HTMLElement;
  private grid: HTMLElement;
  private tooltip: HTMLElement;

  constructor(
    onSelect: (emoji: string) => void,
    onClose: () => void,
  ) {
    this.onSelect = onSelect;
    this.onClose = onClose;

    this.el = document.createElement("div");
    this.el.classList.add("blx-emoji-picker");
    this.el.style.display = "none";

    // Category tab bar (hidden during search)
    this.tabBar = document.createElement("div");
    this.tabBar.classList.add("blx-emoji-tabs");
    this.el.appendChild(this.tabBar);

    // Emoji grid
    this.grid = document.createElement("div");
    this.grid.classList.add("blx-emoji-grid");
    this.el.appendChild(this.grid);

    // Hover tooltip (shows name on hover)
    this.tooltip = document.createElement("div");
    this.tooltip.classList.add("blx-emoji-tooltip");
    this.el.appendChild(this.tooltip);

    this.buildTabBar();
  }

  get element(): HTMLElement {
    return this.el;
  }

  show(anchorRect: DOMRect): void {
    this.selectedIndex = 0;
    this.renderGrid();
    this.el.style.display = "";
    this.el.style.position = "fixed";
    this.el.style.left = `${anchorRect.left}px`;
    // Position above the caret by default — tabs on top (farthest from caret)
    this.el.style.top = "auto";
    this.el.style.bottom = `${window.innerHeight - anchorRect.top + 4}px`;
    this.el.style.flexDirection = "column";

    // Ensure it stays within the viewport
    requestAnimationFrame(() => {
      const menuRect = this.el.getBoundingClientRect();
      // If off the top, flip to below the caret — tabs on bottom (farthest from caret)
      if (menuRect.top < 0) {
        this.el.style.bottom = "auto";
        this.el.style.top = `${anchorRect.bottom + 4}px`;
        this.el.style.flexDirection = "column-reverse";
      }
      // If off the right, nudge left
      if (menuRect.right > window.innerWidth) {
        this.el.style.left = `${window.innerWidth - menuRect.width - 8}px`;
      }
      // If off the left, nudge right
      if (menuRect.left < 0) {
        this.el.style.left = "8px";
      }
    });
  }

  /** Reposition the picker to follow a new anchor rect (e.g. on scroll) */
  reposition(anchorRect: DOMRect): void {
    this.el.style.left = `${anchorRect.left}px`;
    this.el.style.top = "auto";
    this.el.style.bottom = `${window.innerHeight - anchorRect.top + 4}px`;
    this.el.style.flexDirection = "column";

    const menuRect = this.el.getBoundingClientRect();
    if (menuRect.top < 0) {
      this.el.style.bottom = "auto";
      this.el.style.top = `${anchorRect.bottom + 4}px`;
      this.el.style.flexDirection = "column-reverse";
    }
    if (menuRect.right > window.innerWidth) {
      this.el.style.left = `${window.innerWidth - menuRect.width - 8}px`;
    }
    if (menuRect.left < 0) {
      this.el.style.left = "8px";
    }
  }

  hide(): void {
    this.el.style.display = "none";
    this.tooltip.style.display = "none";
  }

  get visible(): boolean {
    return this.el.style.display !== "none";
  }

  updateResults(entries: EmojiEntry[]): void {
    this.items = entries;
    this.selectedIndex = 0;
    if (entries.length === 0) {
      this.hide();
    } else {
      this.renderGrid();
    }
  }

  /**
   * Switch to browse mode — show all emoji in the active category.
   * Called when the query is empty (user just typed `:` with nothing after).
   */
  enterBrowseMode(): void {
    this.browseMode = true;
    this.tabBar.style.display = "";
    this.grid.classList.add("blx-emoji-grid-browse");
    this.items = getEmojiByCategory(EMOJI_CATEGORIES[this.activeCategoryIndex]);
    this.selectedIndex = 0;
    this.updateTabSelection();
    this.renderGrid();
  }

  /**
   * Switch to search mode — show filtered results.
   * Called when the query has text.
   */
  enterSearchMode(entries: EmojiEntry[]): void {
    this.browseMode = false;
    this.tabBar.style.display = "none";
    this.grid.classList.remove("blx-emoji-grid-browse");
    this.items = entries;
    this.selectedIndex = 0;
    if (entries.length === 0) {
      this.hide();
    } else {
      this.renderGrid();
    }
  }

  /** Handle keyboard events. Returns true if the event was consumed. */
  handleKeyDown(e: KeyboardEvent): boolean {
    if (this.items.length === 0) return false;

    if (e.key === "ArrowRight") {
      e.preventDefault();
      if (this.browseMode && e.altKey) {
        // Alt+Right: next category
        this.switchCategory((this.activeCategoryIndex + 1) % EMOJI_CATEGORIES.length);
        return true;
      }
      this.selectedIndex = (this.selectedIndex + 1) % this.items.length;
      this.updateSelection();
      return true;
    }
    if (e.key === "ArrowLeft") {
      e.preventDefault();
      if (this.browseMode && e.altKey) {
        // Alt+Left: prev category
        this.switchCategory(
          (this.activeCategoryIndex - 1 + EMOJI_CATEGORIES.length) % EMOJI_CATEGORIES.length,
        );
        return true;
      }
      this.selectedIndex = (this.selectedIndex - 1 + this.items.length) % this.items.length;
      this.updateSelection();
      return true;
    }
    if (e.key === "ArrowDown") {
      e.preventDefault();
      const next = this.selectedIndex + GRID_COLS;
      if (next < this.items.length) {
        this.selectedIndex = next;
      } else if (this.browseMode) {
        // Jump to next category
        const nextCat = (this.activeCategoryIndex + 1) % EMOJI_CATEGORIES.length;
        this.switchCategory(nextCat);
      }
      this.updateSelection();
      return true;
    }
    if (e.key === "ArrowUp") {
      e.preventDefault();
      const prev = this.selectedIndex - GRID_COLS;
      if (prev >= 0) {
        this.selectedIndex = prev;
      } else if (this.browseMode) {
        // Jump to prev category
        const prevCat =
          (this.activeCategoryIndex - 1 + EMOJI_CATEGORIES.length) % EMOJI_CATEGORIES.length;
        this.switchCategory(prevCat);
        // Select last row, same column
        const col = this.selectedIndex % GRID_COLS;
        const lastRow = Math.floor((this.items.length - 1) / GRID_COLS);
        this.selectedIndex = Math.min(lastRow * GRID_COLS + col, this.items.length - 1);
      }
      this.updateSelection();
      return true;
    }
    if (e.key === "Enter" || e.key === "Tab") {
      e.preventDefault();
      this.onSelect(this.items[this.selectedIndex].emoji);
      return true;
    }
    if (e.key === "Escape") {
      e.preventDefault();
      this.onClose();
      return true;
    }
    // Other keys are NOT consumed — they pass through to BlockController
    return false;
  }

  /** Get the currently selected entry, or null */
  getSelectedEntry(): EmojiEntry | null {
    return this.items[this.selectedIndex] ?? null;
  }

  destroy(): void {
    this.el.remove();
  }

  // ── Private ──

  private buildTabBar(): void {
    this.tabBar.innerHTML = "";
    EMOJI_CATEGORIES.forEach((cat, i) => {
      const tab = document.createElement("button");
      tab.type = "button";
      tab.classList.add("blx-emoji-tab");
      tab.textContent = cat.icon;
      tab.title = cat.key;
      if (i === this.activeCategoryIndex) {
        tab.classList.add("blx-emoji-tab-active");
      }
      tab.addEventListener("mousedown", (e) => {
        e.preventDefault(); // prevent blur
        this.switchCategory(i);
      });
      this.tabBar.appendChild(tab);
    });
  }

  private switchCategory(index: number): void {
    this.activeCategoryIndex = index;
    this.items = getEmojiByCategory(EMOJI_CATEGORIES[index]);
    this.selectedIndex = 0;
    this.updateTabSelection();
    this.renderGrid();
  }

  private updateTabSelection(): void {
    const tabs = this.tabBar.querySelectorAll(".blx-emoji-tab");
    tabs.forEach((tab, i) => {
      tab.classList.toggle("blx-emoji-tab-active", i === this.activeCategoryIndex);
    });
  }

  private renderGrid(): void {
    this.grid.innerHTML = "";
    this.tooltip.style.display = "none";

    this.items.forEach((entry, i) => {
      const btn = document.createElement("button");
      btn.classList.add("blx-emoji-cell");
      if (i === this.selectedIndex) {
        btn.classList.add("blx-emoji-cell-selected");
      }
      btn.type = "button";
      btn.textContent = entry.emoji;
      btn.title = entry.name;

      btn.addEventListener("mouseenter", () => {
        this.selectedIndex = i;
        this.updateSelection();
        this.showTooltip(entry.name, btn);
      });
      btn.addEventListener("mouseleave", () => {
        this.tooltip.style.display = "none";
      });
      btn.addEventListener("mousedown", (e) => {
        e.preventDefault(); // prevent blur
        this.onSelect(entry.emoji);
      });

      this.grid.appendChild(btn);
    });
  }

  private updateSelection(): void {
    const cells = this.grid.querySelectorAll(".blx-emoji-cell");
    cells.forEach((cell, i) => {
      cell.classList.toggle("blx-emoji-cell-selected", i === this.selectedIndex);
    });
    // Scroll selected cell into view within the grid
    const selected = cells[this.selectedIndex] as HTMLElement | undefined;
    selected?.scrollIntoView({ block: "nearest" });
  }

  private showTooltip(name: string, anchor: HTMLElement): void {
    this.tooltip.textContent = name;
    this.tooltip.style.display = "";
    // Position tooltip below the anchor cell
    const gridRect = this.grid.getBoundingClientRect();
    const cellRect = anchor.getBoundingClientRect();
    this.tooltip.style.left = `${cellRect.left - gridRect.left + cellRect.width / 2}px`;
  }
}
