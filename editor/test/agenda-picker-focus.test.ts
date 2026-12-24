import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Editor } from "@/editor";
import { AttributedString } from "@/attributed-string";
import type { Block } from "@/types";

describe("agenda picker focus handling", () => {
  let root: HTMLElement;
  let editor: Editor;

  beforeEach(() => {
    vi.useFakeTimers();
    root = document.createElement("div");
    document.body.appendChild(root);
    const blocks: Block[] = [
      {
        id: "b1",
        type: "heading",
        content: AttributedString.fromPlain("Recurring task"),
        metadata: {
          taskStatus: "todo",
          dueDate: "2026-03-20",
          recurrence: { interval: 1, unit: "week" },
        },
      },
    ];
    editor = new Editor(root, { initialBlocks: blocks });
  });

  afterEach(() => {
    editor.destroy();
    root.remove();
    vi.useRealTimers();
  });

  it("keeps the agenda picker open when repeat input mousedown happens before focus settles", () => {
    editor.bus.emit("block:agendaEdit", { blockId: "b1", date: "2026-03-20" });

    const picker = root.querySelector(".blx-date-picker") as HTMLElement | null;
    expect(picker).toBeTruthy();
    expect(picker?.style.display).not.toBe("none");

    const repeatToggle = picker?.querySelector(".blx-date-picker-repeat-toggle") as HTMLButtonElement | null;
    expect(repeatToggle).toBeTruthy();
    repeatToggle?.click();

    const repeatInput = picker?.querySelector(".blx-date-picker-repeat-num") as HTMLInputElement | null;
    expect(repeatInput).toBeTruthy();

    repeatInput?.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
    editor.bus.emit("block:blur", { blockId: "b1" });
    vi.advanceTimersByTime(151);

    expect(picker?.style.display).not.toBe("none");
  });
});
