/**
 * Small floating popover showing color swatches for text highlighting.
 * Displayed below the inline toolbar or selection rect.
 */

import { Popover } from "../ui/popover";
import { iconHtml, X } from "../util/icons";

/** Predefined highlight colors available in the picker. */
export const HIGHLIGHT_COLORS = [
  { name: "yellow", label: "Yellow" },
  { name: "green", label: "Green" },
  { name: "blue", label: "Blue" },
  { name: "pink", label: "Pink" },
  { name: "orange", label: "Orange" },
  { name: "purple", label: "Purple" },
] as const;

export type HighlightColorName = (typeof HIGHLIGHT_COLORS)[number]["name"];

export class HighlightPicker {
  private popover: Popover;
  private onApply: (color: string) => void;
  private onRemove: () => void;
  private onClose: () => void;

  constructor(
    onApply: (color: string) => void,
    onRemove: () => void,
    onClose: () => void,
  ) {
    this.onApply = onApply;
    this.onRemove = onRemove;
    this.onClose = onClose;

    this.popover = new Popover({ className: "blx-highlight-picker" });
    this.popover.onHide = () => this.onClose();

    const row = document.createElement("div");
    row.classList.add("blx-highlight-picker-row");

    for (const color of HIGHLIGHT_COLORS) {
      const swatch = document.createElement("button");
      swatch.type = "button";
      swatch.classList.add("blx-highlight-swatch", `blx-highlight-swatch-${color.name}`);
      swatch.dataset.color = color.name;
      swatch.setAttribute("aria-label", color.label);
      swatch.title = color.label;
      swatch.addEventListener("mousedown", (e) => e.preventDefault());
      swatch.addEventListener("click", (e) => {
        e.preventDefault();
        this.onApply(color.name);
        this.hide();
      });
      row.appendChild(swatch);
    }

    // Remove highlight button
    const removeBtn = document.createElement("button");
    removeBtn.type = "button";
    removeBtn.classList.add("blx-highlight-swatch", "blx-highlight-swatch-remove");
    removeBtn.setAttribute("aria-label", "Remove highlight");
    removeBtn.title = "Remove highlight";
    removeBtn.innerHTML = iconHtml(X, 10);
    removeBtn.addEventListener("mousedown", (e) => e.preventDefault());
    removeBtn.addEventListener("click", (e) => {
      e.preventDefault();
      this.onRemove();
      this.hide();
    });
    row.appendChild(removeBtn);

    this.popover.el.appendChild(row);
  }

  get element(): HTMLElement {
    return this.popover.el;
  }

  get visible(): boolean {
    return this.popover.visible;
  }

  /**
   * Show the picker positioned relative to the given anchor rect.
   * Highlights the currently active color (if any).
   */
  show(anchorRect: DOMRect, activeColor?: string): void {
    // Update active state on swatches
    for (const swatch of this.popover.el.querySelectorAll<HTMLElement>(".blx-highlight-swatch")) {
      swatch.classList.toggle(
        "blx-highlight-swatch-active",
        !!activeColor && swatch.dataset.color === activeColor,
      );
    }

    this.popover.show(anchorRect);
  }

  hide(): void {
    this.popover.hide();
  }

  destroy(): void {
    this.popover.destroy();
  }
}
