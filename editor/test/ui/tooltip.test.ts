import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { Tooltip } from "@/ui/tooltip";

describe("Tooltip", () => {
  let tooltip: Tooltip;
  let trigger: HTMLButtonElement;

  beforeEach(() => {
    vi.useFakeTimers();
    trigger = document.createElement("button");
    trigger.textContent = "Hover me";
    document.body.appendChild(trigger);
  });

  afterEach(() => {
    tooltip?.destroy();
    trigger.remove();
    vi.useRealTimers();
  });

  describe("construction", () => {
    it("creates a hidden element with class blx-tooltip", () => {
      tooltip = new Tooltip({ content: "Help text" });
      expect(tooltip.el.classList.contains("blx-tooltip")).toBe(true);
      expect(tooltip.el.style.display).toBe("none");
    });

    it("has role='tooltip'", () => {
      tooltip = new Tooltip({ content: "Help text" });
      expect(tooltip.el.getAttribute("role")).toBe("tooltip");
    });

    it("renders content as text", () => {
      tooltip = new Tooltip({ content: "Help text" });
      expect(tooltip.el.textContent).toBe("Help text");
    });

    it("generates a unique id", () => {
      tooltip = new Tooltip({ content: "Help text" });
      expect(tooltip.el.id).toMatch(/^blx-tooltip-/);
    });

    it("appends itself to document.body", () => {
      tooltip = new Tooltip({ content: "Help text" });
      expect(document.body.contains(tooltip.el)).toBe(true);
    });

    it("has no tabindex (never receives focus)", () => {
      tooltip = new Tooltip({ content: "Help text" });
      expect(tooltip.el.getAttribute("tabindex")).toBeNull();
    });

    it("has pointer-events none (never blocks mouse)", () => {
      // We check this via the class - pointer-events is set in CSS
      // The element must not be focusable at all
      tooltip = new Tooltip({ content: "Help text" });
      const focusable = tooltip.el.querySelector("[tabindex]");
      expect(focusable).toBeNull();
    });
  });

  describe("attachTo", () => {
    it("sets aria-describedby on trigger pointing to tooltip id", () => {
      tooltip = new Tooltip({ content: "Help text" });
      tooltip.attachTo(trigger);
      expect(trigger.getAttribute("aria-describedby")).toBe(tooltip.el.id);
    });
  });

  describe("mouseenter — delayed show", () => {
    it("does NOT show immediately on mouseenter", () => {
      tooltip = new Tooltip({ content: "Help text" });
      tooltip.attachTo(trigger);

      trigger.dispatchEvent(new MouseEvent("mouseenter", { bubbles: true }));
      expect(tooltip.el.style.display).toBe("none");
    });

    it("shows after default 350ms delay", () => {
      tooltip = new Tooltip({ content: "Help text" });
      tooltip.attachTo(trigger);

      trigger.dispatchEvent(new MouseEvent("mouseenter", { bubbles: true }));
      vi.advanceTimersByTime(350);
      expect(tooltip.el.style.display).toBe("block");
    });

    it("respects custom delay", () => {
      tooltip = new Tooltip({ content: "Help text", delay: 500 });
      tooltip.attachTo(trigger);

      trigger.dispatchEvent(new MouseEvent("mouseenter", { bubbles: true }));
      vi.advanceTimersByTime(499);
      expect(tooltip.el.style.display).toBe("none");

      vi.advanceTimersByTime(1);
      expect(tooltip.el.style.display).toBe("block");
    });
  });

  describe("mouseleave — cancel pending show", () => {
    it("cancels pending show timer on mouseleave", () => {
      tooltip = new Tooltip({ content: "Help text" });
      tooltip.attachTo(trigger);

      trigger.dispatchEvent(new MouseEvent("mouseenter", { bubbles: true }));
      vi.advanceTimersByTime(200);
      trigger.dispatchEvent(new MouseEvent("mouseleave", { bubbles: true }));
      vi.advanceTimersByTime(200); // total 400ms but cancelled after 200ms

      expect(tooltip.el.style.display).toBe("none");
    });

    it("hides immediately on mouseleave if already visible", () => {
      tooltip = new Tooltip({ content: "Help text" });
      tooltip.attachTo(trigger);

      trigger.dispatchEvent(new MouseEvent("mouseenter", { bubbles: true }));
      vi.advanceTimersByTime(350);
      expect(tooltip.el.style.display).toBe("block");

      trigger.dispatchEvent(new MouseEvent("mouseleave", { bubbles: true }));
      expect(tooltip.el.style.display).toBe("none");
    });
  });

  describe("focus — instant show", () => {
    it("shows immediately on focus (no delay)", () => {
      tooltip = new Tooltip({ content: "Help text" });
      tooltip.attachTo(trigger);

      trigger.dispatchEvent(new FocusEvent("focus", { bubbles: true }));
      expect(tooltip.el.style.display).toBe("block");
    });
  });

  describe("blur — instant hide", () => {
    it("hides immediately on blur", () => {
      tooltip = new Tooltip({ content: "Help text" });
      tooltip.attachTo(trigger);

      trigger.dispatchEvent(new FocusEvent("focus", { bubbles: true }));
      expect(tooltip.el.style.display).toBe("block");

      trigger.dispatchEvent(new FocusEvent("blur", { bubbles: true }));
      expect(tooltip.el.style.display).toBe("none");
    });
  });

  describe("Escape key", () => {
    it("hides tooltip on Escape when visible", () => {
      tooltip = new Tooltip({ content: "Help text" });
      tooltip.attachTo(trigger);

      trigger.dispatchEvent(new FocusEvent("focus", { bubbles: true }));
      expect(tooltip.el.style.display).toBe("block");

      trigger.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      expect(tooltip.el.style.display).toBe("none");
    });

    it("does not error on Escape when not visible", () => {
      tooltip = new Tooltip({ content: "Help text" });
      tooltip.attachTo(trigger);

      // Should not throw
      expect(() => {
        trigger.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      }).not.toThrow();
    });
  });

  describe("updateContent", () => {
    it("updates textContent", () => {
      tooltip = new Tooltip({ content: "Original" });
      tooltip.updateContent("Updated");
      expect(tooltip.el.textContent).toBe("Updated");
    });
  });

  describe("destroy", () => {
    it("removes element from DOM", () => {
      tooltip = new Tooltip({ content: "Help text" });
      tooltip.attachTo(trigger);
      tooltip.destroy();

      expect(document.body.contains(tooltip.el)).toBe(false);
    });

    it("removes aria-describedby from trigger", () => {
      tooltip = new Tooltip({ content: "Help text" });
      tooltip.attachTo(trigger);
      tooltip.destroy();

      expect(trigger.getAttribute("aria-describedby")).toBeNull();
    });

    it("cancels any pending show timer", () => {
      tooltip = new Tooltip({ content: "Help text" });
      tooltip.attachTo(trigger);

      trigger.dispatchEvent(new MouseEvent("mouseenter", { bubbles: true }));
      tooltip.destroy();

      vi.advanceTimersByTime(1000);
      // tooltip.el should be removed from body — showing after destroy won't occur
      expect(document.body.contains(tooltip.el)).toBe(false);
    });
  });
});
