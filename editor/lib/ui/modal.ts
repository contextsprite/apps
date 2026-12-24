/**
 * Modal dialog widget.
 *
 * Provides both static factory helpers (Modal.confirm, Modal.alert) and an
 * instance-based API (new Modal()) for custom content dialogs.
 *
 * Uses the native `<dialog>` element with `showModal()` for:
 * - Built-in focus trap (browser-managed)
 * - Top-layer rendering (above all other content)
 * - Native Escape key handling
 *
 * Accessibility:
 * - `role="dialog"` + `aria-modal="true"` on the dialog element
 * - `aria-labelledby` points to the title element when a title is provided
 * - Scroll lock applied to body while dialog is open
 * - Focus returned to triggering element on close
 *
 * @example
 * // Confirm dialog
 * const confirmed = await Modal.confirm("Delete this block?", { title: "Confirm Delete" });
 *
 * // Alert dialog
 * await Modal.alert("Your changes have been saved.");
 *
 * // Custom content modal
 * const modal = new Modal({ title: "Settings" });
 * modal.contentEl.appendChild(myForm);
 * modal.open();
 */

/** Construction / configuration options for Modal instances and static helpers. */
export interface ModalOptions {
  /** Dialog title displayed in a header `<h3>`. Used for `aria-labelledby`. */
  title?: string;
  /** Additional CSS class for the dialog element. */
  className?: string;
  /** Whether a click on the backdrop area closes the dialog (default: true). */
  closeOnBackdropClick?: boolean;
}

/** Counter for generating unique element IDs. */
let _idCounter = 0;

function uniqueId(prefix: string): string {
  return `${prefix}-${++_idCounter}`;
}

export class Modal {
  /** The native `<dialog>` element. */
  readonly dialogEl: HTMLDialogElement;

  /**
   * Container element for custom content.
   * Append child elements here when using the instance API.
   */
  readonly contentEl: HTMLElement;

  private opts: Required<ModalOptions>;
  private previousFocus: Element | null = null;

  // ── Constructor (instance API) ──────────────────────────────────

  /**
   * Create a new Modal instance for custom content dialogs.
   * The dialog is NOT appended to the DOM until `.open()` is called.
   *
   * @param options - Modal configuration.
   */
  constructor(options: ModalOptions = {}) {
    this.opts = {
      title: "",
      className: "",
      closeOnBackdropClick: true,
      ...options,
    };

    this.dialogEl = Modal.buildDialog(
      this.opts.title ? { title: this.opts.title } : undefined,
      this.opts.className
    );

    // Expose the body element for consumer content
    this.contentEl =
      (this.dialogEl.querySelector(".blx-modal-body") as HTMLElement) ??
      this.dialogEl;

    if (this.opts.closeOnBackdropClick) {
      Modal.attachBackdropListener(this.dialogEl, () => {
        this.close();
      });
    }

    // Remove scroll lock when dialog closes via Escape or programmatic close()
    this.dialogEl.addEventListener("close", () => {
      Modal.removeScrollLock();
    });
  }

  /**
   * Open the modal: append to DOM, apply scroll lock, call showModal().
   * Records the currently focused element to restore focus on close.
   */
  open(): void {
    this.previousFocus = document.activeElement;

    if (!this.dialogEl.isConnected) {
      document.body.appendChild(this.dialogEl);
    }

    Modal.applyScrollLock();
    this.dialogEl.showModal();
  }

  /**
   * Close the modal programmatically.
   * Calls `dialog.close()` which fires the "close" event and removes scroll lock.
   */
  close(): void {
    this.dialogEl.close();

    if (this.previousFocus && "focus" in this.previousFocus) {
      (this.previousFocus as HTMLElement).focus();
    }
  }

  /**
   * Remove the dialog element from the DOM.
   * Should be called when you no longer need the modal instance.
   */
  destroy(): void {
    Modal.removeScrollLock();
    this.dialogEl.remove();
  }

  // ── Static factory helpers ──────────────────────────────────────

  /**
   * Show a confirmation dialog.
   *
   * @param message - Body text for the dialog.
   * @param opts - Optional title and configuration.
   * @returns Promise that resolves to `true` (confirmed) or `false` (cancelled).
   */
  static confirm(
    message: string,
    opts?: Pick<ModalOptions, "title" | "closeOnBackdropClick">
  ): Promise<boolean> {
    const previousFocus = document.activeElement;

    const dialog = Modal.buildDialog(opts, "blx-modal-confirm");
    const bodyEl = dialog.querySelector(".blx-modal-body") as HTMLElement;
    const footerEl = dialog.querySelector(".blx-modal-footer") as HTMLElement;

    // Message paragraph
    const msgEl = document.createElement("p");
    msgEl.style.margin = "0";
    msgEl.textContent = message;
    bodyEl.appendChild(msgEl);

    // Cancel button
    const cancelBtn = document.createElement("button");
    cancelBtn.type = "button";
    cancelBtn.classList.add("blx-modal-btn");
    cancelBtn.textContent = "Cancel";
    cancelBtn.addEventListener("click", () => dialog.close());

    // Confirm button
    const confirmBtn = document.createElement("button");
    confirmBtn.type = "button";
    confirmBtn.classList.add("blx-modal-btn", "blx-modal-btn-primary");
    confirmBtn.textContent = "Confirm";
    confirmBtn.addEventListener("click", () => dialog.close("confirm"));

    footerEl.appendChild(cancelBtn);
    footerEl.appendChild(confirmBtn);

    document.body.appendChild(dialog);
    Modal.applyScrollLock();

    if (opts?.closeOnBackdropClick !== false) {
      Modal.attachBackdropListener(dialog, () => dialog.close());
    }

    dialog.showModal();

    return new Promise<boolean>((resolve) => {
      dialog.addEventListener(
        "close",
        () => {
          const confirmed = dialog.returnValue === "confirm";
          Modal.removeScrollLock();
          dialog.remove();
          if (previousFocus && "focus" in previousFocus) {
            (previousFocus as HTMLElement).focus();
          }
          resolve(confirmed);
        },
        { once: true }
      );
    });
  }

