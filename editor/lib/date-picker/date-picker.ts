/**
 * Date picker for task agenda items with role selection, explicit confirmation,
 * and recurrence configuration.
 *
 * Features:
 * - Role tabs: Due | Scheduled | Event (context-sensitive defaults)
 * - Natural language date suggestions (type "tomorrow", "next friday", etc.)
 * - Mini calendar grid (month view) with keyboard navigation
 * - Explicit confirm/cancel (tick/cross) in footer bar
 * - Repeat configuration (interval + unit + fromCompletion flag)
 * - Remove agenda item button (when editing an existing agenda date)
 *
 * Follows the same lifecycle pattern as EmojiPicker:
 * - `show(anchorRect, options?)` positions and displays the picker
 * - `reposition(anchorRect)` follows the caret on scroll
 * - `hide()` / `visible` / `destroy()` for cleanup
 * - `handleKeyDown(e)` returns true if the event was consumed
 */

import { formatAgendaDateISO, MONTH_NAMES_FULL } from "./agenda-utils";
import type { DateSuggestion } from "./date-parser";

export type DateRole = "due" | "scheduled" | "event";

export interface Recurrence {
  interval: number;
  unit: "day" | "week" | "month" | "year";
  anchor?: string;
  fromCompletion?: boolean;
}

