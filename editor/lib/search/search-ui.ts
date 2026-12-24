import type { SearchMatch, SearchOptions } from "./search-engine";
import { iconHtml, ChevronDown } from "../util/icons";

export interface SearchUICallbacks {
  /** Called when the query, options, or navigation changes. */
  onSearch: (query: string, options: SearchOptions) => SearchMatch[];
  /** Called to navigate to (highlight & scroll to) a specific match. */
  onNavigate: (match: SearchMatch) => void;
  /** Called to replace a single match with replacement text. */
  onReplace: (match: SearchMatch, replacement: string) => void;
  /** Called to replace all matches. */
  onReplaceAll: (matches: SearchMatch[], replacement: string) => void;
  /** Called when the panel is closed. */
  onClose: () => void;
}

/**
 * Search & Replace panel UI.
 * Renders a fixed panel at the top-right of the editor.
 * Replace row is collapsed by default with a toggle button.
 */
export class SearchUI {
  readonly element: HTMLElement;
  private searchInput: HTMLInputElement;
  private replaceInput: HTMLInputElement;
  private countLabel: HTMLElement;
  private caseSensitiveBtn: HTMLButtonElement;
  private regexBtn: HTMLButtonElement;
  private replaceRow: HTMLElement;
  private expandBtn: HTMLButtonElement;
  private replaceExpanded = false;

  private callbacks: SearchUICallbacks;
  private matches: SearchMatch[] = [];
  private currentIndex = 0;
  private caseSensitive = false;
  private useRegex = false;
  private debounceTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(callbacks: SearchUICallbacks) {
    this.callbacks = callbacks;
    this.element = this.build();
    this.searchInput = this.element.querySelector(".blx-search-input") as HTMLInputElement;
    this.replaceInput = this.element.querySelector(".blx-search-replace-input") as HTMLInputElement;
    this.countLabel = this.element.querySelector(".blx-search-count") as HTMLElement;
    this.caseSensitiveBtn = this.element.querySelector(".blx-search-btn-case") as HTMLButtonElement;
    this.regexBtn = this.element.querySelector(".blx-search-btn-regex") as HTMLButtonElement;
    this.replaceRow = this.element.querySelector(".blx-search-replace-row") as HTMLElement;
    this.expandBtn = this.element.querySelector(".blx-search-expand-btn") as HTMLButtonElement;
  }

  show(): void {
    this.element.style.display = "flex";
    this.positionPanel();
    this.searchInput.focus();
    this.searchInput.select();
  }

  hide(): void {
    this.element.style.display = "none";
    this.matches = [];
    this.currentIndex = 0;
    this.updateCount();
  }

  get visible(): boolean {
    return this.element.style.display !== "none";
  }

  /** Focus the search input (e.g. when re-opening). */
  focus(): void {
    this.searchInput.focus();
    this.searchInput.select();
  }

  /** Navigate to the next search match. */
  next(): void {
    this.navigateNext();
  }

  /** Navigate to the previous search match. */
  prev(): void {
    this.navigatePrev();
  }