  /**
   * Show an informational alert dialog with a single OK button.
   *
   * @param message - Body text for the dialog.
   * @param opts - Optional title.
   * @returns Promise that resolves when the dialog is dismissed.
   */
  static alert(
    message: string,
    opts?: Pick<ModalOptions, "title">
  ): Promise<void> {
    const previousFocus = document.activeElement;

    const dialog = Modal.buildDialog(opts, "blx-modal-alert");
    const bodyEl = dialog.querySelector(".blx-modal-body") as HTMLElement;
    const footerEl = dialog.querySelector(".blx-modal-footer") as HTMLElement;

    // Message paragraph
    const msgEl = document.createElement("p");
    msgEl.style.margin = "0";
    msgEl.textContent = message;
    bodyEl.appendChild(msgEl);

    // OK button
    const okBtn = document.createElement("button");
    okBtn.type = "button";
    okBtn.classList.add("blx-modal-btn", "blx-modal-btn-primary");
    okBtn.textContent = "OK";
    okBtn.addEventListener("click", () => dialog.close("ok"));

    footerEl.appendChild(okBtn);

    document.body.appendChild(dialog);
    Modal.applyScrollLock();
    dialog.showModal();

    return new Promise<void>((resolve) => {
      dialog.addEventListener(
        "close",
        () => {
          Modal.removeScrollLock();
          dialog.remove();
          if (previousFocus && "focus" in previousFocus) {
            (previousFocus as HTMLElement).focus();
          }
          resolve();
        },
        { once: true }
      );
    });
  }

  // ── Private shared helpers ──────────────────────────────────────

  /**
   * Build a `<dialog>` element with the standard modal structure:
   * optional header (if title provided), body div, footer div.
   * Sets ARIA attributes: role, aria-modal, aria-labelledby.
   */
  private static buildDialog(
    opts?: Pick<ModalOptions, "title">,
    extraClass?: string
  ): HTMLDialogElement {
    const dialog = document.createElement("dialog");
    dialog.classList.add("blx-modal");
    if (extraClass) dialog.classList.add(extraClass);

    dialog.setAttribute("role", "dialog");
    dialog.setAttribute("aria-modal", "true");

    if (opts?.title) {
      const headerId = uniqueId("blx-modal-title");
      const header = document.createElement("div");
      header.classList.add("blx-modal-header");

      const titleEl = document.createElement("h3");
      titleEl.id = headerId;
      titleEl.textContent = opts.title;
      header.appendChild(titleEl);

      dialog.setAttribute("aria-labelledby", headerId);
      dialog.appendChild(header);
    }

    const body = document.createElement("div");
    body.classList.add("blx-modal-body");
    dialog.appendChild(body);

    const footer = document.createElement("div");
    footer.classList.add("blx-modal-footer");
    dialog.appendChild(footer);

    return dialog;
  }

  /**
   * Attach a backdrop click listener to a dialog.
   * Backdrop clicks are detected by checking if the click target is the dialog
   * element itself (not a child — those have a different target).
   */
  private static attachBackdropListener(
    dialog: HTMLDialogElement,
    onBackdropClick: () => void
  ): void {
    dialog.addEventListener("click", (e: MouseEvent) => {
      if (e.target === dialog) {
        onBackdropClick();
      }
    });
  }

  /**
   * Apply scroll lock: hide body overflow and compensate for scrollbar width
   * to prevent layout shift.
   */
  private static applyScrollLock(): void {
    const scrollbarWidth =
      typeof window !== "undefined"
        ? window.innerWidth - document.documentElement.clientWidth
        : 0;
    document.body.style.overflow = "hidden";
    if (scrollbarWidth > 0) {
      document.body.style.paddingInlineEnd = `${scrollbarWidth}px`;
    }
  }

  /**
   * Remove scroll lock previously applied by applyScrollLock().
   */
  private static removeScrollLock(): void {
    document.body.style.overflow = "";
    document.body.style.paddingInlineEnd = "";
  }
}

// Re-export opts type convenience
export type { ModalOptions as ModalConfirmOptions };
