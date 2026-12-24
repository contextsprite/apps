import type { BlockController } from "../block";

export interface BlockViewportOptions {
  /**
   * Number of pixels above/below the viewport to keep blocks fully active
   * (listeners attached, content visible). Defaults to 1x viewport height,
   * giving a total active zone of ~3x the viewport (1 above + visible + 1 below).
   *
   * Blocks outside this zone are *ejected*: listeners detached and the
   * browser skips painting via `content-visibility: hidden`. The DOM stays
   * intact so the container height is perfectly preserved — zero layout shift.
   */
  bufferPx?: number;

  /**
   * Estimated height in px for blocks whose content has not yet been
   * rendered. Used as `minHeight` on the container to maintain scroll
   * position stability. Default: 32
   */
  estimatedBlockHeight?: number;
}

/**
 * Manages virtual rendering of blocks using IntersectionObserver.
 *
 * Two-tier lifecycle:
 *
 * 1. **First mount** — Block has never been rendered. When it enters the
 *    buffer zone, `mountContent()` is called to run the plugin's `render()`
 *    and attach listeners. This is the only transition that may cause a
 *    layout shift (estimated height → real height); it is compensated
 *    with a scroll anchor.
 *
 * 2. **Eject / Restore** — Once rendered, blocks are never unmounted.
 *    When they leave the buffer, `ejectContent()` detaches listeners and
 *    sets `content-visibility: hidden` (browser skips painting but
 *    remembers the size). When they re-enter, `restoreContent()` reverses
 *    this. Because the DOM is untouched, there is zero layout shift.
 *
 * When IntersectionObserver is unavailable (e.g. jsdom in tests), all blocks
 * are mounted immediately, preserving existing behavior.
 */
export class BlockViewport {
  private observer: IntersectionObserver | null = null;
  private controllers = new Map<string, BlockController>();
  private forceMounted = new Set<string>();
  /** Measured content heights — used as `minHeight` for blocks that have
   *  never been rendered, so first-mount layout shifts are minimized. */
  private heightCache = new Map<string, number>();
  private readonly blocksContainer: HTMLElement;
  private readonly estimatedHeight: number;
  private readonly hasIO: boolean;
  /** Guard against re-entrant intersection callbacks caused by scrollBy */
  private handlingIntersection = false;

  /** Callback invoked after a batch of blocks is mounted by the viewport */
  onContentMounted: ((blockId: string) => void) | null = null;

  constructor(
    container: HTMLElement,
    options?: BlockViewportOptions,
  ) {
    this.blocksContainer = container;
    // Default buffer: 1x viewport height ≈ 3x total active zone.
    // Fall back to 800px for environments without window (tests).
    const bufferPx = options?.bufferPx ??
      (typeof window !== "undefined" ? window.innerHeight : 800);
    this.estimatedHeight = options?.estimatedBlockHeight ?? 32;
    this.hasIO = typeof IntersectionObserver !== "undefined";

    if (this.hasIO) {
      this.observer = new IntersectionObserver(
        this.handleIntersection,
        {
          // null root = browser viewport
          root: null,
          rootMargin: `${bufferPx}px 0px ${bufferPx}px 0px`,
        },
      );
    }
  }

  /**
   * Register a block controller with the viewport manager.
   * If IntersectionObserver is available, the block is observed and content
   * is mounted lazily. Otherwise, content is mounted immediately.
   */
  register(controller: BlockController): void {
    this.controllers.set(controller.blockId, controller);

    if (this.observer) {
      if (!controller.contentRendered) {
        const h = this.heightCache.get(controller.blockId) ?? this.estimatedHeight;
        controller.container.style.minHeight = `${h}px`;
      }
      this.observer.observe(controller.container);
    } else {
      // No IntersectionObserver (jsdom) → mount immediately
      if (!controller.contentRendered) {
        controller.mountContent();
      }
    }
  }

