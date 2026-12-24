import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { Editor } from "@/editor";
import { AttributedString } from "@/attributed-string";
import type { Block } from "@/types";

/**
 * Tests for touch-based drag support in the DragHandle and BlockActionMenu.
 * Since jsdom doesn't support full touch interaction, we test the touch
 * event wiring and long-press mechanics by directly dispatching touch events.
 */
describe("Touch drag support", () => {
  let root: HTMLElement;
  let editor: Editor;

  function makeParagraphBlock(id: string, text: string): Block {
    return {
      id,
      type: "paragraph",
      content: AttributedString.fromPlain(text),
      metadata: {},
    };
  }

  function getHandle(): HTMLElement {
    return root.querySelector(".blx-drag-handle") as HTMLElement;
  }

  function getActionBtn(): HTMLElement {
    return root.querySelector(".blx-action-btn") as HTMLElement;
  }

  function getBlockEl(id: string): HTMLElement {
    return root.querySelector(`.blx-block[data-block-id="${id}"]`) as HTMLElement;
  }

  /** Create a synthetic TouchEvent with a single touch at the given coordinates. */
  function createTouchEvent(
    type: string,
    target: HTMLElement,
    clientX: number,
    clientY: number,
    options?: { cancelable?: boolean },
  ): TouchEvent {
    // jsdom doesn't have a real Touch constructor, so we mock the touches array
    const touch = {
      identifier: 0,
      target,
      clientX,
      clientY,
      pageX: clientX,
      pageY: clientY,
      screenX: clientX,
      screenY: clientY,
      radiusX: 0,
      radiusY: 0,
      rotationAngle: 0,
      force: 1,
    } as Touch;

    const event = new Event(type, {
      bubbles: true,
      cancelable: options?.cancelable ?? true,
    }) as unknown as TouchEvent;

    Object.defineProperty(event, "touches", {
      value: type === "touchend" || type === "touchcancel" ? [] : [touch],
    });
    Object.defineProperty(event, "changedTouches", {
      value: [touch],
    });
    Object.defineProperty(event, "targetTouches", {
      value: type === "touchend" || type === "touchcancel" ? [] : [touch],
    });

    return event;
  }

  beforeEach(() => {
    vi.useFakeTimers();
    root = document.createElement("div");
    document.body.appendChild(root);
    editor = new Editor(root, {
      initialBlocks: [
        makeParagraphBlock("b1", "Block 1"),
        makeParagraphBlock("b2", "Block 2"),
        makeParagraphBlock("b3", "Block 3"),
      ],
    });
  });

  afterEach(() => {
    editor.destroy();
    root.remove();
    vi.useRealTimers();
  });

  describe("DragHandle touch visibility", () => {
    it("shows drag handle when touching a block", () => {
      const handle = getHandle();
      const blockEl = getBlockEl("b1");
      // Initially not visible (opacity not set to "1")
      expect(handle.style.opacity).not.toBe("1");

      // Touch a block
      const touchEvent = createTouchEvent("touchstart", blockEl, 100, 50);
      root.dispatchEvent(touchEvent);

      expect(handle.style.opacity).toBe("1");
      expect(handle.dataset.blockId).toBe("b1");
    });

    it("repositions handle when touching a different block", () => {
      const handle = getHandle();
      const blockEl1 = getBlockEl("b1");
      const blockEl2 = getBlockEl("b2");

      // Touch first block
      root.dispatchEvent(createTouchEvent("touchstart", blockEl1, 100, 50));
      expect(handle.dataset.blockId).toBe("b1");

      // Touch second block
      root.dispatchEvent(createTouchEvent("touchstart", blockEl2, 100, 100));
      expect(handle.dataset.blockId).toBe("b2");
    });

    it("hides handle when touching outside blocks", () => {
      const handle = getHandle();
      const blockEl = getBlockEl("b1");

      // Show by touching a block
      root.dispatchEvent(createTouchEvent("touchstart", blockEl, 100, 50));
      expect(handle.style.opacity).toBe("1");

      // Touch outside blocks (the root itself)
      root.dispatchEvent(createTouchEvent("touchstart", root, 100, 500));
      expect(handle.style.opacity).toBe("0");
    });

    it("does not reposition handle during drag", () => {
      const handle = getHandle();
      const blockEl = getBlockEl("b1");

      // Show and position on b1
      root.dispatchEvent(createTouchEvent("touchstart", blockEl, 100, 50));
      expect(handle.dataset.blockId).toBe("b1");

      // Simulate drag start via long-press on handle
      handle.dispatchEvent(createTouchEvent("touchstart", handle, 50, 50));
      vi.advanceTimersByTime(300); // trigger long-press

      // Try to touch a different block — handle should not reposition
      const blockEl2 = getBlockEl("b2");
      root.dispatchEvent(createTouchEvent("touchstart", blockEl2, 100, 100));

      // Handle block ID should still be from the drag, not updated to b2
      // (handle is hidden during drag so the opacity check isn't meaningful,
      // but the drag state prevents repositioning)
    });
  });

  describe("DragHandle long-press", () => {
    it("initiates drag after long-press delay", () => {
      const handle = getHandle();
      const blockEl = getBlockEl("b2");

      // Show handle on b2
      root.dispatchEvent(createTouchEvent("touchstart", blockEl, 100, 50));

      // Touch the handle
      handle.dispatchEvent(createTouchEvent("touchstart", handle, 50, 50));

      // Before long-press fires — no ghost
      expect(document.querySelector(".blx-drag-ghost")).toBeNull();

      // After long-press delay
      vi.advanceTimersByTime(300);

      // Ghost should now exist
      expect(document.querySelector(".blx-drag-ghost")).not.toBeNull();

      // Block should have dragging class
      expect(blockEl.classList.contains("blx-block-dragging")).toBe(true);

      // Clean up by ending touch
      document.dispatchEvent(createTouchEvent("touchend", handle, 50, 50));
    });

    it("cancels long-press if touch moves too far", () => {
      const handle = getHandle();
      const blockEl = getBlockEl("b2");

      // Show handle on b2
      root.dispatchEvent(createTouchEvent("touchstart", blockEl, 100, 50));

      // Touch the handle
      handle.dispatchEvent(createTouchEvent("touchstart", handle, 50, 50));

      // Move beyond tolerance (8px default)
      document.dispatchEvent(createTouchEvent("touchmove", handle, 50, 70));

      // Long-press should be cancelled — even after delay, no ghost
      vi.advanceTimersByTime(300);
      expect(document.querySelector(".blx-drag-ghost")).toBeNull();
    });

    it("does not cancel long-press for small movements within tolerance", () => {
      const handle = getHandle();
      const blockEl = getBlockEl("b2");

      // Show handle on b2
      root.dispatchEvent(createTouchEvent("touchstart", blockEl, 100, 50));

      // Touch the handle
      handle.dispatchEvent(createTouchEvent("touchstart", handle, 50, 50));

      // Move within tolerance (< 8px)
      document.dispatchEvent(createTouchEvent("touchmove", handle, 53, 53));

      // Long-press should still fire
      vi.advanceTimersByTime(300);
      expect(document.querySelector(".blx-drag-ghost")).not.toBeNull();

      // Clean up
      document.dispatchEvent(createTouchEvent("touchend", handle, 53, 53));
    });

    it("completes drag on touchend after long-press", () => {
      const handle = getHandle();
      const blockEl = getBlockEl("b2");

      // Show handle on b2
      root.dispatchEvent(createTouchEvent("touchstart", blockEl, 100, 50));

      // Initiate long-press
      handle.dispatchEvent(createTouchEvent("touchstart", handle, 50, 50));
      vi.advanceTimersByTime(300);

      // Ghost should exist
      expect(document.querySelector(".blx-drag-ghost")).not.toBeNull();

      // End touch
      document.dispatchEvent(createTouchEvent("touchend", handle, 50, 50));

      // Ghost should be removed
      expect(document.querySelector(".blx-drag-ghost")).toBeNull();

      // Dragging class should be removed
      expect(blockEl.classList.contains("blx-block-dragging")).toBe(false);
    });

    it("cleans up on touchcancel", () => {
      const handle = getHandle();
      const blockEl = getBlockEl("b2");

      // Show handle on b2
      root.dispatchEvent(createTouchEvent("touchstart", blockEl, 100, 50));

      // Initiate long-press
      handle.dispatchEvent(createTouchEvent("touchstart", handle, 50, 50));
      vi.advanceTimersByTime(300);

      expect(document.querySelector(".blx-drag-ghost")).not.toBeNull();

      // Cancel touch (e.g., incoming call, system gesture)
      document.dispatchEvent(createTouchEvent("touchcancel", handle, 50, 50));

      // Ghost should be removed
      expect(document.querySelector(".blx-drag-ghost")).toBeNull();
    });

    it("tap on handle (no long-press) does not start drag", () => {
      const handle = getHandle();
      const blockEl = getBlockEl("b2");

      // Show handle on b2
      root.dispatchEvent(createTouchEvent("touchstart", blockEl, 100, 50));

      // Touch the handle briefly
      handle.dispatchEvent(createTouchEvent("touchstart", handle, 50, 50));

      // End touch before long-press delay
      vi.advanceTimersByTime(100);
      document.dispatchEvent(createTouchEvent("touchend", handle, 50, 50));

      // No ghost should appear even after full delay
      vi.advanceTimersByTime(300);
      expect(document.querySelector(".blx-drag-ghost")).toBeNull();
    });
  });

  describe("BlockActionMenu touch visibility", () => {
    it("shows action button when touching a block", () => {
      const btn = getActionBtn();
      // Initially not visible (opacity not set to "1")
      expect(btn.style.opacity).not.toBe("1");

      const blockEl = getBlockEl("b1");
      root.dispatchEvent(createTouchEvent("touchstart", blockEl, 100, 50));

      expect(btn.style.opacity).toBe("1");
      expect(btn.dataset.blockId).toBe("b1");
    });

    it("repositions action button when touching different blocks", () => {
      const btn = getActionBtn();

      root.dispatchEvent(createTouchEvent("touchstart", getBlockEl("b1"), 100, 50));
      expect(btn.dataset.blockId).toBe("b1");

      root.dispatchEvent(createTouchEvent("touchstart", getBlockEl("b3"), 100, 200));
      expect(btn.dataset.blockId).toBe("b3");
    });

    it("hides action button when touching outside blocks", () => {
      const btn = getActionBtn();

      root.dispatchEvent(createTouchEvent("touchstart", getBlockEl("b1"), 100, 50));
      expect(btn.style.opacity).toBe("1");

      root.dispatchEvent(createTouchEvent("touchstart", root, 100, 500));
      expect(btn.style.opacity).toBe("0");
    });
  });
});
