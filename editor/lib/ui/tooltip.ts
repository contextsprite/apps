/**
 * Accessible Tooltip widget.
 *
 * Shows a short text label near a trigger element on hover (with configurable
 * delay) or focus (immediately). Uses `positionFixed` for viewport-aware placement.
 *
 * Follows WAI-ARIA Tooltip pattern: the trigger gets `aria-describedby` pointing
 * to the tooltip element which has `role="tooltip"`. The tooltip element itself
 * is never focusable (`pointer-events: none` set in CSS).
 */

import { positionFixed } from "./position-fixed";

/** Construction options for {@link Tooltip}. */
export interface TooltipOptions {
  /** Tooltip text content. */
  content: string;
  /** Preferred placement relative to trigger (default: "above"). */
  placement?: "above" | "below";
  /** Show delay in ms on mouseenter (default: 350). Focus always shows instantly. */
  delay?: number;
}

export class Tooltip {
  /** The tooltip DOM element. Has `role="tooltip"` and class `blx-tooltip`. */
  readonly el: HTMLElement;

  private opts: Required<TooltipOptions>;
  private _visible = false;
  private trigger: HTMLElement | null = null;
  private showTimer: ReturnType<typeof setTimeout> | null = null;

  // Stored event listener references for cleanup
  private onMouseEnter: () => void;
  private onMouseLeave: () => void;
  private onFocus: () => void;
  private onBlur: () => void;
  private onKeyDown: (e: KeyboardEvent) => void;
  private onVisibilityChange: () => void;

  /**
   * Create a new Tooltip.
   * The element is appended to `document.body` immediately so it is available
   * for positioning. It starts hidden (`display: none`).
   * @param options - Tooltip configuration.
   */
  constructor(options: TooltipOptions) {
    this.opts = {
      placement: "above",
      delay: 350,
      ...options,
    };

    // Generate a unique id — use crypto.randomUUID if available, fall back to Math.random
    const id =
      typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
        ? `blx-tooltip-${crypto.randomUUID()}`
        : `blx-tooltip-${Math.random().toString(36).slice(2)}`;

    this.el = document.createElement("div");
    this.el.classList.add("blx-tooltip");
    this.el.setAttribute("role", "tooltip");
    this.el.id = id;
    this.el.textContent = options.content;
    this.el.style.display = "none";

    document.body.appendChild(this.el);

    // Pre-bind listeners so we can remove them later
    this.onMouseEnter = () => this.startShowTimer();
    this.onMouseLeave = () => this.cancelAndHide();
    this.onFocus = () => this.showNow();
    this.onBlur = () => this.hide();
    this.onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") this.hide();
    };
    this.onVisibilityChange = () => {
      if (document.hidden) this.hide();
    };
  }

  /**
   * Attach the tooltip to a trigger element.
   * Sets `aria-describedby` on the trigger and installs event listeners.
   * Call at most once per Tooltip instance — create a new Tooltip to re-attach.
   * @param trigger - The element that triggers the tooltip.
   */
  attachTo(trigger: HTMLElement): void {
    this.trigger = trigger;
    trigger.setAttribute("aria-describedby", this.el.id);

    trigger.addEventListener("mouseenter", this.onMouseEnter);
    trigger.addEventListener("mouseleave", this.onMouseLeave);
    trigger.addEventListener("focus", this.onFocus);
    trigger.addEventListener("blur", this.onBlur);
    trigger.addEventListener("keydown", this.onKeyDown);
    document.addEventListener("visibilitychange", this.onVisibilityChange);
  }

  /**
   * Update the tooltip's text content.
   * Can be called at any time, including while the tooltip is visible.
   * @param content - New text content.
   */
  updateContent(content: string): void {
    this.el.textContent = content;
  }

  /**
   * Remove the tooltip element from the DOM and clean up all event listeners
   * and timers. Removes `aria-describedby` from the trigger.
   * After calling destroy, do not use this Tooltip instance.
   */
  destroy(): void {
    this.cancelTimer();

    if (this.trigger) {
      this.trigger.removeEventListener("mouseenter", this.onMouseEnter);
      this.trigger.removeEventListener("mouseleave", this.onMouseLeave);
      this.trigger.removeEventListener("focus", this.onFocus);
      this.trigger.removeEventListener("blur", this.onBlur);
      this.trigger.removeEventListener("keydown", this.onKeyDown);
      this.trigger.removeAttribute("aria-describedby");
      this.trigger = null;
    }

    document.removeEventListener("visibilitychange", this.onVisibilityChange);
    this.el.remove();
  }

  // ── Private helpers ───────────────────────────────────────────

  private startShowTimer(): void {
    this.cancelTimer();
    this.showTimer = setTimeout(() => {
      this.showNow();
    }, this.opts.delay);
  }

  private cancelAndHide(): void {
    this.cancelTimer();
    this.hide();
  }

  private cancelTimer(): void {
    if (this.showTimer !== null) {
      clearTimeout(this.showTimer);
      this.showTimer = null;
    }
  }

  private showNow(): void {
    this.el.style.display = "block";
    this._visible = true;

    if (this.trigger) {
      positionFixed(this.el, this.trigger.getBoundingClientRect(), {
        placement: this.opts.placement,
        gap: 6,
      });
    }
  }

  private hide(): void {
    this.cancelTimer();
    this.el.style.display = "none";
    this._visible = false;
  }
}
