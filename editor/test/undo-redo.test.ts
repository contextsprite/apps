import { describe, it, expect, beforeEach } from "vitest";
import { UndoManager } from "@/undo/undo-manager";
import { JumpList } from "@/undo/jump-list";
import { AttributedString } from "@/attributed-string";
import type { UndoAction } from "@/undo/types";

describe("UndoManager", () => {
  let manager: UndoManager;

  beforeEach(() => {
    manager = new UndoManager();
  });

  it("starts empty", () => {
    expect(manager.canUndo()).toBe(false);
    expect(manager.canRedo()).toBe(false);
    expect(manager.undoSize).toBe(0);
    expect(manager.redoSize).toBe(0);
  });

  it("records a content change action", () => {
    const action: UndoAction = {
      type: "contentChange",
      blockId: "b1",
      before: { content: AttributedString.empty(), metadata: {}, blockType: "paragraph" },
      after: { content: AttributedString.fromPlain("hello"), metadata: {}, blockType: "paragraph" },
    };

    manager.record(action, { blockId: "b1", offset: 0 }, { blockId: "b1", offset: 5 });

    expect(manager.canUndo()).toBe(true);
    expect(manager.canRedo()).toBe(false);
    expect(manager.undoSize).toBe(1);
  });

  it("popUndo returns the entry and moves it to redo", () => {
    const action: UndoAction = {
      type: "addBlock",
      block: { id: "b1", type: "paragraph", content: AttributedString.empty(), metadata: {} },
      index: 0,
    };
    manager.record(action, null, null);

    const entry = manager.popUndo();
    expect(entry).not.toBeNull();
    expect(entry!.actions).toHaveLength(1);
    expect(entry!.actions[0].type).toBe("addBlock");

    expect(manager.canUndo()).toBe(false);
    expect(manager.canRedo()).toBe(true);
    expect(manager.redoSize).toBe(1);
  });

  it("popRedo returns the entry and moves it back to undo", () => {
    const action: UndoAction = {
      type: "addBlock",
      block: { id: "b1", type: "paragraph", content: AttributedString.empty(), metadata: {} },
      index: 0,
    };
    manager.record(action, null, null);
    manager.popUndo();

    const entry = manager.popRedo();
    expect(entry).not.toBeNull();
    expect(entry!.actions[0].type).toBe("addBlock");

    expect(manager.canUndo()).toBe(true);
    expect(manager.canRedo()).toBe(false);
  });

  it("clears redo stack on new record", () => {
    manager.record(
      {
        type: "addBlock",
        block: { id: "b1", type: "paragraph", content: AttributedString.empty(), metadata: {} },
        index: 0,
      },
      null,
      null,
    );
    manager.popUndo(); // Move to redo
    expect(manager.canRedo()).toBe(true);

    // New action clears redo
    manager.record(
      {
        type: "addBlock",
        block: { id: "b2", type: "paragraph", content: AttributedString.empty(), metadata: {} },
        index: 0,
      },
      null,
      null,
    );
    expect(manager.canRedo()).toBe(false);
  });

  it("merges consecutive content changes on the same block within mergeWindow", () => {
    const manager = new UndoManager({ mergeWindow: 1000 });

    manager.record(
      {
        type: "contentChange",
        blockId: "b1",
        before: { content: AttributedString.empty(), metadata: {}, blockType: "paragraph" },
        after: { content: AttributedString.fromPlain("h"), metadata: {}, blockType: "paragraph" },
      },
      { blockId: "b1", offset: 0 },
      { blockId: "b1", offset: 1 },
    );

    manager.record(
      {
        type: "contentChange",
        blockId: "b1",
        before: { content: AttributedString.fromPlain("h"), metadata: {}, blockType: "paragraph" },
        after: { content: AttributedString.fromPlain("he"), metadata: {}, blockType: "paragraph" },
      },
      { blockId: "b1", offset: 1 },
      { blockId: "b1", offset: 2 },
    );

    expect(manager.undoSize).toBe(1); // Merged into one entry

    const entry = manager.popUndo();
    expect(entry!.actions[0].type).toBe("contentChange");
    if (entry!.actions[0].type === "contentChange") {
      // Before should be the original empty content
      expect(entry!.actions[0].before.content.text).toBe("");
      // After should be the latest state
      expect(entry!.actions[0].after.content.text).toBe("he");
    }
  });

  it("does not merge content changes on different blocks", () => {
    const manager = new UndoManager({ mergeWindow: 1000 });

    manager.record(
      {
        type: "contentChange",
        blockId: "b1",
        before: { content: AttributedString.empty(), metadata: {}, blockType: "paragraph" },
        after: { content: AttributedString.fromPlain("a"), metadata: {}, blockType: "paragraph" },
      },
      null,
      null,
    );

    manager.record(
      {
        type: "contentChange",
        blockId: "b2",
        before: { content: AttributedString.empty(), metadata: {}, blockType: "paragraph" },
        after: { content: AttributedString.fromPlain("b"), metadata: {}, blockType: "paragraph" },
      },
      null,
      null,
    );

    expect(manager.undoSize).toBe(2);
  });

  // ── Compound groups ─────────────────────────────────────

  it("groups actions with beginGroup/endGroup", () => {
    manager.beginGroup({ blockId: "b1", offset: 5 });
    manager.record(
      {
        type: "contentChange",
        blockId: "b1",
        before: { content: AttributedString.fromPlain("hello"), metadata: {}, blockType: "paragraph" },
        after: { content: AttributedString.fromPlain("hel"), metadata: {}, blockType: "paragraph" },
      },
      null,
      null,
    );
    manager.record(
      {
        type: "addBlock",
        block: { id: "b2", type: "paragraph", content: AttributedString.fromPlain("lo"), metadata: {} },
        index: 1,
      },
      null,
      null,
    );
    manager.endGroup({ blockId: "b2", offset: 0 });

    expect(manager.undoSize).toBe(1);

    const entry = manager.popUndo();
    expect(entry!.actions).toHaveLength(2);
    expect(entry!.beforeCursor).toEqual({ blockId: "b1", offset: 5 });
    expect(entry!.afterCursor).toEqual({ blockId: "b2", offset: 0 });
  });

  it("isGrouping reflects compound group state", () => {
    expect(manager.isGrouping).toBe(false);
    manager.beginGroup(null);
    expect(manager.isGrouping).toBe(true);
    manager.endGroup(null);
    expect(manager.isGrouping).toBe(false);
  });

  it("empty group does not create an entry", () => {
    manager.beginGroup(null);
    manager.endGroup(null);
    expect(manager.undoSize).toBe(0);
  });

  // ── Max entries ─────────────────────────────────────

  it("respects maxEntries limit", () => {
    const small = new UndoManager({ maxEntries: 3 });
    for (let i = 0; i < 5; i++) {
      small.record(
        {
          type: "addBlock",
          block: { id: `b${i}`, type: "paragraph", content: AttributedString.empty(), metadata: {} },
          index: 0,
        },
        null,
        null,
      );
    }
    expect(small.undoSize).toBe(3);
  });

  it("clear empties both stacks", () => {
    manager.record(
      {
        type: "addBlock",
        block: { id: "b1", type: "paragraph", content: AttributedString.empty(), metadata: {} },
        index: 0,
      },
      null,
      null,
    );
    manager.popUndo();
    manager.clear();
    expect(manager.canUndo()).toBe(false);
    expect(manager.canRedo()).toBe(false);
  });
});

