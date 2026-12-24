import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { BlockContextMenu } from "@/block-context-menu";
import type { BlockContextMenuEntry } from "@/block-context-menu";

describe("BlockContextMenu", () => {
  let root: HTMLElement;
  let menu: BlockContextMenu;
  let resolveIds: ReturnType<typeof vi.fn>;
  let getItems: ReturnType<typeof vi.fn>;

  function createBlockEl(id: string): HTMLElement {
    const el = document.createElement("div");
    el.classList.add("blx-block");
    el.dataset.blockId = id;
    root.appendChild(el);
    return el;
  }

  function makeEntries(): BlockContextMenuEntry[] {
    return [
      {
        key: "copy",
        label: "Copy",
        section: "clipboard",
        onAction: vi.fn(),
      },
      {
        key: "delete",
        label: "Delete",
        section: "danger",
        danger: true,
        onAction: vi.fn(),
      },
    ];
  }

  beforeEach(() => {
    root = document.createElement("div");
    root.classList.add("blx-editor");
    document.body.appendChild(root);

    resolveIds = vi.fn().mockReturnValue(["b1"]);
    getItems = vi.fn().mockReturnValue(makeEntries());
    menu = new BlockContextMenu(root, resolveIds, getItems);
  });

  afterEach(() => {
    menu.destroy();
    root.remove();
  });

  it("initializes as not open", () => {
    expect(menu.isOpen).toBe(false);
  });

  it("opens on right-click within editor", () => {
    createBlockEl("b1");

    const event = new MouseEvent("contextmenu", {
      clientX: 100,
      clientY: 100,
      bubbles: true,
      cancelable: true,
    });

    root.dispatchEvent(event);
    expect(resolveIds).toHaveBeenCalled();
    // Menu should be open if items were returned
    expect(menu.isOpen).toBe(true);
  });

  it("does not open when no block IDs resolved", () => {
    resolveIds.mockReturnValue([]);

    const event = new MouseEvent("contextmenu", {
      clientX: 100,
      clientY: 100,
      bubbles: true,
      cancelable: true,
    });

    root.dispatchEvent(event);
    expect(menu.isOpen).toBe(false);
  });

  it("does not open when no menu items returned", () => {
    getItems.mockReturnValue([]);

    const event = new MouseEvent("contextmenu", {
      clientX: 100,
      clientY: 100,
      bubbles: true,
      cancelable: true,
    });

    root.dispatchEvent(event);
    expect(menu.isOpen).toBe(false);
  });

  it("closes via close()", () => {
    const event = new MouseEvent("contextmenu", {
      clientX: 100,
      clientY: 100,
      bubbles: true,
      cancelable: true,
    });

    root.dispatchEvent(event);
    expect(menu.isOpen).toBe(true);

    menu.close();
    expect(menu.isOpen).toBe(false);
  });

  it("prevents default on contextmenu event", () => {
    createBlockEl("b1");

    const event = new MouseEvent("contextmenu", {
      clientX: 100,
      clientY: 100,
      bubbles: true,
      cancelable: true,
    });

    const spy = vi.spyOn(event, "preventDefault");
    root.dispatchEvent(event);
    expect(spy).toHaveBeenCalled();
  });

  it("passes block IDs to getMenuItems", () => {
    resolveIds.mockReturnValue(["b1", "b2"]);

    const event = new MouseEvent("contextmenu", {
      clientX: 100,
      clientY: 100,
      bubbles: true,
      cancelable: true,
    });

    root.dispatchEvent(event);
    expect(getItems).toHaveBeenCalledWith(["b1", "b2"]);
  });

  it("cleans up on destroy", () => {
    menu.destroy();

    // After destroy, contextmenu events should not open the menu
    resolveIds.mockReturnValue(["b1"]);
    const event = new MouseEvent("contextmenu", {
      clientX: 100,
      clientY: 100,
      bubbles: true,
      cancelable: true,
    });

    root.dispatchEvent(event);
    // resolveIds should not be called again after destroy
    // (it was called 0 times since we destroyed before dispatching)
    expect(resolveIds).not.toHaveBeenCalled();
  });

  it("closes previous menu before opening new one", () => {
    const event1 = new MouseEvent("contextmenu", {
      clientX: 100,
      clientY: 100,
      bubbles: true,
      cancelable: true,
    });

    root.dispatchEvent(event1);
    expect(menu.isOpen).toBe(true);

    const event2 = new MouseEvent("contextmenu", {
      clientX: 200,
      clientY: 200,
      bubbles: true,
      cancelable: true,
    });

    root.dispatchEvent(event2);
    expect(menu.isOpen).toBe(true);
  });

  it("closes on mousedown outside the menu (click-outside dismiss)", () => {
    // Open the menu via contextmenu event
    const ctxEvent = new MouseEvent("contextmenu", {
      clientX: 100,
      clientY: 100,
      bubbles: true,
      cancelable: true,
    });
    root.dispatchEvent(ctxEvent);
    expect(menu.isOpen).toBe(true);

    // Simulate a mousedown outside the menu (on document body).
    // Since defer: false, the listener is already installed.
    const outsideEl = document.createElement("div");
    document.body.appendChild(outsideEl);
    const mousedown = new MouseEvent("mousedown", { bubbles: true });
    Object.defineProperty(mousedown, "target", { value: outsideEl });
    document.dispatchEvent(mousedown);

    expect(menu.isOpen).toBe(false);
    outsideEl.remove();
  });
});