  /**
   * Register multiple block controllers in a single batch.
   * More efficient than individual register() calls during initial load.
   */
  registerBatch(controllers: BlockController[]): void {
    for (const ctrl of controllers) {
      this.controllers.set(ctrl.blockId, ctrl);
    }

    if (this.observer) {
      for (const ctrl of controllers) {
        if (!ctrl.contentRendered) {
          const h = this.heightCache.get(ctrl.blockId) ?? this.estimatedHeight;
          ctrl.container.style.minHeight = `${h}px`;
        }
        this.observer.observe(ctrl.container);
      }
    } else {
      for (const ctrl of controllers) {
        if (!ctrl.contentRendered) {
          ctrl.mountContent();
        }
      }
    }
  }

  /** Unregister a block and stop observing it */
  unregister(blockId: string): void {
    const ctrl = this.controllers.get(blockId);
    if (ctrl && this.observer) {
      this.observer.unobserve(ctrl.container);
    }
    this.controllers.delete(blockId);
    this.forceMounted.delete(blockId);
  }

  /**
   * Ensure a block's content is mounted and active (e.g., before focusing
   * or searching). The block is also marked as force-mounted so it won't
   * be ejected when scrolling away.
   */
  ensureMounted(blockId: string): void {
    const ctrl = this.controllers.get(blockId);
    if (!ctrl) { this.forceMounted.add(blockId); return; }

    if (!ctrl.contentRendered) {
      // First mount
      ctrl.mountContent();
      const h = ctrl.container.offsetHeight;
      if (h > 0) this.heightCache.set(blockId, h);
      ctrl.container.style.minHeight = "";
      this.onContentMounted?.(blockId);
    } else {
      // Might be ejected — restore
      ctrl.restoreContent();
    }
    this.forceMounted.add(blockId);
  }

  /**
   * Remove the force-mount flag from a block. If the block is outside the
   * viewport buffer, it may be ejected on the next intersection check.
   */
  releaseForceMounted(blockId: string): void {
    this.forceMounted.delete(blockId);
  }

  /** Whether a block is currently content-mounted */
  isContentMounted(blockId: string): boolean {
    return this.controllers.get(blockId)?.contentRendered ?? false;
  }

  /** Whether a block is force-mounted (won't be ejected by intersection) */
  isForceMounted(blockId: string): boolean {
    return this.forceMounted.has(blockId);
  }

  /**
   * Synchronously mount content for all blocks currently visible in the
   * viewport. Call this after the initial block load to avoid a flash of
   * empty containers.
   */
  mountInitialViewport(): void {
    if (!this.hasIO) return; // Already mounted everything

    for (const ctrl of this.controllers.values()) {
      if (ctrl.contentRendered) continue;
      if (this.isInViewport(ctrl.container)) {
        ctrl.mountContent();
        const h = ctrl.container.offsetHeight;
        if (h > 0) this.heightCache.set(ctrl.blockId, h);
        ctrl.container.style.minHeight = "";
        this.onContentMounted?.(ctrl.blockId);
      }
    }

    // Update placeholder heights for unmounted blocks using measured average
    this.updateEstimatedHeights();
  }

  /**
   * Ensure a block is mounted, then scroll its container into view.
   */
  scrollIntoView(blockId: string, behavior: ScrollBehavior = "smooth"): void {
    this.ensureMounted(blockId);
    const ctrl = this.controllers.get(blockId);
    if (!ctrl) return;
    const el = ctrl.container;
    if (typeof el.scrollIntoView !== "function") return;
    el.scrollIntoView({ behavior: "instant", block: "nearest" });
    if (behavior === "smooth") {
      requestAnimationFrame(() => {
        el.scrollIntoView({ behavior: "smooth", block: "nearest" });
      });
    }
  }

  /**
   * Recalculate the average height from measured blocks and apply it to
   * all never-rendered block placeholders.
   */
  private updateEstimatedHeights(): void {
    if (this.heightCache.size === 0) return;
    let sum = 0;
    for (const h of this.heightCache.values()) sum += h;
    const avg = Math.round(sum / this.heightCache.size);
    if (avg <= this.estimatedHeight) return;

    for (const ctrl of this.controllers.values()) {
      if (!ctrl.contentRendered && !this.heightCache.has(ctrl.blockId)) {
        ctrl.container.style.minHeight = `${avg}px`;
      }
    }
  }

