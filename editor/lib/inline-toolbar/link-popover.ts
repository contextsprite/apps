/**
 * Small floating input for entering/editing link URLs.
 * Displayed below the inline toolbar or selection.
 */

import { Popover } from "../ui/popover";

export class LinkPopover {
  private popover: Popover;
  private input: HTMLInputElement;
  private applyBtn: HTMLButtonElement;
  private removeBtn: HTMLButtonElement;
  private onApply: (url: string) => void;
  private onRemove: () => void;
  private onClose: () => void;

  constructor(
    onApply: (url: string) => void,
    onRemove: () => void,
    onClose: () => void,
  ) {
    this.onApply = onApply;
    this.onRemove = onRemove;
    this.onClose = onClose;

    this.popover = new Popover({ className: "blx-link-popover" });
    this.popover.onHide = () => this.onClose();

    this.input = document.createElement("input");
    this.input.type = "url";
    this.input.classList.add("blx-link-popover-input");
    this.input.placeholder = "Paste or type a URL...";
    this.input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        this.submit();
      }
      if (e.key === "Escape") {
        e.preventDefault();
        this.hide();
      }
      // Stop propagation to prevent the editor from intercepting these keys
      e.stopPropagation();
    });

    this.applyBtn = document.createElement("button");
    this.applyBtn.type = "button";
    this.applyBtn.classList.add("blx-link-popover-btn", "blx-link-popover-apply");
    this.applyBtn.textContent = "Apply";
    this.applyBtn.addEventListener("mousedown", (e) => e.preventDefault());
    this.applyBtn.addEventListener("click", (e) => {
      e.preventDefault();
      this.submit();
    });

    this.removeBtn = document.createElement("button");
    this.removeBtn.type = "button";
    this.removeBtn.classList.add("blx-link-popover-btn", "blx-link-popover-remove");
    this.removeBtn.textContent = "Remove";
    this.removeBtn.addEventListener("mousedown", (e) => e.preventDefault());
    this.removeBtn.addEventListener("click", (e) => {
      e.preventDefault();
      this.onRemove();
      this.hide();
    });

    const row = document.createElement("div");
    row.classList.add("blx-link-popover-row");
    row.appendChild(this.input);
    row.appendChild(this.applyBtn);
    row.appendChild(this.removeBtn);
    this.popover.el.appendChild(row);
  }

  get element(): HTMLElement {
    return this.popover.el;
  }

  get visible(): boolean {
    return this.popover.visible;
  }

  /**
   * Show the popover at a position relative to a given rect.
   * Pre-fills the URL if editing an existing link.
   */
  show(anchorRect: DOMRect, existingUrl?: string): void {
    this.input.value = existingUrl ?? "";
    this.removeBtn.style.display = existingUrl ? "" : "none";

    this.popover.show(anchorRect);

    // Focus input after positioning (rAF to wait for positionFixed)
    requestAnimationFrame(() => {
      this.input.focus();
    });
  }

  hide(): void {
    this.popover.hide();
  }

  destroy(): void {
    this.popover.destroy();
  }

  private submit(): void {
    const url = this.input.value.trim();
    if (url) {
      this.onApply(url);
    }
    this.hide();
  }
}
