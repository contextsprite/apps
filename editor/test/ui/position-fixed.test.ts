import { describe, it, expect, vi, beforeEach } from "vitest";
import { positionFixed } from "@/ui/position-fixed";

describe("positionFixed", () => {
  let el: HTMLElement;

  beforeEach(() => {
    el = document.createElement("div");
    document.body.appendChild(el);
    // Mock getBoundingClientRect for the element
    Object.defineProperty(window, "innerWidth", { value: 1024, writable: true });
    Object.defineProperty(window, "innerHeight", { value: 768, writable: true });
  });

  it("sets position: fixed on the element", () => {
    const anchor = new DOMRect(100, 100, 200, 30);
    positionFixed(el, anchor);
    expect(el.style.position).toBe("fixed");
  });

  it("positions below anchor by default", () => {
    const anchor = new DOMRect(100, 100, 200, 30);
    positionFixed(el, anchor, { gap: 4 });
    expect(el.style.top).toBe("134px"); // 100 + 30 + 4
    expect(el.style.left).toBe("100px");
  });

  it("positions above anchor when placement is 'above'", () => {
    const anchor = new DOMRect(100, 200, 200, 30);
    positionFixed(el, anchor, { placement: "above", gap: 4 });
    expect(el.style.top).toBe("196px"); // 200 - 4
  });

  it("uses center alignment when specified", () => {
    const anchor = new DOMRect(100, 100, 200, 30);
    positionFixed(el, anchor, { align: "center" });
    // Center: 100 + 200/2 = 200
    expect(el.style.left).toBe("200px");
  });

  it("defaults gap to 4px", () => {
    const anchor = new DOMRect(100, 100, 200, 30);
    positionFixed(el, anchor);
    expect(el.style.top).toBe("134px"); // 100 + 30 + 4
  });

  it("calls onPlaced callback after positioning", async () => {
    const onPlaced = vi.fn();
    const anchor = new DOMRect(100, 100, 200, 30);

    // Mock getBoundingClientRect so the element doesn't overflow
    el.getBoundingClientRect = () => new DOMRect(100, 134, 200, 100);

    positionFixed(el, anchor, { onPlaced });

    // Trigger rAF
    await new Promise((resolve) => requestAnimationFrame(resolve));

    expect(onPlaced).toHaveBeenCalledWith("below");
  });
});
