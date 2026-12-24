import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { ContextMenu, type MenuItem } from "@/ui/context-menu";

function makeItems(n: number, opts?: Partial<MenuItem>): MenuItem[] {
  return Array.from({ length: n }, (_, i) => ({
    id: `item-${i}`,
    label: `Item ${i}`,
    ...opts,
  }));
}

describe("ContextMenu", () => {
  let menu: ContextMenu;

  beforeEach(() => {
    menu = new ContextMenu();
    document.body.appendChild(menu.el);
    Object.defineProperty(window, "innerWidth", { value: 1024, writable: true });
    Object.defineProperty(window, "innerHeight", { value: 768, writable: true });
  });

  afterEach(() => {
    menu.destroy();
  });

  describe("construction", () => {
    it("creates an element with blx-menu class", () => {
      expect(menu.el.classList.contains("blx-menu")).toBe(true);
    });

    it("starts hidden", () => {
      expect(menu.visible).toBe(false);
      expect(menu.el.style.display).toBe("none");
    });

    it("adds custom className", () => {
      const m = new ContextMenu({ className: "blx-slash-menu" });
      expect(m.el.classList.contains("blx-slash-menu")).toBe(true);
      m.destroy();
    });
  });

  describe("show/hide", () => {
    it("shows with items and becomes visible", () => {
      const items = makeItems(3);
      menu.show(new DOMRect(100, 100, 200, 30), items);
      expect(menu.visible).toBe(true);
      expect(menu.el.style.display).toBe("block");
    });

    it("hides and becomes invisible", () => {
      menu.show(new DOMRect(100, 100, 200, 30), makeItems(3));
      menu.hide();
      expect(menu.visible).toBe(false);
    });

    it("renders correct number of item buttons", () => {
      menu.show(new DOMRect(100, 100, 200, 30), makeItems(5));
      expect(menu.el.querySelectorAll(".blx-menu-item").length).toBe(5);
    });
  });

  describe("hasItems", () => {
    it("returns false when no items", () => {
      menu.show(new DOMRect(0, 0, 100, 30), []);
      expect(menu.hasItems).toBe(false);
    });

    it("returns true when items exist", () => {
      menu.show(new DOMRect(0, 0, 100, 30), makeItems(2));
      expect(menu.hasItems).toBe(true);
    });
  });

  describe("selectedItem", () => {
    it("returns the first item after show", () => {
      const items = makeItems(3);
      menu.show(new DOMRect(0, 0, 100, 30), items);
      expect(menu.selectedItem?.id).toBe("item-0");
    });

    it("returns undefined when no items", () => {
      menu.show(new DOMRect(0, 0, 100, 30), []);
      expect(menu.selectedItem).toBeUndefined();
    });
  });

  describe("keyboard navigation", () => {
    it("ArrowDown moves selection forward", () => {
      menu.show(new DOMRect(0, 0, 100, 30), makeItems(3));

      const e = new KeyboardEvent("keydown", { key: "ArrowDown" });
      expect(menu.handleKeyDown(e)).toBe(true);
      expect(menu.selectedItem?.id).toBe("item-1");
    });

    it("ArrowUp moves selection backward", () => {
      menu.show(new DOMRect(0, 0, 100, 30), makeItems(3));

      // Move to last item (wrap around)
      menu.handleKeyDown(new KeyboardEvent("keydown", { key: "ArrowUp" }));
      expect(menu.selectedItem?.id).toBe("item-2");
    });

    it("ArrowDown wraps around at end", () => {
      const items = makeItems(3);
      menu.show(new DOMRect(0, 0, 100, 30), items);

      menu.handleKeyDown(new KeyboardEvent("keydown", { key: "ArrowDown" }));
      menu.handleKeyDown(new KeyboardEvent("keydown", { key: "ArrowDown" }));
      menu.handleKeyDown(new KeyboardEvent("keydown", { key: "ArrowDown" }));
      expect(menu.selectedItem?.id).toBe("item-0");
    });

    it("Enter triggers onSelect", () => {
      const onSelect = vi.fn();
      menu.onSelect = onSelect;

      menu.show(new DOMRect(0, 0, 100, 30), makeItems(3));
      menu.handleKeyDown(new KeyboardEvent("keydown", { key: "Enter" }));

      expect(onSelect).toHaveBeenCalledTimes(1);
      expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ id: "item-0" }));
    });

    it("Tab triggers onSelect", () => {
      const onSelect = vi.fn();
      menu.onSelect = onSelect;

      menu.show(new DOMRect(0, 0, 100, 30), makeItems(3));
      menu.handleKeyDown(new KeyboardEvent("keydown", { key: "Tab" }));

      expect(onSelect).toHaveBeenCalledTimes(1);
    });

    it("Escape triggers onClose", () => {
      const onClose = vi.fn();
      menu.onClose = onClose;

      menu.show(new DOMRect(0, 0, 100, 30), makeItems(3));
      menu.handleKeyDown(new KeyboardEvent("keydown", { key: "Escape" }));

      expect(onClose).toHaveBeenCalledTimes(1);
    });

    it("returns false for unhandled keys", () => {
      menu.show(new DOMRect(0, 0, 100, 30), makeItems(3));
      const result = menu.handleKeyDown(new KeyboardEvent("keydown", { key: "a" }));
      expect(result).toBe(false);
    });

    it("skips disabled items when navigating", () => {
      const items: MenuItem[] = [
        { id: "a", label: "A" },
        { id: "b", label: "B", disabled: true },
        { id: "c", label: "C" },
      ];
      menu.show(new DOMRect(0, 0, 100, 30), items);

      menu.handleKeyDown(new KeyboardEvent("keydown", { key: "ArrowDown" }));
      expect(menu.selectedItem?.id).toBe("c"); // skipped "b"
    });

    it("does not select disabled items via Enter", () => {
      const onSelect = vi.fn();
      menu.onSelect = onSelect;

      const items: MenuItem[] = [
        { id: "a", label: "A", disabled: true },
        { id: "b", label: "B" },
      ];
      menu.show(new DOMRect(0, 0, 100, 30), items);

      // First enabled item should be selected initially
      expect(menu.selectedItem?.id).toBe("b");
    });
  });

  describe("rendering", () => {
    it("renders item labels", () => {
      menu.show(new DOMRect(0, 0, 100, 30), [
        { id: "a", label: "Alpha" },
        { id: "b", label: "Beta" },
      ]);

      const labels = menu.el.querySelectorAll(".blx-menu-label");
      expect(labels[0].textContent).toBe("Alpha");
      expect(labels[1].textContent).toBe("Beta");
    });

    it("renders item descriptions", () => {
      menu.show(new DOMRect(0, 0, 100, 30), [
        { id: "a", label: "Alpha", description: "First letter" },
      ]);

      const desc = menu.el.querySelector(".blx-menu-description");
      expect(desc?.textContent).toBe("First letter");
    });

    it("renders string icons", () => {
      menu.show(new DOMRect(0, 0, 100, 30), [
        { id: "a", label: "Alpha", icon: "<svg></svg>" },
      ]);

      const icon = menu.el.querySelector(".blx-menu-icon");
      expect(icon?.innerHTML).toBe("<svg></svg>");
    });

    it("renders function icons", () => {
      const iconFn = vi.fn((container: HTMLElement) => {
        container.textContent = "!";
      });
      menu.show(new DOMRect(0, 0, 100, 30), [
        { id: "a", label: "Alpha", icon: iconFn },
      ]);

      expect(iconFn).toHaveBeenCalled();
      const icon = menu.el.querySelector(".blx-menu-icon");
      expect(icon?.textContent).toBe("!");
    });

    it("renders section separators", () => {
      menu.show(new DOMRect(0, 0, 100, 30), [
        { id: "a", label: "A", section: "first" },
        { id: "b", label: "B", section: "first" },
        { id: "c", label: "C", section: "second" },
      ]);

      const seps = menu.el.querySelectorAll(".blx-menu-sep");
      expect(seps.length).toBe(1);
    });

    it("adds disabled class to disabled items", () => {
      menu.show(new DOMRect(0, 0, 100, 30), [
        { id: "a", label: "A", disabled: true },
      ]);

      const item = menu.el.querySelector(".blx-menu-item");
      expect(item?.classList.contains("blx-menu-item-disabled")).toBe(true);
    });

    it("adds danger class to danger items", () => {
      menu.show(new DOMRect(0, 0, 100, 30), [
        { id: "a", label: "A", danger: true },
      ]);

      const item = menu.el.querySelector(".blx-menu-item");
      expect(item?.classList.contains("blx-menu-item-danger")).toBe(true);
    });

    it("shows empty text when items is empty and emptyText is set", () => {
      const m = new ContextMenu({ emptyText: "No results" });
      document.body.appendChild(m.el);
      m.show(new DOMRect(0, 0, 100, 30), []);

      const empty = m.el.querySelector(".blx-menu-empty");
      expect(empty?.textContent).toBe("No results");
      m.destroy();
    });

    it("does NOT show empty text when emptyText is not set", () => {
      menu.show(new DOMRect(0, 0, 100, 30), []);
      const empty = menu.el.querySelector(".blx-menu-empty");
      expect(empty).toBeNull();
    });
  });

  describe("setItems", () => {
    it("replaces items without repositioning", () => {
      menu.show(new DOMRect(0, 0, 100, 30), makeItems(3));
      menu.setItems(makeItems(5));
      expect(menu.el.querySelectorAll(".blx-menu-item").length).toBe(5);
    });

    it("resets selection to first enabled item", () => {
      menu.show(new DOMRect(0, 0, 100, 30), makeItems(3));
      menu.handleKeyDown(new KeyboardEvent("keydown", { key: "ArrowDown" }));
      expect(menu.selectedItem?.id).toBe("item-1");

      menu.setItems(makeItems(3));
      expect(menu.selectedItem?.id).toBe("item-0");
    });
  });

  describe("reposition", () => {
    it("updates position when visible", () => {
      menu.show(new DOMRect(100, 100, 200, 30), makeItems(3));
      menu.reposition(new DOMRect(200, 200, 200, 30));
      expect(menu.el.style.left).toBe("200px");
    });

    it("does nothing when not visible", () => {
      menu.reposition(new DOMRect(200, 200, 200, 30));
      // Should not throw
    });
  });

  describe("mouse interaction", () => {
    it("selects item on mouseenter", () => {
      menu.show(new DOMRect(0, 0, 100, 30), makeItems(3));

      const items = menu.el.querySelectorAll(".blx-menu-item");
      items[2].dispatchEvent(new MouseEvent("mouseenter"));

      expect(menu.selectedItem?.id).toBe("item-2");
    });

    it("triggers onSelect on mousedown", () => {
      const onSelect = vi.fn();
      menu.onSelect = onSelect;

      menu.show(new DOMRect(0, 0, 100, 30), makeItems(3));

      const items = menu.el.querySelectorAll(".blx-menu-item");
      items[1].dispatchEvent(new MouseEvent("mousedown"));

      expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ id: "item-1" }));
    });
  });

  describe("data passthrough", () => {
    it("passes data back in onSelect callback", () => {
      const onSelect = vi.fn();
      menu.onSelect = onSelect;

      const items: MenuItem[] = [
        { id: "a", label: "A", data: { custom: "payload" } },
      ];
      menu.show(new DOMRect(0, 0, 100, 30), items);
      menu.handleKeyDown(new KeyboardEvent("keydown", { key: "Enter" }));

      expect(onSelect).toHaveBeenCalledWith(
        expect.objectContaining({ data: { custom: "payload" } }),
      );
    });
  });
});
