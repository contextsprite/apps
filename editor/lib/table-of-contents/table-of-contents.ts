import type { Block } from "../types";

/**
 * Extract a leading emoji from a string, if present.
 * Matches extended pictographic characters including ZWJ sequences.
 */
function leadingEmoji(text: string): string | null {
  if (!text) return null;
  const match = text.match(
    /^(\p{Extended_Pictographic}(\u{FE0F}|\u{200D}\p{Extended_Pictographic})*)/u,
  );
  return match?.[0] || null;
}

interface TocEntry {
  blockId: string;
  level: number;
  title: string;
  emoji: string | null;
}

// ── Size tables ─────────────────────────────────────────────
// Three tiers per level: REST → ACTIVE → BROWSE
// REST:   not hovered, compact minimap
// ACTIVE: hovered over TOC container, all entries grow uniformly
// BROWSE: mouse over a specific entry, that entry pops dramatically

/** Widths at rest (not hovered) */
const REST_W: Record<number, number> = { 1: 16, 2: 12, 3: 9, 4: 6 };
/** Widths when widget is active (hovered) */
const ACTIVE_W: Record<number, number> = { 1: 24, 2: 18, 3: 13, 4: 9 };
/** Widths when browsing directly over an entry */
const BROWSE_W: Record<number, number> = { 1: 48, 2: 38, 3: 28, 4: 18 };

/** Heights at rest */
const REST_H: Record<number, number> = { 1: 2.5, 2: 2, 3: 1.5, 4: 1.25 };
/** Heights when widget is active */
const ACTIVE_H: Record<number, number> = { 1: 3, 2: 2.5, 3: 2, 4: 1.5 };
/** Heights when browsing directly over an entry */
const BROWSE_H: Record<number, number> = { 1: 5, 2: 4, 3: 3.5, 4: 2.5 };

/** Radius in pixels around the cursor that triggers browse magnification */
const MAGNIFY_RADIUS = 100;
/** Half-gap at rest */
const REST_HALF_GAP = 1.5;
/** Half-gap when widget is active */
const ACTIVE_HALF_GAP = 4;
/** Half-gap when browsing directly over an entry */
const BROWSE_HALF_GAP = 10;

/**
 * Table of Contents widget — a minimap-style navigation rail on the right
 * side of the editor. Shows tiny right-aligned lines at rest. On hover,
 * entries expand into labeled pills with genie magnification that pops
 * the entry nearest to the cursor.
 */
export class TableOfContents {
  private readonly container: HTMLElement;
  private readonly track: HTMLElement;
  private readonly editorRoot: HTMLElement;
  private readonly getBlocks: () => ReadonlyArray<Block>;
  private readonly onNavigate: (blockId: string) => void;
  private activeBlockId: string | null = null;
  private entries: TocEntry[] = [];
  private entryEls: HTMLElement[] = [];
  private updateTimer: ReturnType<typeof setTimeout> | null = null;
  private scrollRaf: number | null = null;
  private scrollParent: HTMLElement | Window | null = null;
  private scrollHandler: (() => void) | null = null;
  private moveRaf: number | null = null;
  private lastMouseY = -9999;
  /** Timestamp until which scroll-based active tracking is suppressed (after click nav) */
  private scrollLockUntil = 0;
  /** Whether the mouse is currently over the TOC container */
  private isHovered = false;

  constructor(
    editorRoot: HTMLElement,
    getBlocks: () => ReadonlyArray<Block>,
    onNavigate: (blockId: string) => void,
  ) {
    this.editorRoot = editorRoot;
    this.getBlocks = getBlocks;
    this.onNavigate = onNavigate;

    // Build outer container
    this.container = document.createElement("div");
    this.container.className = "blx-toc";
    this.container.setAttribute("role", "navigation");
    this.container.setAttribute("aria-label", "Table of contents");

    // Build sticky track
    this.track = document.createElement("div");
    this.track.className = "blx-toc-track";
    this.container.appendChild(this.track);

    // Append as child of editorRoot (sibling of .blx-gutter and .blx-blocks)
    this.editorRoot.appendChild(this.container);

    // Handle clicks on entries via event delegation
    this.track.addEventListener("click", this.handleClick);

    // Set up scroll-based active heading tracking
    this.setupScrollTracking();

    // Set up hover-based magnification
    this.container.addEventListener("mouseenter", this.handleMouseEnter);
    this.container.addEventListener("mouseleave", this.handleMouseLeave);
    this.container.addEventListener("mousemove", this.handleMouseMove, {
      passive: true,
    });

    // Initial render
    this.update();
  }