  destroy(): void {
    if (this.observer) {
      this.observer.disconnect();
      this.observer = null;
    }
    this.controllers.clear();
    this.forceMounted.clear();
    this.heightCache.clear();
    this.onContentMounted = null;
  }

  /** Check if an element is within the viewport (synchronous fallback) */
  private isInViewport(el: HTMLElement): boolean {
    try {
      const rect = el.getBoundingClientRect();
      if (rect.height === 0 && rect.width === 0 && rect.top === 0) return true;
      const viewHeight = window.innerHeight || document.documentElement.clientHeight;
      return rect.bottom >= 0 && rect.top <= viewHeight;
    } catch {
      return true;
    }
  }

  private handleIntersection = (entries: IntersectionObserverEntry[]): void => {
    // Guard: scrollBy compensation can trigger new intersection callbacks
    // on the next frame. Skip those to prevent a feedback loop.
    if (this.handlingIntersection) return;

    const toFirstMount: BlockController[] = [];
    const toRestore: BlockController[] = [];
    const toEject: BlockController[] = [];

    for (const entry of entries) {
      const blockId = (entry.target as HTMLElement).dataset?.blockId;
      if (!blockId) continue;

      const ctrl = this.controllers.get(blockId);
      if (!ctrl) continue;

      if (entry.isIntersecting) {
        if (!ctrl.contentRendered) {
          // Never rendered — needs first mount
          toFirstMount.push(ctrl);
        } else {
          // Was ejected — just restore listeners + visibility
          toRestore.push(ctrl);
        }
      } else {
        // Exiting the buffer zone — eject (detach listeners, hide paint)
        if (ctrl.contentRendered && !this.forceMounted.has(blockId)) {
          toEject.push(ctrl);
        }
      }
    }

    if (toFirstMount.length === 0 && toRestore.length === 0 && toEject.length === 0) return;

    this.handlingIntersection = true;

    // ── First mounts (may cause layout shift — use scroll anchor) ────
    if (toFirstMount.length > 0) {
      const anchorEl = this.pickScrollAnchor();
      const anchorTop = anchorEl ? anchorEl.getBoundingClientRect().top : 0;

      for (const ctrl of toFirstMount) {
        ctrl.mountContent();
      }

      // Cache real heights and clear placeholder minHeight now that
      // content is rendered and we're about to compensate the scroll.
      for (const ctrl of toFirstMount) {
        const h = ctrl.container.offsetHeight;
        if (h > 0) this.heightCache.set(ctrl.blockId, h);
        ctrl.container.style.minHeight = "";
      }

      // Compensate scroll position for layout shift from first mounts
      if (anchorEl) {
        const delta = anchorEl.getBoundingClientRect().top - anchorTop;
        if (Math.abs(delta) > 0.5) {
          window.scrollBy(0, delta);
        }
      }

      this.updateEstimatedHeights();
      this.onContentMounted?.(toFirstMount[toFirstMount.length - 1].blockId);
    }

    // ── Restores (zero layout shift — no compensation needed) ────────
    for (const ctrl of toRestore) {
      ctrl.restoreContent();
    }

    // ── Ejects — batch height reads then writes to avoid layout thrash ─
    if (toEject.length > 0) {
      // Read phase: capture heights before any DOM changes
      const heights = toEject.map(ctrl => ctrl.container.offsetHeight);
      // Write phase: eject with pre-read heights
      for (let i = 0; i < toEject.length; i++) {
        toEject[i].ejectContent(heights[i]);
      }
    }

    // Release the guard after a frame so intersection callbacks triggered
    // by our scrollBy are suppressed, but subsequent real scrolls work.
    requestAnimationFrame(() => {
      this.handlingIntersection = false;
    });
  };

  /**
   * Find a block container visible in the viewport to use as a scroll anchor.
   */
  private pickScrollAnchor(): HTMLElement | null {
    try {
      const rect = this.blocksContainer.getBoundingClientRect();
      const x = rect.left + rect.width / 2;
      const y = window.innerHeight / 2;
      const el = document.elementFromPoint(x, y);
      return (el?.closest?.("[data-block-id]") as HTMLElement) ?? null;
    } catch {
      return null;
    }
  }
}
