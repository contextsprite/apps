import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { Editor } from "@/editor";
import { AttributedString } from "@/attributed-string";
import { Transaction } from "@/transaction";
import type { Block } from "@/types";

describe("CRDT Replay integration", () => {
  let root: HTMLElement;
  let editor: Editor;

  beforeEach(() => {
    root = document.createElement("div");
    document.body.appendChild(root);
    editor = new Editor(root);
  });

  afterEach(() => {
    editor.destroy();
    root.remove();
  });

  // ── CRDT Log recording ─────────────────────────────────────

  it("getCrdtLog returns null before enableCrdtLog", () => {
    expect(editor.getCrdtLog()).toBeNull();
  });

  it("enableCrdtLog returns a CrdtLog instance", () => {
    const log = editor.enableCrdtLog();
    expect(log).toBeDefined();
    expect(editor.getCrdtLog()).toBe(log);
  });

  it("captures initial state on enableCrdtLog", () => {
    const b1 = editor.addBlock("paragraph");
    editor.clearHistory();

    const log = editor.enableCrdtLog();
    expect(log.getInitialState()).toHaveLength(1);
    expect(log.getInitialState()[0].id).toBe(b1.id);
  });

  it("records addBlock operations", () => {
    const log = editor.enableCrdtLog();

    editor.addBlock("paragraph");
    editor.addBlock("paragraph");

    expect(log.getOperationCount()).toBe(2);
    expect(log.getOperation(0)!.actions[0].type).toBe("addBlock");
    expect(log.getOperation(1)!.actions[0].type).toBe("addBlock");
  });

  it("records removeBlock operations", () => {
    const b1 = editor.addBlock("paragraph");
    editor.clearHistory();

    const log = editor.enableCrdtLog();
    editor.removeBlock(b1.id);

    expect(log.getOperationCount()).toBe(1);
    expect(log.getOperation(0)!.actions[0].type).toBe("removeBlock");
  });

  it("records moveBlock operations", () => {
    const b1 = editor.addBlock("paragraph");
    const b2 = editor.addBlock("paragraph");
    editor.clearHistory();

    const log = editor.enableCrdtLog();
    editor.moveBlock(b1.id, 1);

    expect(log.getOperationCount()).toBe(1);
    expect(log.getOperation(0)!.actions[0].type).toBe("moveBlock");
  });

  it("records changeBlockType as contentChange", () => {
    const b1 = editor.addBlock("paragraph");
    editor.clearHistory();

    const log = editor.enableCrdtLog();
    editor.changeBlockType(b1.id, "heading", { level: 1 });

    expect(log.getOperationCount()).toBe(1);
    expect(log.getOperation(0)!.actions[0].type).toBe("contentChange");
  });

  // ── Replay mode ────────────────────────────────────────────

  it("isReplayActive is false by default", () => {
    expect(editor.isReplayActive).toBe(false);
  });

  it("showReplayUI enables replay mode", () => {
    editor.addBlock("paragraph");
    editor.enableCrdtLog();
    editor.showReplayUI();

    expect(editor.isReplayActive).toBe(true);
    // Replay bar should be in DOM
    expect(root.querySelector(".blx-replay-bar")).not.toBeNull();
  });

  it("hideReplayUI exits replay mode and removes UI", () => {
    editor.addBlock("paragraph");
    editor.enableCrdtLog();
    editor.showReplayUI();
    editor.hideReplayUI();

    expect(editor.isReplayActive).toBe(false);
    expect(root.querySelector(".blx-replay-bar")).toBeNull();
  });

  it("restores editor state on exit from replay", () => {
    const b1 = editor.addBlock({
      id: "test-b1",
      type: "paragraph",
      content: AttributedString.fromPlain("original content"),
      metadata: {},
    });
    editor.clearHistory();

    const log = editor.enableCrdtLog();

    // Make some edits that the CRDT log captures
    editor.addBlock("paragraph");
    editor.addBlock("paragraph");

    expect(editor.getBlockCount()).toBe(3);

    // Enter replay mode (saves current state)
    editor.showReplayUI();

    // Exit replay mode (restores saved state)
    editor.hideReplayUI();

    // Editor should be back to the state when replay was entered
    expect(editor.getBlockCount()).toBe(3);
    const block = editor.getBlock("test-b1");
    expect(block?.content.text).toBe("original content");
  });

  // ── Replay with multiple block operations ──────────────────

  it("tracks operations recorded after enableCrdtLog", () => {
    // Set up initial state
    editor.addBlock({
      id: "init-1",
      type: "paragraph",
      content: AttributedString.fromPlain("first"),
      metadata: {},
    });
    editor.clearHistory();

    // Enable CRDT log — initial state captured
    const log = editor.enableCrdtLog();
    expect(log.getInitialState()).toHaveLength(1);
    expect(log.getOperationCount()).toBe(0);

    // Perform edits
    const b2 = editor.addBlock("paragraph");
    const b3 = editor.addBlock("heading");

    expect(log.getOperationCount()).toBe(2);

    // All operations should have addBlock type
    for (let i = 0; i < log.getOperationCount(); i++) {
      const op = log.getOperation(i)!;
      expect(op.actions[0].type).toBe("addBlock");
    }
  });

  // ── Replay seeking (via internal methods) ──────────────────

  it("replay mode adds blx-replay-mode class", () => {
    editor.addBlock("paragraph");
    editor.enableCrdtLog();
    editor.showReplayUI();

    expect(root.classList.contains("blx-replay-mode")).toBe(true);

    editor.hideReplayUI();
    expect(root.classList.contains("blx-replay-mode")).toBe(false);
  });

  it("destroy cleans up replay state", () => {
    editor.addBlock("paragraph");
    editor.enableCrdtLog();
    editor.showReplayUI();
    editor.destroy();

    // Should not throw
    expect(editor.isReplayActive).toBe(false);
  });

  // ── enableCrdtLog idempotency ──────────────────────────────

  it("calling enableCrdtLog twice returns the same log", () => {
    const log1 = editor.enableCrdtLog();
    const log2 = editor.enableCrdtLog();
    expect(log1).toBe(log2);
  });

  // ── Multiplayer / Peer management ───────────────────────────

  it("setLocalPeer registers the local peer", () => {
    expect(editor.getLocalPeer()).toBeNull();
    editor.setLocalPeer({ id: "me", displayName: "Me", color: "#e06c75" });
    expect(editor.getLocalPeer()!.id).toBe("me");
    expect(editor.getPeers()).toHaveLength(1);
  });

  it("addPeer/removePeer manage the peer list", () => {
    editor.setLocalPeer({ id: "me", displayName: "Me", color: "#e06c75" });
    editor.addPeer({ id: "alice", displayName: "Alice", color: "#61afef" });
    editor.addPeer({ id: "bob", displayName: "Bob", color: "#98c379" });

    expect(editor.getPeers()).toHaveLength(3);

    editor.removePeer("bob");
    expect(editor.getPeers()).toHaveLength(2);
    expect(editor.getPeers().find((p) => p.id === "bob")).toBeUndefined();
  });

  it("setRemoteCursor stores a cursor for a registered peer", () => {
    const b1 = editor.addBlock("paragraph");
    editor.addPeer({ id: "alice", displayName: "Alice", color: "#61afef" });

    editor.setRemoteCursor("alice", b1.id, 0);
    const cursors = editor.getRemoteCursors();
    expect(cursors).toHaveLength(1);
    expect(cursors[0].peerId).toBe("alice");
    expect(cursors[0].blockId).toBe(b1.id);
  });

  it("setRemoteCursor ignores unregistered peers", () => {
    const b1 = editor.addBlock("paragraph");
    editor.setRemoteCursor("unknown", b1.id, 0);
    expect(editor.getRemoteCursors()).toHaveLength(0);
  });

  it("setRemoteCursor with null blockId removes the cursor", () => {
    const b1 = editor.addBlock("paragraph");
    editor.addPeer({ id: "alice", displayName: "Alice", color: "#61afef" });
    editor.setRemoteCursor("alice", b1.id, 3);
    expect(editor.getRemoteCursors()).toHaveLength(1);

    editor.setRemoteCursor("alice", null);
    expect(editor.getRemoteCursors()).toHaveLength(0);
  });

  it("removePeer also removes the peer cursor", () => {
    const b1 = editor.addBlock("paragraph");
    editor.addPeer({ id: "alice", displayName: "Alice", color: "#61afef" });
    editor.setRemoteCursor("alice", b1.id, 0);
    expect(editor.getRemoteCursors()).toHaveLength(1);

    editor.removePeer("alice");
    expect(editor.getRemoteCursors()).toHaveLength(0);
  });

  // ── applyRemoteOperation ──────────────────────────────────

  it("applyRemoteOperation adds a block and records in CRDT log", () => {
    editor.addBlock({
      id: "init-1",
      type: "paragraph",
      content: AttributedString.fromPlain("first"),
      metadata: {},
    });
    editor.clearHistory();

    const log = editor.enableCrdtLog();
    editor.addPeer({ id: "alice", displayName: "Alice", color: "#61afef" });

    editor.applyRemoteOperation({
      id: 99,
      timestamp: Date.now(),
      peerId: "alice",
      actions: [
        {
          type: "addBlock",
          block: {
            id: "remote-b1",
            type: "paragraph",
            content: AttributedString.fromPlain("from alice"),
            metadata: {},
          },
          index: 1,
        },
      ],
      beforeCursor: null,
      afterCursor: { blockId: "remote-b1", offset: 10 },
    });

    // Block should be added to editor
    expect(editor.getBlock("remote-b1")).toBeDefined();
    expect(editor.getBlockCount()).toBe(2);

    // CRDT log should have the operation
    expect(log.getOperationCount()).toBe(1);
    expect(log.getOperation(0)!.peerId).toBe("alice");

    // Remote cursor should be updated
    const cursors = editor.getRemoteCursors();
    expect(cursors).toHaveLength(1);
    expect(cursors[0].peerId).toBe("alice");
    expect(cursors[0].blockId).toBe("remote-b1");
    expect(cursors[0].offset).toBe(10);
  });

  it("setLocalPeer tags CRDT operations with the local peer ID", () => {
    const log = editor.enableCrdtLog();
    editor.setLocalPeer({ id: "me", displayName: "Me", color: "#e06c75" });

    editor.addBlock("paragraph");
    expect(log.getOperation(0)!.peerId).toBe("me");
  });
});