const DAY_NAMES_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTH_NAMES_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export class DatePicker {
  private el: HTMLElement;
  private onSelect: (isoDate: string, role: DateRole, recurrence?: Recurrence) => void;
  private onRemove: () => void;
  private onClose: () => void;
  private pendingInteraction = false;

  private currentMonth: Date;
  private selectedDate: string | null = null;
  private pendingDate: string | null = null;
  private selectedRole: DateRole = "due";
  private blockType: string | null = null;

  // Repeat state
  private repeatEnabled = false;
  private repeatInterval = 1;
  private repeatUnit: Recurrence["unit"] = "day";
  private fromCompletion = false;
  private showingRepeatConfig = false;

  // DOM refs
  private roleTabBar: HTMLElement;
  private calendarGrid: HTMLElement;
  private monthLabel: HTMLElement;
  private removeBtn: HTMLButtonElement;
  private footerBar: HTMLElement;
  private tickBtn: HTMLButtonElement;
  private repeatToggleBtn: HTMLButtonElement;
  private repeatConfigEl: HTMLElement;

  // Calendar section (for collapsing when repeat config is shown)
  private calendarSection: HTMLElement;

  // Suggestion mode state
  private suggestionList: HTMLElement;
  private headerEl: HTMLElement;
  private dowRow: HTMLElement;
  private inSuggestionMode = false;
  private suggestions: DateSuggestion[] = [];
  private suggestionIndex = 0;

  constructor(
    onSelect: (isoDate: string, role: DateRole, recurrence?: Recurrence) => void,
    onRemove: () => void,
    onClose: () => void,
  ) {
    this.onSelect = onSelect;
    this.onRemove = onRemove;
    this.onClose = onClose;
    this.currentMonth = new Date();
    this.currentMonth.setDate(1);

    this.el = document.createElement("div");
    this.el.classList.add("blx-date-picker");
    this.el.style.display = "none";

    // Prevent clicks inside picker from blurring the block.
    // Allow native behavior for form controls (inputs, selects, checkboxes)
    // so the repeat config section remains interactive.
    this.el.addEventListener("mousedown", (e) => {
      this.pendingInteraction = true;
      const target = e.target as HTMLElement;
      if (
        target instanceof HTMLInputElement ||
        target instanceof HTMLSelectElement ||
        target.closest("label")
      ) {
        e.stopPropagation();
        return;
      }
      e.preventDefault();
    });
    this.el.addEventListener("mouseup", () => {
      queueMicrotask(() => {
        this.pendingInteraction = false;
      });
    });

    // ── Role tabs ──
    this.roleTabBar = document.createElement("div");
    this.roleTabBar.classList.add("blx-date-picker-roles");
    this.renderRoleTabs();
    this.el.appendChild(this.roleTabBar);

    // Suggestion list (hidden by default, shown during text search)
    this.suggestionList = document.createElement("div");
    this.suggestionList.classList.add("blx-date-picker-suggestions");
    this.suggestionList.style.display = "none";
    this.el.appendChild(this.suggestionList);

    // Calendar section wrapper (collapsible for repeat config)
    this.calendarSection = document.createElement("div");
    this.calendarSection.classList.add("blx-date-picker-calendar-section");

    // Calendar header (< Month Year >)
    this.headerEl = document.createElement("div");
    this.headerEl.classList.add("blx-date-picker-header");

    const prevBtn = document.createElement("button");
    prevBtn.type = "button";
    prevBtn.classList.add("blx-date-picker-nav");
    prevBtn.textContent = "\u2039"; // ‹
    prevBtn.addEventListener("click", () => this.navigateMonth(-1));

    this.monthLabel = document.createElement("span");
    this.monthLabel.classList.add("blx-date-picker-month");

    const nextBtn = document.createElement("button");
    nextBtn.type = "button";
    nextBtn.classList.add("blx-date-picker-nav");
    nextBtn.textContent = "\u203A"; // ›
    nextBtn.addEventListener("click", () => this.navigateMonth(1));

    this.headerEl.appendChild(prevBtn);
    this.headerEl.appendChild(this.monthLabel);
    this.headerEl.appendChild(nextBtn);
    this.calendarSection.appendChild(this.headerEl);

    // Day-of-week header row
    this.dowRow = document.createElement("div");
    this.dowRow.classList.add("blx-date-picker-dow");
    for (const d of ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"]) {
      const cell = document.createElement("span");
      cell.textContent = d;
      this.dowRow.appendChild(cell);
    }
    this.calendarSection.appendChild(this.dowRow);

    // Calendar grid
    this.calendarGrid = document.createElement("div");
    this.calendarGrid.classList.add("blx-date-picker-grid");
    this.calendarSection.appendChild(this.calendarGrid);

    this.el.appendChild(this.calendarSection);

    // ── Repeat config (hidden by default, replaces calendar) ──
    this.repeatConfigEl = document.createElement("div");
    this.repeatConfigEl.classList.add("blx-date-picker-repeat-config");
    this.repeatConfigEl.style.display = "none";
    this.el.appendChild(this.repeatConfigEl);

    // ── Footer bar: [Repeat toggle] ... [× cancel] [✓ confirm] ──
    this.footerBar = document.createElement("div");
    this.footerBar.classList.add("blx-date-picker-footer");

    this.repeatToggleBtn = document.createElement("button");
    this.repeatToggleBtn.type = "button";
    this.repeatToggleBtn.classList.add("blx-date-picker-repeat-toggle");
    this.repeatToggleBtn.innerHTML = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="17 1 21 5 17 9"></polyline><path d="M3 11V9a4 4 0 0 1 4-4h14"></path><polyline points="7 23 3 19 7 15"></polyline><path d="M21 13v2a4 4 0 0 1-4 4H3"></path></svg><span>Repeat</span>`;
    this.repeatToggleBtn.disabled = true;
    this.repeatToggleBtn.addEventListener("click", () => this.toggleRepeatConfig());
    this.footerBar.appendChild(this.repeatToggleBtn);

    const footerSpacer = document.createElement("div");
    footerSpacer.classList.add("blx-date-picker-footer-spacer");
    this.footerBar.appendChild(footerSpacer);

    const crossBtn = document.createElement("button");
    crossBtn.type = "button";
    crossBtn.classList.add("blx-date-picker-confirm-btn", "blx-date-picker-cross");
    crossBtn.innerHTML = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>`;
    crossBtn.title = "Cancel";
    crossBtn.addEventListener("click", () => this.onClose());
    this.footerBar.appendChild(crossBtn);

    this.tickBtn = document.createElement("button");
    this.tickBtn.type = "button";
    this.tickBtn.classList.add("blx-date-picker-confirm-btn", "blx-date-picker-tick");
    this.tickBtn.innerHTML = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"></polyline></svg>`;
    this.tickBtn.title = "Confirm";
    this.tickBtn.disabled = true;
    this.tickBtn.addEventListener("click", () => this.confirmDate());
    this.footerBar.appendChild(this.tickBtn);

    this.el.appendChild(this.footerBar);

    // Remove button (hidden when no existing agenda item)
    this.removeBtn = document.createElement("button");
    this.removeBtn.type = "button";
    this.removeBtn.classList.add("blx-date-picker-remove");
    this.removeBtn.textContent = "Remove agenda item";
    this.removeBtn.addEventListener("click", () => {
      this.onRemove();
    });
    this.el.appendChild(this.removeBtn);
  }

  get element(): HTMLElement {
    return this.el;
  }

  /**
   * Show the picker anchored to the given rect.
   * @param anchorRect - Caret or block bounding rect
   * @param options - Optional initial state for role, date, recurrence, blockType
   */
  show(anchorRect: DOMRect, options?: {
    initialRole?: DateRole;
    initialDate?: string;
    initialRecurrence?: Recurrence;
    blockType?: string;
  } | string | null): void {
    // Support legacy signature: show(rect, existingDate?)
    let existingDate: string | undefined;
    let initialRole: DateRole | undefined;
    let initialRecurrence: Recurrence | undefined;
    let blockType: string | undefined;

    if (typeof options === "string") {
      existingDate = options;
    } else if (options && typeof options === "object" && !(options instanceof DOMRect)) {
      existingDate = options.initialDate;
      initialRole = options.initialRole;
      initialRecurrence = options.initialRecurrence;
      blockType = options.blockType;
    }

    this.blockType = blockType ?? null;
    this.selectedDate = existingDate ?? null;
    this.pendingDate = existingDate ?? null;

    // Set role (for paragraphs, force "event")
    if (this.blockType === "paragraph") {
      this.selectedRole = "event";
    } else {
      this.selectedRole = initialRole ?? "due";
    }

    // Set recurrence state
    if (initialRecurrence) {
      this.repeatEnabled = true;
      this.repeatInterval = initialRecurrence.interval;
      this.repeatUnit = initialRecurrence.unit;
      this.fromCompletion = initialRecurrence.fromCompletion ?? false;
      this.showingRepeatConfig = true;
    } else {
      this.repeatEnabled = false;
      this.repeatInterval = 1;
      this.repeatUnit = "day";
      this.fromCompletion = false;
      this.showingRepeatConfig = false;
    }

    // If editing an existing agenda date, show calendar at that month
    if (existingDate) {
      const [y, m] = existingDate.split("-").map(Number);
      this.currentMonth = new Date(y, m - 1, 1);
    } else {
      this.currentMonth = new Date();
      this.currentMonth.setDate(1);
    }

    this.removeBtn.style.display = existingDate ? "" : "none";

    // Reset suggestion mode
    this.exitSuggestionMode();
    this.renderRoleTabs();
    this.renderCalendar();
    this.updateConfirmState();
    this.updateRepeatSection();
    this.el.style.display = "";
    this.el.style.position = "fixed";
    this.el.style.left = `${anchorRect.left + 16}px`;
    this.el.style.top = "auto";
    this.el.style.bottom = `${window.innerHeight - anchorRect.top + 4}px`;

    // Viewport check
    requestAnimationFrame(() => {
      this.clampToViewport(anchorRect);
    });
  }

  reposition(anchorRect: DOMRect): void {
    this.el.style.left = `${anchorRect.left + 16}px`;
    this.el.style.top = "auto";
    this.el.style.bottom = `${window.innerHeight - anchorRect.top + 4}px`;
    this.clampToViewport(anchorRect);
  }

  /** Clamp the picker within the viewport, flipping or pinning as needed. */
  private clampToViewport(anchorRect: DOMRect): void {
    const rect = this.el.getBoundingClientRect();
    const vh = window.innerHeight;
    const vw = window.innerWidth;

    // Vertical: if above-anchor placement bleeds past top, try below
    if (rect.top < 0) {
      this.el.style.bottom = "auto";
      this.el.style.top = `${anchorRect.bottom + 4}px`;
    }

    // Re-check after potential flip — if still overflowing, pin to viewport edge
    const adjusted = this.el.getBoundingClientRect();
    if (adjusted.bottom > vh) {
      this.el.style.bottom = "8px";
      this.el.style.top = "auto";
    }
    if (adjusted.top < 0) {
      this.el.style.top = "8px";
      this.el.style.bottom = "auto";
    }

    // Horizontal
    if (rect.right > vw) {
      this.el.style.left = `${vw - rect.width - 8}px`;
    }
    if (rect.left < 0) {
      this.el.style.left = "8px";
    }
  }

  hide(): void {
    this.el.style.display = "none";
    this.exitSuggestionMode();
  }

  get visible(): boolean {
    return this.el.style.display !== "none";
  }

  isInteracting(): boolean {
    return this.pendingInteraction || this.el.contains(document.activeElement);
  }

  /**
   * Update displayed date suggestions.
   * Called by the editor on each keystroke while @ search is active.
   * Pass an empty array or null to exit suggestion mode.
   */
  updateSuggestions(suggestions: DateSuggestion[] | null): void {
    if (!suggestions || suggestions.length === 0) {
      this.exitSuggestionMode();
      return;
    }

    this.enterSuggestionMode(suggestions);
  }

  /**
   * Programmatically set the role (due/scheduled/event).
   * Used by inline syntax detection (e.g., @due(...) sets role to "due").
   */
  setRole(role: DateRole): void {
    if (this.blockType === "paragraph" && (role === "due" || role === "scheduled")) {
      return; // Paragraphs only support "event" role
    }
    this.selectedRole = role;
    this.renderRoleTabs();
  }

  /**
   * Programmatically confirm the current suggestion (like pressing Enter).
   * Used by inline syntax auto-confirm (typing the closing paren).
   * If in suggestion mode with suggestions, selects the highlighted one.
   * If a pending date is set, confirms it.
   */
  confirmSelection(): void {
    if (this.inSuggestionMode && this.suggestions.length > 0) {
      this.setPendingDate(this.suggestions[this.suggestionIndex].isoDate);
      this.confirmDate();
    } else if (this.pendingDate) {
      this.confirmDate();
    }
  }

  /** Handle keyboard events. Returns true if the event was consumed. */
  handleKeyDown(e: KeyboardEvent): boolean {
    if (e.key === "Escape") {
      e.preventDefault();
      this.onClose();
      return true;
    }

    if (e.key === "Enter" && !this.inSuggestionMode && this.pendingDate) {
      e.preventDefault();
      this.confirmDate();
      return true;
    }

    if (this.inSuggestionMode && this.suggestions.length > 0) {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        this.suggestionIndex = (this.suggestionIndex + 1) % this.suggestions.length;
        this.updateSuggestionSelection();
        return true;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        this.suggestionIndex = (this.suggestionIndex - 1 + this.suggestions.length) % this.suggestions.length;
        this.updateSuggestionSelection();
        return true;
      }
      if (e.key === "Enter" || e.key === "Tab") {
        e.preventDefault();
        // Set as pending, then confirm
        this.setPendingDate(this.suggestions[this.suggestionIndex].isoDate);
        this.confirmDate();
        return true;
      }
    }

    // Let other keys pass through to BlockController for text input
    return false;
  }

  destroy(): void {
    this.el.remove();
  }

  // ── Role tabs ──

  private renderRoleTabs(): void {
    this.roleTabBar.innerHTML = "";

    // For paragraphs, only "event" is valid — hide the tab bar entirely
    if (this.blockType === "paragraph") {
      this.roleTabBar.style.display = "none";
      return;
    }
    this.roleTabBar.style.display = "";

    const roles: Array<{ key: DateRole; label: string }> = [
      { key: "due", label: "Due" },
      { key: "scheduled", label: "Scheduled" },
      { key: "event", label: "Event" },
    ];

    for (const { key, label } of roles) {
      const tab = document.createElement("button");
      tab.type = "button";
      tab.classList.add("blx-date-picker-role-tab");
      if (key === this.selectedRole) {
        tab.classList.add("blx-date-picker-role-active");
      }
      tab.textContent = label;
      tab.addEventListener("click", () => {
        this.selectedRole = key;
        this.renderRoleTabs();
      });
      this.roleTabBar.appendChild(tab);
    }
  }

  // ── Confirm / Cancel ──

  private confirmDate(): void {
    if (!this.pendingDate) return;

    const recurrence: Recurrence | undefined = this.repeatEnabled ? {
      interval: this.repeatInterval,
      unit: this.repeatUnit,
      fromCompletion: this.fromCompletion || undefined,
    } : undefined;

    this.onSelect(this.pendingDate, this.selectedRole, recurrence);
  }

  private updateConfirmState(): void {
    this.tickBtn.disabled = !this.pendingDate;
    this.repeatToggleBtn.disabled = !this.pendingDate;
    this.updateRepeatLabel();
  }

  private formatRecurrenceLabel(): string {
    if (!this.repeatEnabled) return "Repeat";
    const unit = this.repeatInterval === 1
      ? this.repeatUnit
      : this.repeatUnit + "s";
    return this.repeatInterval === 1
      ? `Every ${unit}`
      : `Every ${this.repeatInterval} ${unit}`;
  }

  private updateRepeatLabel(): void {
    const span = this.repeatToggleBtn.querySelector("span");
    if (span) span.textContent = this.formatRecurrenceLabel();
  }

  private setPendingDate(iso: string): void {
    this.pendingDate = iso;
    this.updateConfirmState();
    this.renderCalendar();

    // Navigate calendar to show the pending date's month
    const [y, m] = iso.split("-").map(Number);
    const pendingMonth = new Date(y, m - 1, 1);
    if (pendingMonth.getFullYear() !== this.currentMonth.getFullYear() ||
        pendingMonth.getMonth() !== this.currentMonth.getMonth()) {
      this.currentMonth = pendingMonth;
      this.renderCalendar();
    }

    // Update repeat config date chip if visible
    if (this.showingRepeatConfig) {
      this.buildRepeatConfig();
    }
  }

  // ── Repeat config ──

  private toggleRepeatConfig(): void {
    this.showingRepeatConfig = !this.showingRepeatConfig;
    this.repeatEnabled = this.showingRepeatConfig;
    this.updateRepeatSection();
  }

  private updateRepeatSection(): void {
    if (this.showingRepeatConfig) {
      this.buildRepeatConfig();
      this.repeatConfigEl.style.display = "";
      this.calendarSection.style.display = "none";
      this.repeatToggleBtn.classList.add("blx-date-picker-repeat-active");
    } else {
      this.repeatConfigEl.style.display = "none";
      this.calendarSection.style.display = "";
      this.repeatToggleBtn.classList.remove("blx-date-picker-repeat-active");
    }
    this.updateRepeatLabel();
  }

  /** Format pending date as "Wed, Mar 25" for the repeat config chip. */
  private formatDateChip(iso: string): string {
    const [y, m, d] = iso.split("-").map(Number);
    const dt = new Date(y, m - 1, d);
    return `${DAY_NAMES_SHORT[dt.getDay()]}, ${MONTH_NAMES_SHORT[dt.getMonth()]} ${d}`;
  }

  private buildRepeatConfig(): void {
    this.repeatConfigEl.innerHTML = "";

    // Date chip — shows selected date, click to return to calendar
    if (this.pendingDate) {
      const dateChip = document.createElement("button");
      dateChip.type = "button";
      dateChip.classList.add("blx-date-picker-date-chip");
      dateChip.innerHTML = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="18" rx="2" ry="2"></rect><line x1="16" y1="2" x2="16" y2="6"></line><line x1="8" y1="2" x2="8" y2="6"></line><line x1="3" y1="10" x2="21" y2="10"></line></svg><span>${this.formatDateChip(this.pendingDate)}</span><svg class="blx-date-picker-date-chip-edit" width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"></path><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"></path></svg>`;
      dateChip.title = "Change date";
      dateChip.addEventListener("click", () => {
        this.showingRepeatConfig = false;
        this.updateRepeatSection();
      });
      this.repeatConfigEl.appendChild(dateChip);
    }

    // "Every [N] [unit]" row
    const row = document.createElement("div");
    row.classList.add("blx-date-picker-repeat-row");

    const everyLabel = document.createElement("span");
    everyLabel.classList.add("blx-date-picker-repeat-label");
    everyLabel.textContent = "Every";
    row.appendChild(everyLabel);

    const numInput = document.createElement("input");
    numInput.type = "number";
    numInput.min = "1";
    numInput.max = "365";
    numInput.value = String(this.repeatInterval);
    numInput.classList.add("blx-date-picker-repeat-num");
    numInput.addEventListener("change", () => {
      const val = parseInt(numInput.value, 10);
      if (!isNaN(val) && val >= 1) {
        this.repeatInterval = val;
      } else {
        numInput.value = String(this.repeatInterval);
      }
      this.updateRepeatLabel();
    });
    numInput.addEventListener("input", () => {
      const val = parseInt(numInput.value, 10);
      if (!isNaN(val) && val >= 1) {
        this.repeatInterval = val;
        this.updateRepeatLabel();
      }
    });
    row.appendChild(numInput);

    const unitSelect = document.createElement("select");
    unitSelect.classList.add("blx-date-picker-repeat-unit");
    const units: Array<{ value: Recurrence["unit"]; label: string; labelPlural: string }> = [
      { value: "day", label: "day", labelPlural: "days" },
      { value: "week", label: "week", labelPlural: "weeks" },
      { value: "month", label: "month", labelPlural: "months" },
      { value: "year", label: "year", labelPlural: "years" },
    ];
    for (const u of units) {
      const opt = document.createElement("option");
      opt.value = u.value;
      opt.textContent = this.repeatInterval === 1 ? u.label : u.labelPlural;
      if (u.value === this.repeatUnit) opt.selected = true;
      unitSelect.appendChild(opt);
    }
    unitSelect.addEventListener("change", () => {
      this.repeatUnit = unitSelect.value as Recurrence["unit"];
      this.updateRepeatLabel();
    });
    row.appendChild(unitSelect);

    this.repeatConfigEl.appendChild(row);

    // "Start counting from completion" checkbox
    const checkRow = document.createElement("label");
    checkRow.classList.add("blx-date-picker-repeat-check");

    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.checked = this.fromCompletion;
    checkbox.addEventListener("change", () => {
      this.fromCompletion = checkbox.checked;
    });
    checkRow.appendChild(checkbox);

    const checkLabel = document.createElement("span");
    checkLabel.textContent = "From completion date";
    checkRow.appendChild(checkLabel);

    this.repeatConfigEl.appendChild(checkRow);
  }

  // ── Suggestion mode ──

  private enterSuggestionMode(suggestions: DateSuggestion[]): void {
    this.inSuggestionMode = true;
    this.suggestions = suggestions;
    this.suggestionIndex = 0;

    // Hide calendar UI
    this.calendarSection.style.display = "none";
    this.footerBar.style.display = "none";
    this.repeatConfigEl.style.display = "none";
    this.removeBtn.style.display = "none";

    // Show and render suggestion list
    this.suggestionList.style.display = "";
    this.renderSuggestions();
  }

  private exitSuggestionMode(): void {
    this.inSuggestionMode = false;
    this.suggestions = [];
    this.suggestionIndex = 0;
    this.suggestionList.style.display = "none";

    // Show calendar UI
    this.calendarSection.style.display = "";
    this.footerBar.style.display = "";
    // removeBtn visibility is controlled by show()
  }

  private renderSuggestions(): void {
    this.suggestionList.innerHTML = "";

    if (this.suggestions.length === 0) {
      const empty = document.createElement("div");
      empty.classList.add("blx-date-picker-suggestion-empty");
      empty.textContent = "No matching dates";
      this.suggestionList.appendChild(empty);
      return;
    }

    for (let i = 0; i < this.suggestions.length; i++) {
      const s = this.suggestions[i];
      const item = document.createElement("button");
      item.type = "button";
      item.classList.add("blx-date-picker-suggestion-item");
      if (i === this.suggestionIndex) {
        item.classList.add("blx-date-picker-suggestion-selected");
      }

      const label = document.createElement("span");
      label.classList.add("blx-date-picker-suggestion-label");
      label.textContent = s.label;

      const desc = document.createElement("span");
      desc.classList.add("blx-date-picker-suggestion-date");
      desc.textContent = s.description;

      item.appendChild(label);
      item.appendChild(desc);

      item.addEventListener("click", () => {
        this.setPendingDate(s.isoDate);
        this.confirmDate();
      });

      this.suggestionList.appendChild(item);
    }
  }

  private updateSuggestionSelection(): void {
    const items = this.suggestionList.querySelectorAll(".blx-date-picker-suggestion-item");
    items.forEach((el, i) => {
      el.classList.toggle("blx-date-picker-suggestion-selected", i === this.suggestionIndex);
    });
  }

  // ── Calendar ──

  private navigateMonth(delta: number): void {
    this.currentMonth.setMonth(this.currentMonth.getMonth() + delta);
    this.renderCalendar();
  }

  private renderCalendar(): void {
    const year = this.currentMonth.getFullYear();
    const month = this.currentMonth.getMonth();

    this.monthLabel.textContent = `${MONTH_NAMES_FULL[month]} ${year}`;

    this.calendarGrid.innerHTML = "";

    const firstDay = new Date(year, month, 1).getDay(); // 0=Sun
    const daysInMonth = new Date(year, month + 1, 0).getDate();

    const today = formatAgendaDateISO(new Date());

    // Padding for days before the 1st
    for (let i = 0; i < firstDay; i++) {
      const pad = document.createElement("span");
      pad.classList.add("blx-date-picker-pad");
      this.calendarGrid.appendChild(pad);
    }

    for (let d = 1; d <= daysInMonth; d++) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.classList.add("blx-date-picker-day");
      btn.textContent = String(d);

      const iso = formatAgendaDateISO(new Date(year, month, d));
      btn.dataset.date = iso;

      if (iso === today) {
        btn.classList.add("blx-date-picker-today");
      }
      if (iso === this.pendingDate) {
        btn.classList.add("blx-date-picker-selected");
      }

      btn.addEventListener("click", () => {
        this.setPendingDate(iso);
      });

      this.calendarGrid.appendChild(btn);
    }
  }
}
