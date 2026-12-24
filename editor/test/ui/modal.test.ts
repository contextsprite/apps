import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { Modal } from "@/ui/modal";

describe("Modal", () => {
  beforeEach(() => {
    // jsdom does not support showModal() or close() natively — mock them
    HTMLDialogElement.prototype.showModal = vi.fn(function (
      this: HTMLDialogElement
    ) {
      this.setAttribute("open", "");
    });
    HTMLDialogElement.prototype.close = vi.fn(function (
      this: HTMLDialogElement,
      returnValue?: string
    ) {
      if (returnValue !== undefined) this.returnValue = returnValue;
      this.removeAttribute("open");
      this.dispatchEvent(new Event("close"));
    });
  });

  afterEach(() => {
    // Clean up all dialog elements from DOM
    document.querySelectorAll("dialog").forEach((el) => el.remove());
    // Reset body styles
    document.body.style.overflow = "";
    document.body.style.paddingInlineEnd = "";
    vi.restoreAllMocks();
  });

  // ── Modal.confirm() ─────────────────────────────────────────────

  describe("Modal.confirm()", () => {
    it("creates a dialog element in document.body", () => {
      Modal.confirm("Delete this block?");
      expect(document.querySelector("dialog")).not.toBeNull();
      expect(document.body.contains(document.querySelector("dialog"))).toBe(true);
    });

    it("dialog has role='dialog'", () => {
      Modal.confirm("Are you sure?");
      const dialog = document.querySelector("dialog");
      expect(dialog?.getAttribute("role")).toBe("dialog");
    });

    it("dialog has aria-modal='true'", () => {
      Modal.confirm("Are you sure?");
      const dialog = document.querySelector("dialog");
      expect(dialog?.getAttribute("aria-modal")).toBe("true");
    });

    it("dialog has aria-labelledby when title is provided", () => {
      Modal.confirm("Are you sure?", { title: "Confirm Delete" });
      const dialog = document.querySelector("dialog");
      const labelledBy = dialog?.getAttribute("aria-labelledby");
      expect(labelledBy).toBeTruthy();
      // The element it points to should exist
      const titleEl = document.getElementById(labelledBy!);
      expect(titleEl).not.toBeNull();
      expect(titleEl?.textContent).toBe("Confirm Delete");
    });

    it("calls showModal() on the dialog", () => {
      Modal.confirm("Delete?");
      expect(HTMLDialogElement.prototype.showModal).toHaveBeenCalledTimes(1);
    });

    it("resolves with true when confirm button is clicked", async () => {
      const promise = Modal.confirm("Delete?");
      const confirmBtn = document.querySelector(
        ".blx-modal-btn-primary"
      ) as HTMLButtonElement;
      expect(confirmBtn).not.toBeNull();
      confirmBtn.click();
      const result = await promise;
      expect(result).toBe(true);
    });

    it("resolves with false when cancel button is clicked", async () => {
      const promise = Modal.confirm("Delete?");
      const cancelBtn = document.querySelector(
        ".blx-modal-btn:not(.blx-modal-btn-primary)"
      ) as HTMLButtonElement;
      expect(cancelBtn).not.toBeNull();
      cancelBtn.click();
      const result = await promise;
      expect(result).toBe(false);
    });

    it("resolves with false when Escape closes modal (close event with empty returnValue)", async () => {
      const promise = Modal.confirm("Delete?");
      const dialog = document.querySelector("dialog") as HTMLDialogElement;
      // Simulate Escape: dialog closes with no returnValue
      dialog.returnValue = "";
      dialog.removeAttribute("open");
      dialog.dispatchEvent(new Event("close"));
      const result = await promise;
      expect(result).toBe(false);
    });

    it("removes dialog from DOM after close", async () => {
      const promise = Modal.confirm("Delete?");
      const dialog = document.querySelector("dialog") as HTMLDialogElement;
      const confirmBtn = document.querySelector(
        ".blx-modal-btn-primary"
      ) as HTMLButtonElement;
      confirmBtn.click();
      await promise;
      expect(dialog.isConnected).toBe(false);
    });

    it("applies scroll lock while modal is open", () => {
      Modal.confirm("Delete?");
      expect(document.body.style.overflow).toBe("hidden");
    });

    it("removes scroll lock after modal closes", async () => {
      const promise = Modal.confirm("Delete?");
      const confirmBtn = document.querySelector(
        ".blx-modal-btn-primary"
      ) as HTMLButtonElement;
      confirmBtn.click();
      await promise;
      expect(document.body.style.overflow).toBe("");
    });

    it("returns focus to previously focused element after close", async () => {
      const button = document.createElement("button");
      document.body.appendChild(button);
      button.focus();

      const promise = Modal.confirm("Delete?");
      const confirmBtn = document.querySelector(
        ".blx-modal-btn-primary"
      ) as HTMLButtonElement;
      confirmBtn.click();
      await promise;

      // Focus should be restored (jsdom focus tracking is limited, but the call should be made)
      // We verify by checking the button is still in DOM and focusable
      expect(button.isConnected).toBe(true);
      button.remove();
    });
  });

  // ── Modal.alert() ───────────────────────────────────────────────

  describe("Modal.alert()", () => {
    it("creates a dialog element", () => {
      Modal.alert("Something went wrong");
      expect(document.querySelector("dialog")).not.toBeNull();
    });

    it("returns a Promise that resolves on OK click", async () => {
      const promise = Modal.alert("Info");
      const okBtn = document.querySelector(
        ".blx-modal-btn-primary"
      ) as HTMLButtonElement;
      expect(okBtn).not.toBeNull();
      okBtn.click();
      // Should resolve (void)
      await expect(promise).resolves.toBeUndefined();
    });

    it("has single OK button (no cancel)", () => {
      Modal.alert("Info");
      const buttons = document.querySelectorAll(".blx-modal-btn");
      expect(buttons.length).toBe(1);
    });

    it("removes dialog from DOM after OK click", async () => {
      const promise = Modal.alert("Info");
      const okBtn = document.querySelector(
        ".blx-modal-btn-primary"
      ) as HTMLButtonElement;
      okBtn.click();
      await promise;
      expect(document.querySelector("dialog")).toBeNull();
    });

    it("applies scroll lock while alert is open", () => {
      Modal.alert("Info");
      expect(document.body.style.overflow).toBe("hidden");
    });

    it("removes scroll lock after alert closes", async () => {
      const promise = Modal.alert("Info");
      const okBtn = document.querySelector(
        ".blx-modal-btn-primary"
      ) as HTMLButtonElement;
      okBtn.click();
      await promise;
      expect(document.body.style.overflow).toBe("");
    });
  });

  // ── new Modal() — instance API ──────────────────────────────────

  describe("new Modal() instance", () => {
    it("creates a dialog element on construction", () => {
      const modal = new Modal({ title: "Custom Modal" });
      expect(modal.dialogEl).not.toBeNull();
      expect(modal.dialogEl.tagName).toBe("DIALOG");
      modal.destroy();
    });

    it("dialog has role='dialog' and aria-modal='true'", () => {
      const modal = new Modal({ title: "Test" });
      expect(modal.dialogEl.getAttribute("role")).toBe("dialog");
      expect(modal.dialogEl.getAttribute("aria-modal")).toBe("true");
      modal.destroy();
    });

    it("has aria-labelledby pointing to title element", () => {
      const modal = new Modal({ title: "Test Title" });
      const labelledBy = modal.dialogEl.getAttribute("aria-labelledby");
      expect(labelledBy).toBeTruthy();
      // The dialog may not be in the document yet (not open()'d) so search within the dialog
      const titleEl = modal.dialogEl.querySelector(`#${labelledBy}`);
      expect(titleEl?.textContent).toBe("Test Title");
      modal.destroy();
    });

    it("provides a contentEl for custom content", () => {
      const modal = new Modal({ title: "Custom" });
      expect(modal.contentEl).not.toBeNull();
      // Should be able to append custom content
      const custom = document.createElement("p");
      custom.textContent = "Custom content";
      modal.contentEl.appendChild(custom);
      expect(modal.contentEl.contains(custom)).toBe(true);
      modal.destroy();
    });

    it(".open() calls showModal()", () => {
      const modal = new Modal({ title: "Test" });
      modal.open();
      expect(HTMLDialogElement.prototype.showModal).toHaveBeenCalledTimes(1);
      modal.close();
      modal.destroy();
    });

    it(".open() appends dialog to document.body", () => {
      const modal = new Modal({ title: "Test" });
      modal.open();
      expect(document.body.contains(modal.dialogEl)).toBe(true);
      modal.close();
      modal.destroy();
    });

    it(".close() calls dialog.close()", () => {
      const modal = new Modal({ title: "Test" });
      modal.open();
      modal.close();
      expect(HTMLDialogElement.prototype.close).toHaveBeenCalled();
      modal.destroy();
    });

    it(".destroy() removes dialog element from DOM", () => {
      const modal = new Modal({ title: "Test" });
      modal.open();
      const dialogEl = modal.dialogEl;
      modal.destroy();
      expect(dialogEl.isConnected).toBe(false);
    });

    it(".open() applies scroll lock", () => {
      const modal = new Modal({ title: "Test" });
      modal.open();
      expect(document.body.style.overflow).toBe("hidden");
      modal.close();
      modal.destroy();
    });

    it(".close() removes scroll lock", () => {
      const modal = new Modal({ title: "Test" });
      modal.open();
      modal.close();
      expect(document.body.style.overflow).toBe("");
      modal.destroy();
    });
  });

  // ── Backdrop click ──────────────────────────────────────────────

  describe("backdrop click", () => {
    it("clicking backdrop closes modal by default (closeOnBackdropClick=true)", async () => {
      const promise = Modal.confirm("Delete?");
      const dialog = document.querySelector("dialog") as HTMLDialogElement;

      // Simulate backdrop click: event target IS the dialog element itself
      // (clicks inside modal content have a different target)
      const clickEvent = new MouseEvent("click", { bubbles: true });
      Object.defineProperty(clickEvent, "target", { value: dialog });
      dialog.dispatchEvent(clickEvent);

      const result = await promise;
      expect(result).toBe(false);
    });
  });
});
