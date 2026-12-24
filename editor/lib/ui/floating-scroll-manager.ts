/**
 * Manages scroll-aware positioning for all floating UI elements.
 *
 * Each floating UI registers when it opens and unregisters when it
 * closes. A single capture-phase scroll listener handles repositioning,
 * hiding when the anchor scrolls off-screen, and re-showing when it
 * scrolls back.
 */

/**
 * Registration record for a floating element managed by {@link FloatingScrollManager}.
 *
 * Register when the floating element becomes visible; unregister when it hides.
 */
export interface FloatingRegistration {
  /** Unique key (e.g. "inline-toolbar", "slash-menu") */
  key: string;
  /** Element whose viewport visibility determines show/hide */
  anchorEl: HTMLElement;
  /** Called on scroll when anchor is in viewport — receives fresh anchor rect */
  onReposition: (anchorRect: DOMRect) => void;
  /** Called when anchor scrolls out of viewport */
  onScrollOut: () => void;
  /** Called when anchor scrolls back into viewport */
  onScrollIn: () => void;
}

interface RegistrationState {
  reg: FloatingRegistration;
  wasVisible: boolean;
}

export class FloatingScrollManager {
  private registrations = new Map<string, RegistrationState>();
  private scrollHandler: (() => void) | null = null;

  /**
   * Register a floating element for scroll-aware management.
   * The element's visibility state is captured immediately; callbacks will fire
   * on subsequent scroll events.
   * @param reg - The registration record describing the floating element and its callbacks.
   */
  register(reg: FloatingRegistration): void {
    const wasVisible = isInViewport(reg.anchorEl);
    this.registrations.set(reg.key, { reg, wasVisible });
    this.ensureScrollListener();
  }

  /**
   * Unregister a floating element by key.
   * Removes the global scroll listener when no registrations remain.
   * @param key - The key used when calling {@link register}.
   */
  unregister(key: string): void {
    this.registrations.delete(key);
    if (this.registrations.size === 0) {
      this.removeScrollListener();
    }
  }

  /**
   * Unregister all floating elements and remove the scroll listener.
   * Call when the editor or owning component is destroyed.
   */
  destroy(): void {
    this.registrations.clear();
    this.removeScrollListener();
  }

  private ensureScrollListener(): void {
    if (this.scrollHandler) return;
    this.scrollHandler = () => this.handleScroll();
    window.addEventListener("scroll", this.scrollHandler, true);
  }

  private removeScrollListener(): void {
    if (!this.scrollHandler) return;
    window.removeEventListener("scroll", this.scrollHandler, true);
    this.scrollHandler = null;
  }

  private handleScroll(): void {
    // Iterate a snapshot so callbacks can safely unregister during iteration
    for (const state of Array.from(this.registrations.values())) {
      const { reg } = state;
      const rect = reg.anchorEl.getBoundingClientRect();
      const visible = rect.bottom > 0 && rect.top < window.innerHeight;

      if (visible) {
        if (state.wasVisible) {
          reg.onReposition(rect);
        } else {
          state.wasVisible = true;
          reg.onScrollIn();
        }
      } else {
        if (state.wasVisible) {
          state.wasVisible = false;
          reg.onScrollOut();
        }
      }
    }
  }
}

function isInViewport(el: HTMLElement): boolean {
  const rect = el.getBoundingClientRect();
  return rect.bottom > 0 && rect.top < window.innerHeight;
}
