import { describe, it, expect, beforeEach } from "vitest";
import { CrdtLog } from "@/crdt/crdt-log";
import { AttributedString } from "@/attributed-string";
import type { UndoAction, CursorState } from "@/undo/types";

describe("CrdtLog", () => {
  let log: CrdtLog;

  beforeEach(() => {
    log = new CrdtLog();
  });

  it("starts empty", () => {
    expect(log.getOperationCount()).toBe(0);
    expect(log.getInitialState()).toEqual([]);
  });

  it("stores initial state", () => {
    const blocks = [
      { id: "b1", type: "paragraph", content: { spans: [{ text: "hello", attributes: {} }] }, metadata: {} },
    ];
    log.setInitialState(blocks);
    expect(log.getInitialState()).toHaveLength(1);
    expect(log.getInitialState()[0].id).toBe("b1");
  });

  it("records individual actions", () => {
    const action: UndoAction = {
      type: "contentChange",
      blockId: "b1",
      before: { content: AttributedString.empty(), metadata: {}, blockType: "paragraph" },
      after: { content: AttributedString.fromPlain("hello"), metadata: {}, blockType: "paragraph" },
    };

    log.record(action, { blockId: "b1", offset: 0 }, { blockId: "b1", offset: 5 });

    expect(log.getOperationCount()).toBe(1);
    const op = log.getOperation(0);
    expect(op).toBeDefined();
    expect(op!.actions).toHaveLength(1);
    expect(op!.actions[0].type).toBe("contentChange");
    expect(op!.id).toBe(0);
    expect(op!.beforeCursor?.blockId).toBe("b1");
  });

  it("assigns sequential IDs", () => {
    const action: UndoAction = {
      type: "addBlock",
      block: { id: "b1", type: "paragraph", content: AttributedString.empty(), metadata: {} },
      index: 0,
    };

    log.record(action, null, null);
    log.record(action, null, null);
    log.record(action, null, null);

    expect(log.getOperation(0)!.id).toBe(0);
    expect(log.getOperation(1)!.id).toBe(1);
    expect(log.getOperation(2)!.id).toBe(2);
  });

  it("does not merge consecutive content changes (unlike UndoManager)", () => {
    const action1: UndoAction = {
      type: "contentChange",
      blockId: "b1",
      before: { content: AttributedString.empty(), metadata: {}, blockType: "paragraph" },
      after: { content: AttributedString.fromPlain("h"), metadata: {}, blockType: "paragraph" },
    };
    const action2: UndoAction = {
      type: "contentChange",
      blockId: "b1",
      before: { content: AttributedString.fromPlain("h"), metadata: {}, blockType: "paragraph" },
      after: { content: AttributedString.fromPlain("he"), metadata: {}, blockType: "paragraph" },
    };

    log.record(action1, null, null);
    log.record(action2, null, null);

    // Each action should be a separate operation (no merging)
    expect(log.getOperationCount()).toBe(2);
  });

  // ── Compound groups ─────────────────────────────────────────

  it("groups actions within beginGroup/endGroup", () => {
    const before: CursorState = { blockId: "b1", offset: 5 };
    const after: CursorState = { blockId: "b2", offset: 0 };

    log.beginGroup(before);
    expect(log.isGrouping).toBe(true);

    log.record(
      {
        type: "contentChange",
        blockId: "b1",
        before: { content: AttributedString.fromPlain("hello world"), metadata: {}, blockType: "paragraph" },
        after: { content: AttributedString.fromPlain("hello"), metadata: {}, blockType: "paragraph" },
      },
      before,
      null,
    );

    log.record(
      {
        type: "addBlock",
        block: { id: "b2", type: "paragraph", content: AttributedString.fromPlain(" world"), metadata: {} },
        index: 1,
      },
      null,
      after,
    );

    log.endGroup(after);

    expect(log.isGrouping).toBe(false);
    expect(log.getOperationCount()).toBe(1);
    const op = log.getOperation(0)!;
    expect(op.actions).toHaveLength(2);
    expect(op.actions[0].type).toBe("contentChange");
    expect(op.actions[1].type).toBe("addBlock");
    expect(op.beforeCursor).toEqual(before);
    expect(op.afterCursor).toEqual(after);
  });

  it("discards empty groups", () => {
    log.beginGroup(null);
    log.endGroup(null);
    expect(log.getOperationCount()).toBe(0);
  });

  // ── Peer ID tracking ───────────────────────────────────────

  it("starts with null local peer ID", () => {
    expect(log.getLocalPeerId()).toBeNull();
  });

  it("setLocalPeerId tags subsequent operations", () => {
    log.setLocalPeerId("user-1");
    expect(log.getLocalPeerId()).toBe("user-1");

    log.record(
      { type: "addBlock", block: { id: "b1", type: "paragraph", content: AttributedString.empty(), metadata: {} }, index: 0 },
      null,
      null,
    );

    expect(log.getOperation(0)!.peerId).toBe("user-1");
  });

  it("records null peerId before setLocalPeerId is called", () => {
    log.record(
      { type: "addBlock", block: { id: "b1", type: "paragraph", content: AttributedString.empty(), metadata: {} }, index: 0 },
      null,
      null,
    );

    expect(log.getOperation(0)!.peerId).toBeNull();
  });

  it("tags compound groups with the current peerId", () => {
    log.setLocalPeerId("user-2");

    log.beginGroup(null);
    log.record(
      { type: "addBlock", block: { id: "b1", type: "paragraph", content: AttributedString.empty(), metadata: {} }, index: 0 },
      null,
      null,
    );
    log.endGroup(null);

    expect(log.getOperation(0)!.peerId).toBe("user-2");
  });

  it("appendRemote preserves the original peerId", () => {
    log.setLocalPeerId("local");

    log.appendRemote({
      timestamp: Date.now(),
      peerId: "remote-peer",
      actions: [
        { type: "addBlock", block: { id: "b1", type: "paragraph", content: AttributedString.empty(), metadata: {} }, index: 0 },
      ],
      beforeCursor: null,
      afterCursor: null,
    });

    expect(log.getOperationCount()).toBe(1);
    expect(log.getOperation(0)!.peerId).toBe("remote-peer");
    // Should still get a sequential ID
    expect(log.getOperation(0)!.id).toBe(0);
  });

  // ── Clear ──────────────────────────────────────────────────

  it("clear removes all operations but keeps initial state", () => {
    log.setInitialState([
      { id: "b1", type: "paragraph", content: { spans: [] }, metadata: {} },
    ]);
    log.record(
      { type: "addBlock", block: { id: "b2", type: "paragraph", content: AttributedString.empty(), metadata: {} }, index: 1 },
      null,
      null,
    );

    expect(log.getOperationCount()).toBe(1);
    log.clear();
    expect(log.getOperationCount()).toBe(0);
    expect(log.getInitialState()).toHaveLength(1);
  });

  // ── Serialization ──────────────────────────────────────────

  it("serializes to JSON", () => {
    log.setInitialState([
      { id: "b1", type: "paragraph", content: { spans: [{ text: "x", attributes: {} }] }, metadata: {} },
    ]);
    log.record(
      { type: "addBlock", block: { id: "b2", type: "paragraph", content: AttributedString.empty(), metadata: {} }, index: 1 },
      null,
      null,
    );

    const json = log.toJSON();
    expect(json.initialState).toHaveLength(1);
    expect(json.operations).toHaveLength(1);
    expect(json.operations[0].id).toBe(0);
  });
});
