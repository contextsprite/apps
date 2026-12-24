/**
 * Shared dismiss utility: click-outside + optional Escape key.
 * Used internally by Popover, and directly by BlockActionMenu.
 */

/**
 * Handle returned by {@link dismissOnClickOutside}.
 * Call {@link remove} to cancel all installed listeners.
 */
export interface DismissHandle {
  /** Cancel all event listeners installed by {@link dismissOnClickOutside}. */
  remove(): void;
}

/**
 * Install click-outside and optional Escape-key dismiss handlers for a floating element.
 *
 * The click-outside listener is installed via a capture-phase `mousedown` + `touchstart`
 * on `document`, so it fires before the element's own handlers. Use `defer: true`
 * (the default) to skip the listener installation for one tick, preventing the same
 * click that opened the element from immediately closing it.
 *
 * @param el - The floating element. Clicks inside it will NOT trigger dismiss.
 * @param onDismiss - Callback invoked when a dismiss condition is met.
 * @param options - Configuration options.
 * @returns A {@link DismissHandle} whose {@link DismissHandle.remove} cancels all listeners.
 */
export function dismissOnClickOutside(
  el: HTMLElement,
  onDismiss: () => void,
  options?: {
    /** Listen for Escape key (default: true) */
    escapeKey?: boolean;
    /** setTimeout(0) guard to avoid instant dismiss from triggering click (default: true) */
    defer?: boolean;
    /** Extra elements that should not trigger dismiss */
    ignoreElements?: HTMLElement[];
  },
): DismissHandle {
  const escapeKey = options?.escapeKey ?? true;
  const defer = options?.defer ?? true;

  let mouseHandler: ((e: MouseEvent | TouchEvent) => void) | null = null;
  let keyHandler: ((e: KeyboardEvent) => void) | null = null;
  let deferTimer: ReturnType<typeof setTimeout> | null = null;

  const cleanup = () => {
    // Cancel any pending deferred install so it doesn't add listeners
    // after cleanup (e.g. if close() is called before the timeout fires).
    if (deferTimer !== null) {
      clearTimeout(deferTimer);
      deferTimer = null;
    }
    if (mouseHandler) {
      document.removeEventListener("mousedown", mouseHandler, true);
      document.removeEventListener("touchstart", mouseHandler, true);
      mouseHandler = null;
    }
    if (keyHandler) {
      document.removeEventListener("keydown", keyHandler, true);
      keyHandler = null;
    }
  };

  mouseHandler = (e: MouseEvent | TouchEvent) => {
    const target = (e instanceof TouchEvent ? e.touches[0]?.target : e.target) as HTMLElement | null;
    if (!target) return;
    if (el.contains(target)) return;
    if (options?.ignoreElements?.some((ig) => ig.contains(target))) return;
    onDismiss();
  };

  if (escapeKey) {
    keyHandler = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onDismiss();
      }
    };
    document.addEventListener("keydown", keyHandler, true);
  }

  const install = () => {
    if (mouseHandler) {
      document.addEventListener("mousedown", mouseHandler, true);
      document.addEventListener("touchstart", mouseHandler, true);
    }
  };

  if (defer) {
    deferTimer = setTimeout(() => {
      deferTimer = null;
      install();
    }, 0);
  } else {
    install();
  }

  return { remove: cleanup };
}
