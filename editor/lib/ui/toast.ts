/**
 * Toast notification widget.
 *
 * Displays brief, auto-dismissing notifications at the bottom-center of the
 * viewport. Uses static factory methods — callers never manage instances.
 *
 * Two aria-live containers are maintained:
 * - Polite container (info/success): does not interrupt screen readers
 * - Assertive container (error): interrupts screen readers immediately
 *
 * Both containers are created lazily on first use and persist indefinitely
 * so that aria-live regions are pre-registered before content is injected
 * (which is required for reliable screen reader announcements).
 *
 * @example
 * Toast.show("File saved");
 * Toast.show("Connection failed", { type: "error" });
 * Toast.show("Copied!", { type: "success", duration: 2000 });
 */

/** Visual variant of a toast notification. */
export type ToastType = "info" | "error" | "success";

/** Options for {@link Toast.show}. */
export interface ToastShowOptions {
  /** Toast variant (default: "info"). */
  type?: ToastType;
  /** Auto-dismiss duration in milliseconds (default: 4000). */
  duration?: number;
}

export class Toast {
  /** Polite aria-live container (info / success toasts). Created on first use. */
  private static container: HTMLElement | null = null;
  /** Assertive aria-live container (error toasts). Created on first use. */
  private static assertiveContainer: HTMLElement | null = null;

  // Private constructor — only static methods are public API.
  private constructor() {}

  /**
   * Display a toast notification.
   *
   * @param message - Text content to show in the toast.
   * @param opts - Optional configuration.
   */
  static show(message: string, opts?: ToastShowOptions): void {
    const type: ToastType = opts?.type ?? "info";
    const duration: number = opts?.duration ?? 4000;

    const container = Toast.getOrCreateContainer(type);

    const toast = document.createElement("div");
    toast.classList.add("blx-toast", `blx-toast-${type}`);
    toast.textContent = message;

    // Click-to-dismiss
    toast.addEventListener("click", () => Toast.dismiss(toast));

    container.appendChild(toast);

    // Auto-dismiss after duration
    const timer = setTimeout(() => Toast.dismiss(toast), duration);

    // If click dismisses the toast, clear the auto-dismiss timer to avoid a
    // double-dismiss attempt (the element will already be removed).
    toast.addEventListener(
      "click",
      () => clearTimeout(timer),
      { once: true }
    );
  }

  // ── Private helpers ─────────────────────────────────────────────

  /**
   * Return the appropriate aria-live container for the given toast type,
   * creating and appending it to document.body if it doesn't exist yet.
   *
   * The container is created BEFORE any toast is appended so that
   * screen readers register the live region in advance.
   */
  private static getOrCreateContainer(type: ToastType): HTMLElement {
    const isAssertive = type === "error";

    if (isAssertive) {
      if (!Toast.assertiveContainer || !Toast.assertiveContainer.isConnected) {
        Toast.assertiveContainer = Toast.createContainer("assertive");
      }
      return Toast.assertiveContainer;
    }

    if (!Toast.container || !Toast.container.isConnected) {
      Toast.container = Toast.createContainer("polite");
    }
    return Toast.container;
  }

  /**
   * Create a new toast container element and append it to document.body.
   */
  private static createContainer(
    liveness: "polite" | "assertive"
  ): HTMLElement {
    const el = document.createElement("div");
    el.classList.add("blx-toast-container");
    el.setAttribute("aria-live", liveness);
    el.setAttribute("aria-relevant", "additions");
    el.setAttribute("aria-atomic", "false");
    document.body.appendChild(el);
    return el;
  }

  /**
   * Dismiss a toast element with an exit animation.
   * Removes the element from DOM after the animation completes.
   * If prefers-reduced-motion is set, removes immediately.
   */
  private static dismiss(toast: HTMLElement): void {
    if (!toast.isConnected) return;

    const prefersReducedMotion =
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    if (prefersReducedMotion) {
      toast.remove();
      return;
    }

    toast.classList.add("blx-toast-exit");
    toast.addEventListener("animationend", () => toast.remove(), { once: true });
  }
}
