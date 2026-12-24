/**
 * Reusable floating container with positioning and dismiss logic.
 * Content is appended by the consumer via `popover.el`.
 *
 * Used internally by LinkPopover, HighlightPicker, and InlineToolbar.
 */

import { positionFixed } from "./position-fixed";
import { dismissOnClickOutside, type DismissHandle } from "./dismiss";

/** Construction options for {@link Popover}. */
export interface PopoverOptions {
  /** Additional CSS class (e.g. "blx-link-popover") */
  className?: string;
  /** CSS display value when shown (default: "flex") */
  displayMode?: string;
  /** Pixel gap between anchor and popover (default: 6) */
  gap?: number;
  /** Horizontal alignment (default: "center") */
  align?: "start" | "center";
  /** Preferred vertical placement (default: "below") */
  placement?: "above" | "below";
  /** Dismiss on click outside (default: true) */
  dismissOnClickOutside?: boolean;
  /** Dismiss on Escape key (default: true) */
  dismissOnEscape?: boolean;
}

export class Popover {
  /** The root DOM element of the popover. Append to document before calling {@link show}. */
  readonly el: HTMLElement;

  private _visible = false;
  private opts: PopoverOptions;
  private dismissHandle: DismissHandle | null = null;

  /** Called after the popover is hidden (by any means). */
  onHide: (() => void) | null = null;

  /**
   * Create a new Popover.
   * @param options - Optional configuration overrides.
   */
  constructor(options?: PopoverOptions) {
    this.opts = { ...options };

    this.el = document.createElement("div");
    this.el.classList.add("blx-popover");
    if (this.opts.className) {
      this.el.classList.add(this.opts.className);
    }
    this.el.style.display = "none";
  }

  /** Whether the popover is currently visible. */
  get visible(): boolean {
    return this._visible;
  }

  /**
   * Show the popover anchored to `anchorRect`.
   * Installs click-outside and/or Escape-key dismiss handlers as configured.
   * @param anchorRect - Bounding rect of the element to anchor to.
   */
  show(anchorRect: DOMRect): void {
    this.el.style.display = this.opts.displayMode ?? "flex";
    this._visible = true;

    this.positionTo(anchorRect);

    // Install dismiss handlers
    if (this.opts.dismissOnClickOutside !== false) {
      this.dismissHandle = dismissOnClickOutside(
        this.el,
        () => this.hide(),
        { escapeKey: this.opts.dismissOnEscape !== false },
      );
    } else if (this.opts.dismissOnEscape !== false) {
      // Escape-only dismiss (no click-outside)
      this.dismissHandle = dismissOnClickOutside(
        this.el,
        () => this.hide(),
        { escapeKey: true, defer: false },
      );
      // Override: we only want escape, not click-outside. The dismiss
      // utility installs both, so we need a different approach.
      // Actually, let's just install the escape handler directly.
      this.dismissHandle.remove();
      const keyHandler = (e: KeyboardEvent) => {
        if (e.key === "Escape") {
          this.hide();
        }
      };
      document.addEventListener("keydown", keyHandler, true);
      this.dismissHandle = {
        remove: () => document.removeEventListener("keydown", keyHandler, true),
      };
    }
  }

  /**
   * Reposition to a new anchor rect without toggling visibility or dismiss handlers.
   * No-op if the popover is not currently visible.
   * @param anchorRect - New bounding rect to anchor to.
   */
  reposition(anchorRect: DOMRect): void {
    if (!this._visible) return;
    this.positionTo(anchorRect);
  }

  private positionTo(anchorRect: DOMRect): void {
    positionFixed(this.el, anchorRect, {
      gap: this.opts.gap ?? 6,
      align: this.opts.align ?? "center",
      placement: this.opts.placement ?? "below",
    });
  }

  /**
   * Hide the popover and remove all dismiss handlers.
   * Fires {@link onHide} if it was previously visible.
   */
  hide(): void {
    if (!this._visible) return;
    this.el.style.display = "none";
    this._visible = false;
    this.dismissHandle?.remove();
    this.dismissHandle = null;
    this.onHide?.();
  }

  /** Hide the popover and remove its element from the DOM. */
  destroy(): void {
    this.hide();
    this.el.remove();
  }
}