describe("JumpList", () => {
  let list: JumpList;

  beforeEach(() => {
    list = new JumpList();
  });

  it("starts empty", () => {
    expect(list.size).toBe(0);
    expect(list.canGoBack()).toBe(false);
    expect(list.canGoForward()).toBe(false);
    expect(list.current()).toBeNull();
  });

  it("push records a position", () => {
    list.push({ blockId: "b1", offset: 5 });
    expect(list.size).toBe(1);
    expect(list.current()).toEqual({ blockId: "b1", offset: 5 });
  });

  it("deduplicates consecutive pushes for the same block", () => {
    list.push({ blockId: "b1", offset: 0 });
    list.push({ blockId: "b1", offset: 10 });
    expect(list.size).toBe(1);
  });

  it("back navigates to the previous position", () => {
    list.push({ blockId: "b1", offset: 0 });
    list.push({ blockId: "b2", offset: 5 });

    const target = list.back();
    expect(target).toEqual({ blockId: "b1", offset: 0 });
    expect(list.canGoForward()).toBe(true);
  });

  it("forward navigates to the next position", () => {
    list.push({ blockId: "b1", offset: 0 });
    list.push({ blockId: "b2", offset: 5 });
    list.back();

    const target = list.forward();
    expect(target).toEqual({ blockId: "b2", offset: 5 });
  });

  it("back returns null at the beginning", () => {
    list.push({ blockId: "b1", offset: 0 });
    expect(list.back()).toBeNull();
  });

  it("forward returns null at the end", () => {
    list.push({ blockId: "b1", offset: 0 });
    expect(list.forward()).toBeNull();
  });

  it("push after back discards forward history", () => {
    list.push({ blockId: "b1", offset: 0 });
    list.push({ blockId: "b2", offset: 5 });
    list.push({ blockId: "b3", offset: 10 });

    list.back(); // at b2
    list.push({ blockId: "b4", offset: 15 });

    expect(list.canGoForward()).toBe(false);
    expect(list.size).toBe(3); // b1, b2, b4
  });

  it("respects maxSize", () => {
    const small = new JumpList({ maxSize: 3 });
    small.push({ blockId: "b1", offset: 0 });
    small.push({ blockId: "b2", offset: 0 });
    small.push({ blockId: "b3", offset: 0 });
    small.push({ blockId: "b4", offset: 0 });

    expect(small.size).toBe(3);
  });

  it("clear empties the list", () => {
    list.push({ blockId: "b1", offset: 0 });
    list.push({ blockId: "b2", offset: 5 });
    list.clear();
    expect(list.size).toBe(0);
    expect(list.canGoBack()).toBe(false);
  });
});