  /**
   * Scan blocks for headings and rebuild the ToC entries.
   * Debounced when called repeatedly (e.g. rapid typing).
   */
  update(): void {
    if (this.updateTimer !== null) {
      clearTimeout(this.updateTimer);
    }
    this.updateTimer = setTimeout(() => {
      this.updateTimer = null;
      this.rebuild();
    }, 80);
  }

  /**
   * Highlight a specific entry as the active heading.
   */
  setActiveHeading(blockId: string | null): void {
    if (blockId === this.activeBlockId) return;
    this.activeBlockId = blockId;
    this.applyActiveClass();
  }

  /**
   * Hide the widget.
   */
  hide(): void {
    this.container.style.display = "none";
  }

  /**
   * Show the widget.
   */
  show(): void {
    this.container.style.display = "";
  }

  /**
   * Clean up DOM and listeners.
   */
  destroy(): void {
    if (this.updateTimer !== null) {
      clearTimeout(this.updateTimer);
      this.updateTimer = null;
    }
    if (this.scrollRaf !== null) {
      cancelAnimationFrame(this.scrollRaf);
      this.scrollRaf = null;
    }
    if (this.moveRaf !== null) {
      cancelAnimationFrame(this.moveRaf);
      this.moveRaf = null;
    }
    if (this.scrollHandler && this.scrollParent) {
      this.scrollParent.removeEventListener("scroll", this.scrollHandler);
      this.scrollHandler = null;
      this.scrollParent = null;
    }
    this.container.removeEventListener("mouseenter", this.handleMouseEnter);
    this.container.removeEventListener("mouseleave", this.handleMouseLeave);
    this.container.removeEventListener("mousemove", this.handleMouseMove);
    this.track.removeEventListener("click", this.handleClick);
    this.container.remove();
  }

  // ── Private ─────────────────────────────────────────────────────

  private rebuild(): void {
    const blocks = this.getBlocks();
    this.entries = [];

    for (const block of blocks) {
      if (block.type !== "heading") continue;
      const level = (block.metadata as { level?: number }).level ?? 1;
      const text = block.content.text;
      const emoji = leadingEmoji(text);
      this.entries.push({
        blockId: block.id,
        level,
        title: text,
        emoji,
      });
    }

    // Toggle visibility: hide when no headings
    if (this.entries.length === 0) {
      this.container.classList.add("blx-toc-empty");
    } else {
      this.container.classList.remove("blx-toc-empty");
    }

    // Rebuild DOM
    this.track.innerHTML = "";
    this.entryEls = [];
    for (const entry of this.entries) {
      const btn = document.createElement("button");
      btn.className = `blx-toc-entry blx-toc-entry-${entry.level}`;
      btn.dataset.blockId = entry.blockId;
      btn.type = "button";

      // Label comes first in DOM (left side), but is invisible by default
      const label = document.createElement("span");
      label.className = "blx-toc-label";
      label.textContent = entry.title;
      btn.appendChild(label);

      if (entry.emoji) {
        const emojiEl = document.createElement("span");
        emojiEl.className = "blx-toc-emoji";
        emojiEl.textContent = entry.emoji;
        btn.appendChild(emojiEl);
      }

      // Line is last in DOM (right side, flush to edge)
      const line = document.createElement("span");
      line.className = "blx-toc-line";
      btn.appendChild(line);

      this.track.appendChild(btn);
      this.entryEls.push(btn);
    }

    this.applyActiveClass();
    // Re-apply magnification at current mouse pos
    this.applyMagnification();
  }

  private applyActiveClass(): void {
    for (const el of this.entryEls) {
      if (el.dataset.blockId === this.activeBlockId) {
        el.classList.add("blx-toc-entry-active");
      } else {
        el.classList.remove("blx-toc-entry-active");
      }
    }
  }

