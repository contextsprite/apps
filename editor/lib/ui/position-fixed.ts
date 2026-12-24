/**
 * Shared positioning utility for floating UI elements.
 * Sets `position: fixed` and places the element relative to an anchor rect,
 * flipping vertically if it overflows and clamping horizontally.
 * Constrains max-height to available viewport space so menus scroll
 * instead of bleeding outside the viewport.
 */

/** Options for {@link positionFixed}. */
export interface PositionFixedOptions {
  /** Pixel gap between anchor and element (default: 4) */
  gap?: number;
  /** Horizontal alignment relative to anchor (default: "start") */
  align?: "start" | "center";
  /** Preferred vertical placement (default: "below") */
  placement?: "above" | "below";
  /** Viewport edge padding in px (default: 4) */
  viewportPadding?: number;
  /**
   * Called after final placement is determined.
   * Receives the actual placement used (`"above"` or `"below"`), which may
   * differ from `options.placement` if a flip was necessary.
   */
  onPlaced?: (placement: "above" | "below") => void;
}

/**
 * Position `el` with `position: fixed` relative to `anchor`.
 *
 * Measures the element and places it in a single synchronous pass so the
 * final position is painted on the first frame (no flash/jump).
 *
 * @param el - The floating element to position (must be in the DOM and visible).
 * @param anchor - The anchor bounding rect (e.g. from `getBoundingClientRect()`).
 * @param options - Placement preferences and callbacks.
 */
export function positionFixed(
  el: HTMLElement,
  anchor: DOMRect,
  options?: PositionFixedOptions,
): void {
  const gap = options?.gap ?? 4;
  const align = options?.align ?? "start";
  const preferred = options?.placement ?? "below";
  const pad = options?.viewportPadding ?? 4;

  el.style.position = "fixed";

  // Set initial left so the element lays out at roughly the right width
  if (align === "center") {
    el.style.left = `${anchor.left + anchor.width / 2}px`;
  } else {
    el.style.left = `${anchor.left}px`;
  }

  // Use visualViewport when available so floating elements stay inside
  // the visible area on mobile (window.innerHeight is the layout viewport
  // and does not shrink when the on-screen keyboard opens).
  const vp = window.visualViewport;
  const vh = vp ? vp.height : window.innerHeight;
  const rect = el.getBoundingClientRect();
  let finalPlacement = preferred;

  const spaceBelow = vh - anchor.bottom - gap - pad;
  const spaceAbove = anchor.top - gap - pad;

  if (preferred === "below") {
    if (rect.height <= spaceBelow) {
      // Fits below — keep it
      el.style.top = `${anchor.bottom + gap}px`;
    } else if (spaceAbove > spaceBelow) {
      // More room above — flip
      finalPlacement = "above";
      if (spaceAbove < rect.height) el.style.maxHeight = `${spaceAbove}px`;
      const h = Math.min(rect.height, spaceAbove);
      el.style.top = `${anchor.top - h - gap}px`;
    } else {
      // Below is best (or equal) — constrain height
      if (spaceBelow < rect.height) el.style.maxHeight = `${spaceBelow}px`;
      el.style.top = `${anchor.bottom + gap}px`;
    }
  } else {
    // preferred === "above"
    if (rect.height <= spaceAbove) {
      // Fits above
      el.style.top = `${anchor.top - rect.height - gap}px`;
    } else if (spaceBelow > spaceAbove) {
      // More room below — flip
      finalPlacement = "below";
      if (spaceBelow < rect.height) el.style.maxHeight = `${spaceBelow}px`;
      el.style.top = `${anchor.bottom + gap}px`;
    } else {
      // Above is best — constrain height
      if (spaceAbove < rect.height) el.style.maxHeight = `${spaceAbove}px`;
      const h = Math.min(rect.height, spaceAbove);
      el.style.top = `${anchor.top - h - gap}px`;
    }
  }

  // Horizontal: center alignment needs centering offset
  let left: number;
  if (align === "center") {
    left = anchor.left + (anchor.width - rect.width) / 2;
  } else {
    left = anchor.left;
  }

  // Clamp to viewport edges (use visualViewport width when available)
  const vw = vp ? vp.width : window.innerWidth;
  left = Math.max(pad, Math.min(left, vw - rect.width - pad));
  el.style.left = `${left}px`;

  options?.onPlaced?.(finalPlacement);
}
