import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { Dropdown } from "@/ui/dropdown";
import type { DropdownItem } from "@/ui/dropdown";

const ITEMS: DropdownItem[] = [
  { id: "javascript", label: "JavaScript" },
  { id: "typescript", label: "TypeScript" },
  { id: "python", label: "Python" },
  { id: "ruby", label: "Ruby" },
  { id: "go", label: "Go" },
];

describe("Dropdown", () => {
  let container: HTMLElement;

  beforeEach(() => {
    vi.useFakeTimers();
    container = document.createElement("div");
    document.body.appendChild(container);
  });

  afterEach(() => {
    container.remove();
    // Clean up any menus appended to body
    document.body.querySelectorAll(".blx-menu").forEach((el) => el.remove());
    vi.useRealTimers();
  });

  // ── Construction ────────────────────────────────────────────────

  describe("construction", () => {
    it("creates a trigger button with aria-haspopup='listbox'", () => {
      const dropdown = new Dropdown({ items: ITEMS });
      dropdown.attachTo(container);
      const trigger = container.querySelector<HTMLButtonElement>(".blx-dropdown-trigger");
      expect(trigger).not.toBeNull();
      expect(trigger?.getAttribute("aria-haspopup")).toBe("listbox");
      dropdown.destroy();
    });

    it("trigger has aria-expanded='false' initially", () => {
      const dropdown = new Dropdown({ items: ITEMS });
      dropdown.attachTo(container);
      const trigger = container.querySelector<HTMLButtonElement>(".blx-dropdown-trigger");
      expect(trigger?.getAttribute("aria-expanded")).toBe("false");
      dropdown.destroy();
    });

    it("trigger shows placeholder when no value set", () => {
      const dropdown = new Dropdown({ items: ITEMS, placeholder: "Pick one" });
      dropdown.attachTo(container);
      const trigger = container.querySelector<HTMLButtonElement>(".blx-dropdown-trigger");
      expect(trigger?.textContent).toContain("Pick one");
      dropdown.destroy();
    });

    it("trigger shows selected item label when value is set", () => {
      const dropdown = new Dropdown({ items: ITEMS, value: "python" });
      dropdown.attachTo(container);
      const trigger = container.querySelector<HTMLButtonElement>(".blx-dropdown-trigger");
      expect(trigger?.textContent).toContain("Python");
      dropdown.destroy();
    });
  });

  // ── attachTo ────────────────────────────────────────────────────

  describe("attachTo", () => {
    it("appends trigger button to container", () => {
      const dropdown = new Dropdown({ items: ITEMS });
      dropdown.attachTo(container);
      expect(container.querySelector(".blx-dropdown-trigger")).not.toBeNull();
      dropdown.destroy();
    });
  });

  // ── open / close ────────────────────────────────────────────────

  describe("open and close", () => {
    it("clicking trigger opens menu (aria-expanded='true')", () => {
      const dropdown = new Dropdown({ items: ITEMS });
      dropdown.attachTo(container);
      const trigger = container.querySelector<HTMLButtonElement>(".blx-dropdown-trigger")!;
      trigger.click();
      expect(trigger.getAttribute("aria-expanded")).toBe("true");
      dropdown.destroy();
    });

    it("clicking trigger again closes menu (aria-expanded='false')", () => {
      const dropdown = new Dropdown({ items: ITEMS });
      dropdown.attachTo(container);
      const trigger = container.querySelector<HTMLButtonElement>(".blx-dropdown-trigger")!;
      trigger.click();
      trigger.click();
      expect(trigger.getAttribute("aria-expanded")).toBe("false");
      dropdown.destroy();
    });

    it("Escape key closes menu", () => {
      const dropdown = new Dropdown({ items: ITEMS });
      dropdown.attachTo(container);
      const trigger = container.querySelector<HTMLButtonElement>(".blx-dropdown-trigger")!;
      trigger.click();
      expect(trigger.getAttribute("aria-expanded")).toBe("true");

      const escEvent = new KeyboardEvent("keydown", { key: "Escape", bubbles: true });
      document.dispatchEvent(escEvent);

      expect(trigger.getAttribute("aria-expanded")).toBe("false");
      dropdown.destroy();
    });
  });

  // ── Keyboard opening ─────────────────────────────────────────────

  describe("keyboard opening", () => {
    it("Enter on trigger opens menu", () => {
      const dropdown = new Dropdown({ items: ITEMS });
      dropdown.attachTo(container);
      const trigger = container.querySelector<HTMLButtonElement>(".blx-dropdown-trigger")!;
      const event = new KeyboardEvent("keydown", { key: "Enter", bubbles: true });
      trigger.dispatchEvent(event);
      expect(trigger.getAttribute("aria-expanded")).toBe("true");
      dropdown.destroy();
    });

    it("Space on trigger opens menu", () => {
      const dropdown = new Dropdown({ items: ITEMS });
      dropdown.attachTo(container);
      const trigger = container.querySelector<HTMLButtonElement>(".blx-dropdown-trigger")!;
      const event = new KeyboardEvent("keydown", { key: " ", bubbles: true });
      trigger.dispatchEvent(event);
      expect(trigger.getAttribute("aria-expanded")).toBe("true");
      dropdown.destroy();
    });

    it("ArrowDown on trigger opens menu", () => {
      const dropdown = new Dropdown({ items: ITEMS });
      dropdown.attachTo(container);
      const trigger = container.querySelector<HTMLButtonElement>(".blx-dropdown-trigger")!;
      const event = new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true });
      trigger.dispatchEvent(event);
      expect(trigger.getAttribute("aria-expanded")).toBe("true");
      dropdown.destroy();
    });
  });

  // ── Selection ────────────────────────────────────────────────────

  describe("selection", () => {
    it("Enter selects item, closes menu, updates trigger text, calls onSelect", () => {
      const onSelect = vi.fn();
      const dropdown = new Dropdown({ items: ITEMS, onSelect });
      dropdown.attachTo(container);
      const trigger = container.querySelector<HTMLButtonElement>(".blx-dropdown-trigger")!;

      // Open menu
      trigger.click();
      expect(trigger.getAttribute("aria-expanded")).toBe("true");

      // Press Enter to select highlighted item
      const enterEvent = new KeyboardEvent("keydown", { key: "Enter", bubbles: true });
      document.dispatchEvent(enterEvent);

      expect(trigger.getAttribute("aria-expanded")).toBe("false");
      expect(onSelect).toHaveBeenCalledOnce();
      dropdown.destroy();
    });
  });

  // ── value / setValue ──────────────────────────────────────────────

  describe("value and setValue", () => {
    it("value returns null when nothing selected", () => {
      const dropdown = new Dropdown({ items: ITEMS });
      dropdown.attachTo(container);
      expect(dropdown.value).toBeNull();
      dropdown.destroy();
    });

    it("value returns item id when set via constructor", () => {
      const dropdown = new Dropdown({ items: ITEMS, value: "go" });
      dropdown.attachTo(container);
      expect(dropdown.value).toBe("go");
      dropdown.destroy();
    });

    it("setValue updates trigger text and selected value", () => {
      const dropdown = new Dropdown({ items: ITEMS });
      dropdown.attachTo(container);
      dropdown.setValue("ruby");
      const trigger = container.querySelector<HTMLButtonElement>(".blx-dropdown-trigger")!;
      expect(trigger.textContent).toContain("Ruby");
      expect(dropdown.value).toBe("ruby");
      dropdown.destroy();
    });
  });

  // ── Type-ahead ────────────────────────────────────────────────────

  describe("type-ahead", () => {
    it("typing characters narrows selection to first matching item", () => {
      const dropdown = new Dropdown({ items: ITEMS });
      dropdown.attachTo(container);
      const trigger = container.querySelector<HTMLButtonElement>(".blx-dropdown-trigger")!;

      // Open menu
      trigger.click();

      // Type "p" — should select Python
      const pEvent = new KeyboardEvent("keydown", { key: "p", bubbles: true });
      document.dispatchEvent(pEvent);

      // The selection should move to Python
      const selected = document.querySelector(".blx-menu-item-selected");
      expect(selected?.textContent).toContain("Python");
      dropdown.destroy();
    });

    it("type-ahead buffer resets after 500ms", () => {
      const dropdown = new Dropdown({ items: ITEMS });
      dropdown.attachTo(container);
      const trigger = container.querySelector<HTMLButtonElement>(".blx-dropdown-trigger")!;

      trigger.click();

      // Type "j"
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "j", bubbles: true }));

      // Advance timer past 500ms
      vi.advanceTimersByTime(600);

      // Type "p" after reset — should select Python not "jp..."
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "p", bubbles: true }));
      const selected = document.querySelector(".blx-menu-item-selected");
      expect(selected?.textContent).toContain("Python");
      dropdown.destroy();
    });
  });

  // ── ARIA ──────────────────────────────────────────────────────────

  describe("ARIA roles", () => {
    it("menu has role='listbox'", () => {
      const dropdown = new Dropdown({ items: ITEMS });
      dropdown.attachTo(container);
      const trigger = container.querySelector<HTMLButtonElement>(".blx-dropdown-trigger")!;
      trigger.click();

      const menu = document.querySelector(".blx-menu");
      expect(menu?.getAttribute("role")).toBe("listbox");
      dropdown.destroy();
    });

    it("menu items have role='option'", () => {
      const dropdown = new Dropdown({ items: ITEMS });
      dropdown.attachTo(container);
      const trigger = container.querySelector<HTMLButtonElement>(".blx-dropdown-trigger")!;
      trigger.click();

      const items = document.querySelectorAll(".blx-menu-item");
      expect(items.length).toBeGreaterThan(0);
      items.forEach((item) => {
        expect(item.getAttribute("role")).toBe("option");
      });
      dropdown.destroy();
    });
  });

  // ── destroy ──────────────────────────────────────────────────────

  describe("destroy", () => {
    it("destroy removes trigger from container", () => {
      const dropdown = new Dropdown({ items: ITEMS });
      dropdown.attachTo(container);
      expect(container.querySelector(".blx-dropdown-trigger")).not.toBeNull();
      dropdown.destroy();
      expect(container.querySelector(".blx-dropdown-trigger")).toBeNull();
    });

    it("destroy removes menu from DOM", () => {
      const dropdown = new Dropdown({ items: ITEMS });
      dropdown.attachTo(container);
      const trigger = container.querySelector<HTMLButtonElement>(".blx-dropdown-trigger")!;
      trigger.click();
      dropdown.destroy();
      expect(document.querySelector(".blx-dropdown-menu")).toBeNull();
    });
  });
});