  private handleClick = (e: Event): void => {
    // The fisheye magnification shifts entry positions as the cursor moves,
    // so e.target may not be the entry the user intended. Instead, find
    // the entry whose vertical center is closest to the click Y coordinate.
    const me = e as MouseEvent;
    const cy = me.clientY;
    let bestEl: HTMLElement | null = null;
    let bestDist = Infinity;
    for (const el of this.entryEls) {
      const rect = el.getBoundingClientRect();
      const mid = rect.top + rect.height / 2;
      const dist = Math.abs(cy - mid);
      if (dist < bestDist) {
        bestDist = dist;
        bestEl = el;
      }
    }
    if (!bestEl?.dataset.blockId) return;
    this.setActiveHeading(bestEl.dataset.blockId);
    // Suppress scroll-based tracking while the scroll animation settles
    this.scrollLockUntil = Date.now() + 800;
    this.onNavigate(bestEl.dataset.blockId);
    this.pulseBlock(bestEl.dataset.blockId);
  };

  /**
   * Briefly pulse the background of a heading block to confirm navigation.
   */
  private pulseBlock(blockId: string): void {
    const blocksContainer =
      this.editorRoot.querySelector(".blx-blocks") as HTMLElement | null;
    if (!blocksContainer) return;
    const blockEl = blocksContainer.querySelector(
      `[data-block-id="${blockId}"]`,
    );
    if (!blockEl) return;
    // Pulse the contentEditable child (the heading element) rather than the
    // full-width block container, so the highlight hugs the text area.
    const target = blockEl.querySelector("[contenteditable]") ?? blockEl;
    target.classList.remove("blx-toc-pulse");
    // Force reflow so re-adding the class restarts the animation
    void (target as HTMLElement).offsetWidth;
    target.classList.add("blx-toc-pulse");
    target.addEventListener(
      "animationend",
      () => target.classList.remove("blx-toc-pulse"),
      { once: true },
    );
  }

  // ── Hover magnification ─────────────────────────────────────

  private handleMouseEnter = (): void => {
    this.isHovered = true;
    this.container.classList.add("blx-toc-hovered");
    this.applyMagnification();
  };

  private handleMouseLeave = (): void => {
    this.isHovered = false;
    this.container.classList.remove("blx-toc-hovered");
    this.applyMagnification();
  };

  private handleMouseMove = (e: MouseEvent): void => {
    this.lastMouseY = e.clientY;

    if (this.moveRaf !== null) return;
    this.moveRaf = requestAnimationFrame(() => {
      this.moveRaf = null;
      this.applyMagnification();
    });
  };

  private applyMagnification(): void {
    const n = this.entryEls.length;
    if (n === 0) return;

    const my = this.lastMouseY;
    // p = 1 when hovered, 0 when not
    const p = this.isHovered ? 1 : 0;
    const sigma = MAGNIFY_RADIUS * 0.4;

    // Track which entry is closest to cursor (for label reveal)
    let bestBrowseIdx = -1;
    let bestBrowseVal = 0;

    for (let i = 0; i < n; i++) {
      const el = this.entryEls[i];
      const line = el.querySelector(".blx-toc-line") as HTMLElement;
      if (!line) continue;

      const entry = this.entries[i];
      const level = entry.level;

      // Browse factor: Gaussian bell curve per entry (only when hovered)
      let browse = 0;
      if (this.isHovered) {
        const entryRect = el.getBoundingClientRect();
        const entryCenterY = entryRect.top + entryRect.height / 2;
        const dy = Math.abs(my - entryCenterY);
        browse = Math.exp(-(dy * dy) / (2 * sigma * sigma));
        if (browse > bestBrowseVal) {
          bestBrowseVal = browse;
          bestBrowseIdx = i;
        }
      }

      // Sizes: REST → ACTIVE (driven by hover) → BROWSE (driven by gaussian)
      const rw = REST_W[level] ?? 16;
      const aw = ACTIVE_W[level] ?? 24;
      const bw = BROWSE_W[level] ?? 48;
      const w = rw + (aw - rw) * p + (bw - aw) * browse;

      const rh = REST_H[level] ?? 2.5;
      const ah = ACTIVE_H[level] ?? 3;
      const bh = BROWSE_H[level] ?? 5;
      const h = rh + (ah - rh) * p + (bh - ah) * browse;

      line.style.width = `${w}px`;
      line.style.height = `${h}px`;

      // Opacity
      const restOp = level === 1 ? 0.45 : level === 2 ? 0.35 : level === 3 ? 0.25 : 0.18;
      const activeOp = level === 1 ? 0.5 : level === 2 ? 0.4 : level === 3 ? 0.3 : 0.22;
      const browseOp = level === 1 ? 0.9 : level === 2 ? 0.8 : level === 3 ? 0.65 : 0.5;
      const isActive = el.dataset.blockId === this.activeBlockId;
      let opacity = restOp + (activeOp - restOp) * p + (browseOp - activeOp) * browse;
      if (isActive) opacity = Math.max(opacity, activeOp + (1 - activeOp) * p);
      line.style.opacity = String(opacity);

      // Gap
      const halfGap =
        REST_HALF_GAP +
        (ACTIVE_HALF_GAP - REST_HALF_GAP) * p +
        (BROWSE_HALF_GAP - ACTIVE_HALF_GAP) * browse;
      el.style.paddingTop = `${halfGap}px`;
      el.style.paddingBottom = `${halfGap}px`;
    }

    // Show label only on the entry nearest to cursor (matches click behavior)
    for (let i = 0; i < n; i++) {
      if (i === bestBrowseIdx) {
        this.entryEls[i].classList.add("blx-toc-entry-browsed");
      } else {
        this.entryEls[i].classList.remove("blx-toc-entry-browsed");
      }
    }
  }