  /** Handle keydown events. Returns true if consumed. */
  handleKeyDown(e: KeyboardEvent): boolean {
    if (e.key === "Escape") {
      e.preventDefault();
      this.callbacks.onClose();
      return true;
    }
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      this.navigateNext();
      return true;
    }
    if (e.key === "Enter" && e.shiftKey) {
      e.preventDefault();
      this.navigatePrev();
      return true;
    }
    return false;
  }

  destroy(): void {
    if (this.debounceTimer) clearTimeout(this.debounceTimer);
    this.element.remove();
  }

  // ── Private ─────────────────────────────────────────────────────

  /** Position the panel at the top-right of the nearest scrollable ancestor. */
  private positionPanel(): void {
    const parent = this.element.parentElement;
    if (!parent) return;

    // Walk up to find the scroll container (or use the editor root's parent)
    let scrollParent: HTMLElement | null = parent.parentElement;
    while (scrollParent && scrollParent !== document.body) {
      const overflow = getComputedStyle(scrollParent).overflowY;
      if (overflow === "auto" || overflow === "scroll") break;
      scrollParent = scrollParent.parentElement;
    }

    const ref = scrollParent ?? parent;
    const rect = ref.getBoundingClientRect();
    this.element.style.top = `${rect.top + 8}px`;
    this.element.style.right = `${window.innerWidth - rect.right + 8}px`;
  }

  private toggleReplace(): void {
    this.replaceExpanded = !this.replaceExpanded;
    this.replaceRow.classList.toggle("blx-search-replace-row-visible", this.replaceExpanded);
    this.expandBtn.classList.toggle("blx-search-expand-btn-active", this.replaceExpanded);
    if (this.replaceExpanded) {
      this.replaceInput.focus();
    }
  }

  private build(): HTMLElement {
    const panel = document.createElement("div");
    panel.classList.add("blx-search-panel");
    panel.style.display = "none";

    // Expand/collapse button for replace row
    const expandBtn = document.createElement("button");
    expandBtn.type = "button";
    expandBtn.classList.add("blx-search-expand-btn");
    expandBtn.innerHTML = iconHtml(ChevronDown, 12);
    expandBtn.title = "Toggle Replace";
    expandBtn.addEventListener("click", () => this.toggleReplace());

    // Search row
    const searchRow = document.createElement("div");
    searchRow.classList.add("blx-search-row");

    const inputWrap = document.createElement("div");
    inputWrap.classList.add("blx-search-input-wrap");

    const input = document.createElement("input");
    input.type = "text";
    input.classList.add("blx-search-input");
    input.placeholder = "Find\u2026";
    input.addEventListener("input", () => this.onQueryChange());
    input.addEventListener("keydown", (e) => this.handleKeyDown(e));

    const caseSensitiveBtn = document.createElement("button");
    caseSensitiveBtn.type = "button";
    caseSensitiveBtn.classList.add("blx-search-option-btn", "blx-search-btn-case");
    caseSensitiveBtn.textContent = "Aa";
    caseSensitiveBtn.title = "Case sensitive";
    caseSensitiveBtn.addEventListener("click", () => {
      this.caseSensitive = !this.caseSensitive;
      caseSensitiveBtn.classList.toggle("blx-search-option-btn-active", this.caseSensitive);
      this.runSearch();
    });

    const regexBtn = document.createElement("button");
    regexBtn.type = "button";
    regexBtn.classList.add("blx-search-option-btn", "blx-search-btn-regex");
    regexBtn.textContent = ".*";
    regexBtn.title = "Use regex";
    regexBtn.addEventListener("click", () => {
      this.useRegex = !this.useRegex;
      regexBtn.classList.toggle("blx-search-option-btn-active", this.useRegex);
      this.runSearch();
    });

    inputWrap.appendChild(input);
    inputWrap.appendChild(caseSensitiveBtn);
    inputWrap.appendChild(regexBtn);

    // Count + nav buttons
    const count = document.createElement("span");
    count.classList.add("blx-search-count");
    count.textContent = "0 results";

    const prevBtn = document.createElement("button");
    prevBtn.type = "button";
    prevBtn.classList.add("blx-search-nav-btn");
    prevBtn.textContent = "\u2191"; // ↑
    prevBtn.title = "Previous match (Shift+Enter)";
    prevBtn.addEventListener("click", () => this.navigatePrev());

    const nextBtn = document.createElement("button");
    nextBtn.type = "button";
    nextBtn.classList.add("blx-search-nav-btn");
    nextBtn.textContent = "\u2193"; // ↓
    nextBtn.title = "Next match (Enter)";
    nextBtn.addEventListener("click", () => this.navigateNext());

    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.classList.add("blx-search-close-btn");
    closeBtn.textContent = "\u00D7"; // ×
    closeBtn.title = "Close (Escape)";
    closeBtn.addEventListener("click", () => this.callbacks.onClose());

    searchRow.appendChild(inputWrap);
    searchRow.appendChild(count);
    searchRow.appendChild(prevBtn);
    searchRow.appendChild(nextBtn);
    searchRow.appendChild(closeBtn);

    // Replace row (hidden by default)
    const replaceRow = document.createElement("div");
    replaceRow.classList.add("blx-search-replace-row");

    const replaceInputWrap = document.createElement("div");
    replaceInputWrap.classList.add("blx-search-input-wrap");

    const replaceInput = document.createElement("input");
    replaceInput.type = "text";
    replaceInput.classList.add("blx-search-replace-input");
    replaceInput.placeholder = "Replace\u2026";
    replaceInput.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        this.callbacks.onClose();
      }
    });

    replaceInputWrap.appendChild(replaceInput);

    const replaceBtn = document.createElement("button");
    replaceBtn.type = "button";
    replaceBtn.classList.add("blx-search-replace-btn");
    replaceBtn.textContent = "Replace";
    replaceBtn.addEventListener("click", () => this.replaceCurrent());

    const replaceAllBtn = document.createElement("button");
    replaceAllBtn.type = "button";
    replaceAllBtn.classList.add("blx-search-replace-btn");
    replaceAllBtn.textContent = "All";
    replaceAllBtn.addEventListener("click", () => this.replaceAll());

    replaceRow.appendChild(replaceInputWrap);
    replaceRow.appendChild(replaceBtn);
    replaceRow.appendChild(replaceAllBtn);

    // Layout: expand button on left, rows stacked on right
    const body = document.createElement("div");
    body.classList.add("blx-search-body");
    body.appendChild(searchRow);
    body.appendChild(replaceRow);

    panel.appendChild(expandBtn);
    panel.appendChild(body);

    // Prevent click/focus from stealing editor focus
    panel.addEventListener("mousedown", (e) => {
      // Allow input focus but prevent blur
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLButtonElement
      ) {
        return;
      }
      e.preventDefault();
    });

    return panel;
  }

  private onQueryChange(): void {
    if (this.debounceTimer) clearTimeout(this.debounceTimer);
    this.debounceTimer = setTimeout(() => this.runSearch(), 80);
  }

  private runSearch(): void {
    const query = this.searchInput.value;
    this.matches = this.callbacks.onSearch(query, {
      caseSensitive: this.caseSensitive,
      regex: this.useRegex,
    });
    this.currentIndex = 0;
    this.updateCount();
    if (this.matches.length > 0) {
      this.callbacks.onNavigate(this.matches[0]);
    }
  }

  private navigateNext(): void {
    if (this.matches.length === 0) return;
    this.currentIndex = (this.currentIndex + 1) % this.matches.length;
    this.updateCount();
    this.callbacks.onNavigate(this.matches[this.currentIndex]);
  }

  private navigatePrev(): void {
    if (this.matches.length === 0) return;
    this.currentIndex =
      (this.currentIndex - 1 + this.matches.length) % this.matches.length;
    this.updateCount();
    this.callbacks.onNavigate(this.matches[this.currentIndex]);
  }

  private replaceCurrent(): void {
    if (this.matches.length === 0) return;
    const match = this.matches[this.currentIndex];
    this.callbacks.onReplace(match, this.replaceInput.value);
    // Re-search to update matches
    this.runSearch();
  }

  private replaceAll(): void {
    if (this.matches.length === 0) return;
    this.callbacks.onReplaceAll(this.matches, this.replaceInput.value);
    this.runSearch();
  }

  private updateCount(): void {
    if (this.matches.length === 0) {
      this.countLabel.textContent = this.searchInput.value
        ? "No results"
        : "0 results";
    } else {
      this.countLabel.textContent = `${this.currentIndex + 1} of ${this.matches.length}`;
    }
  }
}
