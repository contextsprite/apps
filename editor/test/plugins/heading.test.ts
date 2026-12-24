import { describe, it, expect } from "vitest";
import { headingPlugin } from "@/plugins";
import { AttributedString } from "@/attributed-string";

describe("headingPlugin", () => {
  it("has correct type and label", () => {
    expect(headingPlugin.type).toBe("heading");
    expect(headingPlugin.label).toBe("Heading");
    expect(headingPlugin.hasTextContent).toBe(true);
  });

  it("creates default metadata with level 1", () => {
    const meta = headingPlugin.defaultMetadata();
    expect(meta).toEqual({ level: 1 });
  });

  it("renders an h1 by default", () => {
    const container = document.createElement("div");
    const content = AttributedString.fromPlain("Title");
    const ce = headingPlugin.render(container, content, { level: 1 });
    expect(ce!.tagName).toBe("H1");
    expect(ce!.classList.contains("blx-heading")).toBe(true);
    expect(ce!.classList.contains("blx-heading-1")).toBe(true);
    expect(ce!.textContent).toBe("Title");
  });

  it("renders h3 for level 3", () => {
    const container = document.createElement("div");
    const content = AttributedString.fromPlain("Subtitle");
    const ce = headingPlugin.render(container, content, { level: 3 });
    expect(ce!.tagName).toBe("H3");
    expect(ce!.classList.contains("blx-heading-3")).toBe(true);
  });

  it("update re-renders when level changes", () => {
    const container = document.createElement("div");
    const content = AttributedString.fromPlain("Title");
    headingPlugin.render(container, content, { level: 1 });

    headingPlugin.update!(container, container.querySelector("h1"), content, { level: 2 });
    // Should have re-rendered as h2
    expect(container.querySelector("h2")).not.toBeNull();
    expect(container.querySelector("h1")).toBeNull();
  });

  it("serializes metadata", () => {
    const result = headingPlugin.serializeMetadata!({ level: 3 });
    expect(result).toEqual({ level: 3 });
  });

  it("deserializes metadata with clamping", () => {
    expect(headingPlugin.deserializeMetadata!({ level: 2 })).toEqual({ level: 2 });
    expect(headingPlugin.deserializeMetadata!({ level: 0 })).toEqual({ level: 1 });
    expect(headingPlugin.deserializeMetadata!({ level: 10 })).toEqual({ level: 4 });
    expect(headingPlugin.deserializeMetadata!({})).toEqual({ level: 1 });
  });

  describe("task status", () => {
    it("renders with task indicator when taskStatus is set", () => {
      const container = document.createElement("div");
      const content = AttributedString.fromPlain("Task Heading");
      const ce = headingPlugin.render(container, content, { level: 1, taskStatus: "todo" });
      expect(ce!.tagName).toBe("H1");
      expect(ce!.classList.contains("blx-heading-task")).toBe(true);
      expect(ce!.classList.contains("blx-heading-task-todo")).toBe(true);

      const wrapper = container.querySelector(".blx-heading-wrapper");
      expect(wrapper).not.toBeNull();

      const indicator = container.querySelector(".blx-heading-task-indicator");
      expect(indicator).not.toBeNull();
      expect(indicator!.classList.contains("blx-task-todo")).toBe(true);
      expect(indicator!.getAttribute("contenteditable")).toBe("false");
    });

    it("renders different task status classes", () => {
      const container = document.createElement("div");
      const content = AttributedString.fromPlain("In Progress");
      headingPlugin.render(container, content, { level: 2, taskStatus: "in-progress" });

      const indicator = container.querySelector(".blx-heading-task-indicator");
      expect(indicator!.classList.contains("blx-task-in-progress")).toBe(true);

      const h2 = container.querySelector("h2");
      expect(h2!.classList.contains("blx-heading-task-in-progress")).toBe(true);
    });

    it("dispatches blx:headingTaskToggle on indicator click", () => {
      const container = document.createElement("div");
      const content = AttributedString.fromPlain("Click Me");
      headingPlugin.render(container, content, { level: 1, taskStatus: "todo" });

      let dispatched: { taskStatus: string } | null = null;
      container.addEventListener("blx:headingTaskToggle", ((e: CustomEvent) => {
        dispatched = e.detail;
      }) as EventListener);

      const indicator = container.querySelector<HTMLButtonElement>(".blx-heading-task-indicator")!;
      indicator.click();

      expect(dispatched).toEqual({ taskStatus: "in-progress" });
    });

    it("cycles through statuses: todo → in-progress → done → todo", () => {
      const container = document.createElement("div");
      const content = AttributedString.fromPlain("Cycle");
      const results: string[] = [];

      container.addEventListener("blx:headingTaskToggle", ((e: CustomEvent) => {
        results.push(e.detail.taskStatus);
      }) as EventListener);

      // todo → in-progress
      headingPlugin.render(container, content, { level: 1, taskStatus: "todo" });
      container.querySelector<HTMLButtonElement>(".blx-heading-task-indicator")!.click();

      // in-progress → done
      headingPlugin.render(container, content, { level: 1, taskStatus: "in-progress" });
      container.querySelector<HTMLButtonElement>(".blx-heading-task-indicator")!.click();

      // done → todo
      headingPlugin.render(container, content, { level: 1, taskStatus: "done" });
      container.querySelector<HTMLButtonElement>(".blx-heading-task-indicator")!.click();

      expect(results).toEqual(["in-progress", "done", "todo"]);
    });

    it("update updates indicator status without full re-render", () => {
      const container = document.createElement("div");
      const content = AttributedString.fromPlain("Update");
      headingPlugin.render(container, content, { level: 1, taskStatus: "todo" });

      const ce = container.querySelector("h1")!;
      headingPlugin.update!(container, ce, content, { level: 1, taskStatus: "done" });

      const indicator = container.querySelector(".blx-heading-task-indicator")!;
      expect(indicator.classList.contains("blx-task-done")).toBe(true);
      expect(indicator.getAttribute("aria-label")).toBe("Task: done");
      expect(ce.classList.contains("blx-heading-task-done")).toBe(true);
    });

    it("update re-renders when task indicator is added", () => {
      const container = document.createElement("div");
      const content = AttributedString.fromPlain("Add Task");
      headingPlugin.render(container, content, { level: 1 });
      expect(container.querySelector(".blx-heading-task-indicator")).toBeNull();

      const ce = container.querySelector("h1")!;
      headingPlugin.update!(container, ce, content, { level: 1, taskStatus: "todo" });
      expect(container.querySelector(".blx-heading-task-indicator")).not.toBeNull();
    });

    it("update re-renders when task indicator is removed", () => {
      const container = document.createElement("div");
      const content = AttributedString.fromPlain("Remove Task");
      headingPlugin.render(container, content, { level: 1, taskStatus: "done" });
      expect(container.querySelector(".blx-heading-task-indicator")).not.toBeNull();

      const ce = container.querySelector("h1")!;
      headingPlugin.update!(container, ce, content, { level: 1 });
      expect(container.querySelector(".blx-heading-task-indicator")).toBeNull();
    });

    it("serializes taskStatus", () => {
      const result = headingPlugin.serializeMetadata!({ level: 2, taskStatus: "in-progress" });
      expect(result).toEqual({ level: 2, taskStatus: "in-progress" });
    });

    it("serializes without taskStatus when absent", () => {
      const result = headingPlugin.serializeMetadata!({ level: 1 });
      expect(result).toEqual({ level: 1 });
    });

    it("deserializes taskStatus", () => {
      expect(headingPlugin.deserializeMetadata!({ level: 1, taskStatus: "done" })).toEqual({ level: 1, taskStatus: "done" });
      expect(headingPlugin.deserializeMetadata!({ level: 2, taskStatus: "invalid" })).toEqual({ level: 2 });
      expect(headingPlugin.deserializeMetadata!({ level: 3 })).toEqual({ level: 3 });
    });

    it("dispatches contextmenu event on right-click of indicator", () => {
      const container = document.createElement("div");
      // Attach to a mock editor root for the context menu to find
      const editorRoot = document.createElement("div");
      editorRoot.classList.add("blx-editor");
      editorRoot.appendChild(container);
      document.body.appendChild(editorRoot);

      const content = AttributedString.fromPlain("Right Click");
      headingPlugin.render(container, content, { level: 1, taskStatus: "todo" });

      const indicator = container.querySelector<HTMLButtonElement>(".blx-heading-task-indicator")!;

      // Simulate right-click
      const event = new MouseEvent("contextmenu", {
        bubbles: true,
        cancelable: true,
        clientX: 100,
        clientY: 100,
      });
      indicator.dispatchEvent(event);

      // Context menu should have been created
      const menuEl = editorRoot.querySelector(".blx-task-status-menu");
      expect(menuEl).not.toBeNull();

      // Should show status options
      const items = menuEl!.querySelectorAll(".blx-menu-item");
      expect(items.length).toBe(4); // todo, in-progress, done, remove

      document.body.removeChild(editorRoot);
    });
  });

  describe("fold indicator", () => {
    it("renders a fold indicator on standard headings", () => {
      const container = document.createElement("div");
      const content = AttributedString.fromPlain("Title");
      headingPlugin.render(container, content, { level: 1 });
      const indicator = container.querySelector(".blx-fold-indicator");
      expect(indicator).not.toBeNull();
      expect(indicator!.getAttribute("contenteditable")).toBe("false");
    });

    it("renders a fold indicator on task headings", () => {
      const container = document.createElement("div");
      const content = AttributedString.fromPlain("Task");
      headingPlugin.render(container, content, { level: 1, taskStatus: "todo" });
      const indicator = container.querySelector(".blx-fold-indicator");
      expect(indicator).not.toBeNull();
    });

    it("dispatches blx:headingFoldToggle on indicator click", () => {
      const container = document.createElement("div");
      container.dataset.blockId = "block-abc";
      const content = AttributedString.fromPlain("Title");
      headingPlugin.render(container, content, { level: 2 });

      let dispatched: { blockId: string } | null = null;
      container.addEventListener("blx:headingFoldToggle", ((e: CustomEvent) => {
        dispatched = e.detail;
      }) as EventListener);

      const indicator = container.querySelector<HTMLElement>(".blx-fold-indicator")!;
      indicator.click();
      expect(dispatched).toEqual({ blockId: "block-abc" });
    });

    it("fold indicator survives update without re-render", () => {
      const container = document.createElement("div");
      const content = AttributedString.fromPlain("Title");
      headingPlugin.render(container, content, { level: 2 });

      const indicator1 = container.querySelector(".blx-fold-indicator");
      expect(indicator1).not.toBeNull();

      const ce = container.querySelector("h2")!;
      const newContent = AttributedString.fromPlain("Updated Title");
      headingPlugin.update!(container, ce, newContent, { level: 2 });

      const indicator2 = container.querySelector(".blx-fold-indicator");
      expect(indicator2).not.toBeNull();
    });
  });

  describe("dir attribute", () => {
    it("defaults to dir='auto' when no dir in metadata", () => {
      const container = document.createElement("div");
      headingPlugin.render(container, AttributedString.empty(), { level: 1 });
      const h1 = container.querySelector("h1");
      expect(h1?.getAttribute("dir")).toBe("auto");
    });

    it("respects dir='rtl' from metadata", () => {
      const container = document.createElement("div");
      headingPlugin.render(container, AttributedString.empty(), { level: 2, dir: "rtl" });
      const h2 = container.querySelector("h2");
      expect(h2?.getAttribute("dir")).toBe("rtl");
    });
  });
});
