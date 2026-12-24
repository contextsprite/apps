import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { dismissOnClickOutside } from "@/ui/dismiss";

describe("dismissOnClickOutside", () => {
  let el: HTMLElement;
  let onDismiss: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    el = document.createElement("div");
    document.body.appendChild(el);
    onDismiss = vi.fn();
  });

  afterEach(() => {
    el.remove();
  });

  it("calls onDismiss when clicking outside the element", () => {
    const handle = dismissOnClickOutside(el, onDismiss, { defer: false });

    // Click outside
    document.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    expect(onDismiss).toHaveBeenCalledTimes(1);

    handle.remove();
  });

  it("does NOT call onDismiss when clicking inside the element", () => {
    const handle = dismissOnClickOutside(el, onDismiss, { defer: false });

    const child = document.createElement("span");
    el.appendChild(child);

    // Simulate click inside - create event with target
    const event = new MouseEvent("mousedown", { bubbles: true });
    Object.defineProperty(event, "target", { value: child });
    document.dispatchEvent(event);

    expect(onDismiss).not.toHaveBeenCalled();

    handle.remove();
  });

  it("calls onDismiss on Escape key by default", () => {
    const handle = dismissOnClickOutside(el, onDismiss, { defer: false });

    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(onDismiss).toHaveBeenCalledTimes(1);

    handle.remove();
  });

  it("does NOT listen for Escape when escapeKey is false", () => {
    const handle = dismissOnClickOutside(el, onDismiss, { defer: false, escapeKey: false });

    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(onDismiss).not.toHaveBeenCalled();

    handle.remove();
  });

  it("ignores clicks on ignoreElements", () => {
    const ignoreEl = document.createElement("button");
    document.body.appendChild(ignoreEl);

    const handle = dismissOnClickOutside(el, onDismiss, {
      defer: false,
      ignoreElements: [ignoreEl],
    });

    const event = new MouseEvent("mousedown", { bubbles: true });
    Object.defineProperty(event, "target", { value: ignoreEl });
    document.dispatchEvent(event);

    expect(onDismiss).not.toHaveBeenCalled();

    handle.remove();
    ignoreEl.remove();
  });

  it("remove() stops listening for events", () => {
    const handle = dismissOnClickOutside(el, onDismiss, { defer: false });
    handle.remove();

    document.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(onDismiss).not.toHaveBeenCalled();
  });

  it("defers mousedown listener by default", async () => {
    vi.useFakeTimers();
    const handle = dismissOnClickOutside(el, onDismiss);

    // Immediately dispatching should not trigger (listener not installed yet)
    document.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    expect(onDismiss).not.toHaveBeenCalled();

    // After timer fires, listener is installed
    vi.runAllTimers();
    document.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    expect(onDismiss).toHaveBeenCalledTimes(1);

    handle.remove();
    vi.useRealTimers();
  });

  it("remove() before deferred install cancels the timer", () => {
    vi.useFakeTimers();
    const handle = dismissOnClickOutside(el, onDismiss);

    // Remove before the deferred timer fires
    handle.remove();

    // Now let the timer fire — it should be a no-op
    vi.runAllTimers();

    // Click should NOT trigger dismiss (listener was never installed)
    document.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    expect(onDismiss).not.toHaveBeenCalled();

    vi.useRealTimers();
  });
});
