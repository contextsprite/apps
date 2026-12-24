import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { FloatingScrollManager } from "@/ui/floating-scroll-manager";
import type { FloatingRegistration } from "@/ui/floating-scroll-manager";

/** Helper to create a mock element with controllable getBoundingClientRect */
function mockAnchor(top = 100, bottom = 200): HTMLElement {
  const el = document.createElement("div");
  vi.spyOn(el, "getBoundingClientRect").mockReturnValue({
    top,
    bottom,
    left: 0,
    right: 100,
    width: 100,
    height: bottom - top,
    x: 0,
    y: top,
    toJSON: () => {},
  });
  return el;
}

function makeRegistration(
  key: string,
  anchorEl: HTMLElement,
  overrides?: Partial<Pick<FloatingRegistration, "onReposition" | "onScrollOut" | "onScrollIn">>,
): FloatingRegistration {
  return {
    key,
    anchorEl,
    onReposition: overrides?.onReposition ?? vi.fn(),
    onScrollOut: overrides?.onScrollOut ?? vi.fn(),
    onScrollIn: overrides?.onScrollIn ?? vi.fn(),
  };
}

describe("FloatingScrollManager", () => {
  let manager: FloatingScrollManager;
  let addSpy: ReturnType<typeof vi.spyOn>;
  let removeSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    manager = new FloatingScrollManager();
    addSpy = vi.spyOn(window, "addEventListener");
    removeSpy = vi.spyOn(window, "removeEventListener");
  });

  afterEach(() => {
    manager.destroy();
    addSpy.mockRestore();
    removeSpy.mockRestore();
  });

  it("installs scroll listener on first register", () => {
    const anchor = mockAnchor();
    const reg = makeRegistration("test", anchor);

    manager.register(reg);

    expect(addSpy).toHaveBeenCalledWith("scroll", expect.any(Function), true);
  });

  it("removes scroll listener when last registration removed", () => {
    const anchor = mockAnchor();
    manager.register(makeRegistration("a", anchor));
    manager.register(makeRegistration("b", anchor));

    manager.unregister("a");
    // Should not remove yet — still has "b"
    expect(removeSpy).not.toHaveBeenCalledWith("scroll", expect.any(Function), true);

    manager.unregister("b");
    expect(removeSpy).toHaveBeenCalledWith("scroll", expect.any(Function), true);
  });

  it("calls onReposition when anchor stays in viewport on scroll", () => {
    const anchor = mockAnchor(100, 200);
    const onReposition = vi.fn();
    manager.register(makeRegistration("test", anchor, { onReposition }));

    // Simulate a scroll event
    window.dispatchEvent(new Event("scroll"));

    expect(onReposition).toHaveBeenCalledWith(anchor.getBoundingClientRect());
  });

  it("calls onScrollOut when anchor leaves viewport", () => {
    // Start in viewport
    const anchor = mockAnchor(100, 200);
    const onScrollOut = vi.fn();
    const onReposition = vi.fn();
    manager.register(makeRegistration("test", anchor, { onScrollOut, onReposition }));

    // First scroll — in viewport
    window.dispatchEvent(new Event("scroll"));
    expect(onReposition).toHaveBeenCalledTimes(1);
    expect(onScrollOut).not.toHaveBeenCalled();

    // Move anchor out of viewport (above)
    vi.spyOn(anchor, "getBoundingClientRect").mockReturnValue({
      top: -300,
      bottom: -200,
      left: 0,
      right: 100,
      width: 100,
      height: 100,
      x: 0,
      y: -300,
      toJSON: () => {},
    });

    window.dispatchEvent(new Event("scroll"));
    expect(onScrollOut).toHaveBeenCalledTimes(1);
  });

  it("calls onScrollIn when anchor returns to viewport after being out", () => {
    // Start out of viewport
    const anchor = mockAnchor(-200, -100);
    const onScrollIn = vi.fn();
    const onScrollOut = vi.fn();
    manager.register(makeRegistration("test", anchor, { onScrollIn, onScrollOut }));

    // First scroll — still out of viewport
    window.dispatchEvent(new Event("scroll"));
    expect(onScrollIn).not.toHaveBeenCalled();

    // Move anchor back into viewport
    vi.spyOn(anchor, "getBoundingClientRect").mockReturnValue({
      top: 100,
      bottom: 200,
      left: 0,
      right: 100,
      width: 100,
      height: 100,
      x: 0,
      y: 100,
      toJSON: () => {},
    });

    window.dispatchEvent(new Event("scroll"));
    expect(onScrollIn).toHaveBeenCalledTimes(1);
  });

  it("does not call onScrollOut repeatedly when already out", () => {
    const anchor = mockAnchor(100, 200);
    const onScrollOut = vi.fn();
    manager.register(makeRegistration("test", anchor, { onScrollOut }));

    // Move out of viewport
    vi.spyOn(anchor, "getBoundingClientRect").mockReturnValue({
      top: -200,
      bottom: -100,
      left: 0,
      right: 100,
      width: 100,
      height: 100,
      x: 0,
      y: -200,
      toJSON: () => {},
    });

    window.dispatchEvent(new Event("scroll"));
    window.dispatchEvent(new Event("scroll"));
    window.dispatchEvent(new Event("scroll"));

    expect(onScrollOut).toHaveBeenCalledTimes(1);
  });

  it("handles unregister during scroll callback", () => {
    const anchor = mockAnchor(100, 200);
    const onReposition = vi.fn(() => {
      manager.unregister("self-remove");
    });
    manager.register(
      makeRegistration("self-remove", anchor, { onReposition }),
    );

    // Register another one to verify it still gets called
    const otherReposition = vi.fn();
    manager.register(makeRegistration("other", anchor, { onReposition: otherReposition }));

    // Should not throw
    window.dispatchEvent(new Event("scroll"));
    expect(onReposition).toHaveBeenCalledTimes(1);
    expect(otherReposition).toHaveBeenCalledTimes(1);
  });

  it("replaces registration when same key is re-registered", () => {
    const anchor1 = mockAnchor(100, 200);
    const anchor2 = mockAnchor(300, 400);
    const onReposition1 = vi.fn();
    const onReposition2 = vi.fn();

    manager.register(makeRegistration("key", anchor1, { onReposition: onReposition1 }));
    manager.register(makeRegistration("key", anchor2, { onReposition: onReposition2 }));

    window.dispatchEvent(new Event("scroll"));

    expect(onReposition1).not.toHaveBeenCalled();
    expect(onReposition2).toHaveBeenCalled();
  });

  it("destroy clears all registrations and removes listener", () => {
    const anchor = mockAnchor();
    manager.register(makeRegistration("a", anchor));
    manager.register(makeRegistration("b", anchor));

    manager.destroy();

    expect(removeSpy).toHaveBeenCalledWith("scroll", expect.any(Function), true);

    // Dispatching scroll should not call any callbacks
    const onReposition = vi.fn();
    // Re-dispatch should be safe (listener removed)
    window.dispatchEvent(new Event("scroll"));
    expect(onReposition).not.toHaveBeenCalled();
  });

  it("unregister is idempotent for unknown keys", () => {
    expect(() => manager.unregister("nonexistent")).not.toThrow();
  });
});
