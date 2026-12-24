import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { renderRemoteCursors, clearRemoteCursors } from "@/crdt/remote-cursor-renderer";
import type { RemoteCursor } from "@/crdt/types";

describe("Remote cursor renderer", () => {
  let editorRoot: HTMLElement;
  let blockContainer: HTMLElement;
  let container: HTMLElement;

  beforeEach(() => {
    editorRoot = document.createElement("div");
    editorRoot.className = "blx-editor";

    blockContainer = document.createElement("div");
    blockContainer.setAttribute("data-block-id", "b1");

    container = document.createElement("div");
    container.setAttribute("contenteditable", "true");

    blockContainer.appendChild(container);
    editorRoot.appendChild(blockContainer);
    document.body.appendChild(editorRoot);
  });

  afterEach(() => {
    document.body.innerHTML = "";
  });

  function makeCursor(overrides: Partial<RemoteCursor> = {}): RemoteCursor {
    return {
      peerId: "peer-1",
      displayName: "Alice",
      color: "#61afef",
      blockId: "b1",
      offset: 0,
      lastUpdated: Date.now(),
      ...overrides,
    };
  }

  function getOverlay(): HTMLElement | null {
    return editorRoot.querySelector(".blx-remote-cursor-overlay");
  }

  it("creates an overlay container under the editor root", () => {
    container.textContent = "hello world";
    renderRemoteCursors(container, [makeCursor({ offset: 5 })]);

    const overlay = getOverlay();
    expect(overlay).not.toBeNull();
    expect(overlay!.parentElement).toBe(editorRoot);
  });

  it("inserts a cursor element into the overlay", () => {
    container.textContent = "hello world";

    renderRemoteCursors(container, [makeCursor({ offset: 5 })]);

    const cursorEl = getOverlay()?.querySelector(".blx-remote-cursor");
    expect(cursorEl).not.toBeNull();
    expect(cursorEl!.getAttribute("data-peer-id")).toBe("peer-1");
  });

  it("sets the correct border color from the cursor", () => {
    container.textContent = "abc";

    renderRemoteCursors(container, [makeCursor({ color: "#ff0000", offset: 1 })]);

    const cursorEl = getOverlay()?.querySelector(".blx-remote-cursor") as HTMLElement;
    expect(cursorEl).not.toBeNull();
    expect(cursorEl.style.borderLeftColor).toBe("rgb(255, 0, 0)");
  });

  it("includes a label with the display name for active cursors", () => {
    container.textContent = "hello";

    renderRemoteCursors(container, [
      makeCursor({ displayName: "Bob", offset: 0, lastUpdated: Date.now() }),
    ]);

    const label = getOverlay()?.querySelector(".blx-remote-cursor-label");
    expect(label).not.toBeNull();
    expect(label!.textContent).toBe("Bob");
  });

  it("omits label for idle cursors", () => {
    container.textContent = "hello";

    renderRemoteCursors(container, [
      makeCursor({ offset: 0, lastUpdated: Date.now() - 10_000 }),
    ]);

    const label = getOverlay()?.querySelector(".blx-remote-cursor-label");
    expect(label).toBeNull();
  });

  it("renders multiple cursors in the same block", () => {
    container.textContent = "hello world";

    renderRemoteCursors(container, [
      makeCursor({ peerId: "p1", displayName: "Alice", offset: 3 }),
      makeCursor({ peerId: "p2", displayName: "Bob", color: "#98c379", offset: 7 }),
    ]);

    const cursors = getOverlay()?.querySelectorAll(".blx-remote-cursor");
    expect(cursors).toHaveLength(2);
  });

  it("clearRemoteCursors removes all cursor elements for the block", () => {
    container.textContent = "hello";
    renderRemoteCursors(container, [makeCursor({ offset: 2 })]);

    const overlay = getOverlay();
    expect(overlay?.querySelectorAll(".blx-remote-cursor")).toHaveLength(1);

    clearRemoteCursors(container);
    expect(overlay?.querySelectorAll(".blx-remote-cursor")).toHaveLength(0);
  });

  it("renderRemoteCursors clears previous cursors before inserting new ones", () => {
    container.textContent = "hello";

    renderRemoteCursors(container, [makeCursor({ offset: 1 })]);
    const overlay = getOverlay();
    expect(overlay?.querySelectorAll(".blx-remote-cursor")).toHaveLength(1);

    renderRemoteCursors(container, [
      makeCursor({ peerId: "p1", offset: 2 }),
      makeCursor({ peerId: "p2", displayName: "Bob", color: "#98c379", offset: 4 }),
    ]);
    expect(overlay?.querySelectorAll(".blx-remote-cursor")).toHaveLength(2);
  });

  it("handles empty cursors array (just clears)", () => {
    container.textContent = "hello";
    renderRemoteCursors(container, [makeCursor({ offset: 2 })]);
    renderRemoteCursors(container, []);

    const cursors = getOverlay()?.querySelectorAll(".blx-remote-cursor");
    expect(cursors?.length ?? 0).toBe(0);
  });

  it("handles cursor at end of text", () => {
    container.textContent = "hello";

    renderRemoteCursors(container, [makeCursor({ offset: 5 })]);

    const cursorEl = getOverlay()?.querySelector(".blx-remote-cursor");
    expect(cursorEl).not.toBeNull();
  });

  it("handles cursor at offset 0", () => {
    container.textContent = "hello";

    renderRemoteCursors(container, [makeCursor({ offset: 0 })]);

    const cursorEl = getOverlay()?.querySelector(".blx-remote-cursor");
    expect(cursorEl).not.toBeNull();
  });

  it("handles empty container with no text nodes", () => {
    container.innerHTML = "<br>";

    renderRemoteCursors(container, [makeCursor({ offset: 0 })]);

    const cursorEl = getOverlay()?.querySelector(".blx-remote-cursor");
    expect(cursorEl).not.toBeNull();
  });

  it("does not throw when Range geometry APIs are unavailable", () => {
    container.textContent = "hello";

    const original = Range.prototype.getClientRects;
    Object.defineProperty(Range.prototype, "getClientRects", {
      value: undefined,
      configurable: true,
    });

    try {
      expect(() => {
        renderRemoteCursors(container, [makeCursor({ offset: 2 })]);
      }).not.toThrow();

      const cursorEl = getOverlay()?.querySelector(".blx-remote-cursor");
      expect(cursorEl).not.toBeNull();
    } finally {
      Object.defineProperty(Range.prototype, "getClientRects", {
        value: original,
        configurable: true,
      });
    }
  });
});