  // ── Scroll tracking ─────────────────────────────────────────────

  /**
   * Set up scroll-based active heading tracking.
   * Find the scroll parent and listen for scroll events.
   */
  private setupScrollTracking(): void {
    // Find the scrollable ancestor
    this.scrollParent = this.findScrollParent(this.editorRoot);

    this.scrollHandler = () => {
      if (this.scrollRaf !== null) return;
      this.scrollRaf = requestAnimationFrame(() => {
        this.scrollRaf = null;
        this.computeActiveHeading();
      });
    };

    this.scrollParent.addEventListener("scroll", this.scrollHandler, {
      passive: true,
    });
  }

  /**
   * Find the nearest scrollable ancestor, or fall back to window.
   */
  private findScrollParent(el: HTMLElement): HTMLElement | Window {
    let current: HTMLElement | null = el.parentElement;
    while (current) {
      const overflow = getComputedStyle(current).overflowY;
      if (overflow === "auto" || overflow === "scroll") {
        return current;
      }
      current = current.parentElement;
    }
    return window;
  }

  /**
   * Determine which heading is currently "active" based on scroll position.
   * Skipped briefly after click-navigation so the clicked heading stays active.
   */
  private computeActiveHeading(): void {
    // After click-navigation, suppress scroll tracking so the clicked
    // heading stays active while the scroll animation settles.
    if (Date.now() < this.scrollLockUntil) return;

    if (this.entries.length === 0) {
      this.setActiveHeading(null);
      return;
    }

    const blocksContainer =
      this.editorRoot.querySelector(".blx-blocks") as HTMLElement | null;
    if (!blocksContainer) return;

    const sp = this.scrollParent!;
    const isWindow = sp instanceof Window;
    const scrollTop = isWindow ? window.scrollY : (sp as HTMLElement).scrollTop;
    const clientH = isWindow
      ? window.innerHeight
      : (sp as HTMLElement).clientHeight;
    const scrollH = isWindow
      ? document.documentElement.scrollHeight
      : (sp as HTMLElement).scrollHeight;
    const spTop = isWindow
      ? 0
      : (sp as HTMLElement).getBoundingClientRect().top;

    // At the very top → pick the first heading
    if (scrollTop <= 2) {
      this.setActiveHeading(this.entries[0].blockId);
      return;
    }

    // At the very bottom → pick the last heading
    if (scrollTop + clientH >= scrollH - 2) {
      this.setActiveHeading(this.entries[this.entries.length - 1].blockId);
      return;
    }

    // Reference line: 1/4 down the viewport (tighter than 1/3)
    const viewportRef = isWindow
      ? scrollTop + clientH * 0.25
      : scrollTop + spTop + clientH * 0.25;

    let activeId: string | null = null;

    for (const entry of this.entries) {
      const blockEl = blocksContainer.querySelector(
        `[data-block-id="${entry.blockId}"]`,
      ) as HTMLElement | null;
      if (!blockEl) continue;

      const rect = blockEl.getBoundingClientRect();
      const absoluteTop = isWindow
        ? rect.top + scrollTop
        : rect.top + scrollTop - spTop;

      if (absoluteTop <= viewportRef) {
        activeId = entry.blockId;
      }
    }

    if (activeId === null && this.entries.length > 0) {
      activeId = this.entries[0].blockId;
    }

    this.setActiveHeading(activeId);
  }
}
