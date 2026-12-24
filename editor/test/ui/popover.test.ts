import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { Popover } from "@/ui/popover";

describe("Popover", () => {
  let popover: Popover;

  beforeEach(() => {
    Object.defineProperty(window, "innerWidth", { value: 1024, writable: true });
    Object.defineProperty(window, "innerHeight", { value: 768, writable: true });
  });

  afterEach(() => {
    popover?.destroy();
  });

  describe("construction", () => {
    it("creates an element with blx-popover class", () => {
      popover = new Popover();
      expect(popover.el.classList.contains("blx-popover")).toBe(true);
    });

    it("starts hidden", () => {
      popover = new Popover();
      expect(popover.visible).toBe(false);
      expect(popover.el.style.display).toBe("none");
    });

    it("adds custom className", () => {
      popover = new Popover({ className: "blx-link-popover" });
      expect(popover.el.classList.contains("blx-link-popover")).toBe(true);
    });
  });

  describe("show/hide", () => {
    it("shows and becomes visible", () => {
      popover = new Popover();
      document.body.appendChild(popover.el);
      popover.show(new DOMRect(100, 100, 200, 30));
      expect(popover.visible).toBe(true);
    });

    it("uses flex display by default", () => {
      popover = new Popover();
      document.body.appendChild(popover.el);
      popover.show(new DOMRect(100, 100, 200, 30));
      expect(popover.el.style.display).toBe("flex");
    });

    it("uses custom displayMode", () => {
      popover = new Popover({ displayMode: "block" });
      document.body.appendChild(popover.el);
      popover.show(new DOMRect(100, 100, 200, 30));
      expect(popover.el.style.display).toBe("block");
    });

    it("hides and becomes invisible", () => {
      popover = new Popover();
      document.body.appendChild(popover.el);
      popover.show(new DOMRect(100, 100, 200, 30));
      popover.hide();
      expect(popover.visible).toBe(false);
      expect(popover.el.style.display).toBe("none");
    });

    it("calls onHide callback when hiding", () => {
      popover = new Popover();
      document.body.appendChild(popover.el);
      const onHide = vi.fn();
      popover.onHide = onHide;

      popover.show(new DOMRect(100, 100, 200, 30));
      popover.hide();

      expect(onHide).toHaveBeenCalledTimes(1);
    });

    it("does not call onHide when already hidden", () => {
      popover = new Popover();
      const onHide = vi.fn();
      popover.onHide = onHide;
      popover.hide(); // Already hidden
      expect(onHide).not.toHaveBeenCalled();
    });
  });

  describe("content mounting", () => {
    it("allows appending content to el", () => {
      popover = new Popover();
      const content = document.createElement("div");
      content.textContent = "Hello";
      popover.el.appendChild(content);

      expect(popover.el.children.length).toBe(1);
      expect(popover.el.textContent).toBe("Hello");
    });
  });

  describe("destroy", () => {
    it("hides and removes the element", () => {
      popover = new Popover();
      document.body.appendChild(popover.el);
      popover.show(new DOMRect(100, 100, 200, 30));
      popover.destroy();

      expect(popover.visible).toBe(false);
      expect(popover.el.parentElement).toBeNull();
    });
  });

  describe("escape key dismiss", () => {
    it("hides on Escape when dismissOnEscape is true (default)", () => {
      popover = new Popover();
      document.body.appendChild(popover.el);
      popover.show(new DOMRect(100, 100, 200, 30));

      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      expect(popover.visible).toBe(false);
    });

    it("does NOT hide on Escape when dismissOnEscape is false", () => {
      popover = new Popover({ dismissOnEscape: false, dismissOnClickOutside: false });
      document.body.appendChild(popover.el);
      popover.show(new DOMRect(100, 100, 200, 30));

      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      expect(popover.visible).toBe(true);
    });
  });
});
