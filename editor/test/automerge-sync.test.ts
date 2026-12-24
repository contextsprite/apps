import { describe, it, expect, beforeEach, afterEach } from "vitest";
import * as Automerge from "@automerge/automerge";
import { Editor } from "@/editor";
import { AttributedString } from "@/attributed-string";
import { AutomergeSync, diffText } from "@/crdt/automerge-sync";
import type { AutomergeDocSchema } from "@/crdt/automerge-sync";

// ── diffText unit tests ─────────────────────────────────────────────

describe("diffText", () => {
  it("detects insertion", () => {
    expect(diffText("hello", "hello world")).toEqual({
      pos: 5,
      del: 0,
      ins: " world",
    });
  });

  it("detects deletion", () => {
    expect(diffText("hello world", "hello")).toEqual({
      pos: 5,
      del: 6,
      ins: "",
    });
  });

  it("detects replacement", () => {
    expect(diffText("hello", "hullo")).toEqual({
      pos: 1,
      del: 1,
      ins: "u",
    });
  });

  it("detects no change", () => {
    expect(diffText("same", "same")).toEqual({
      pos: 4,
      del: 0,
      ins: "",
    });
  });

  it("handles empty to non-empty", () => {
    expect(diffText("", "hello")).toEqual({
      pos: 0,
      del: 0,
      ins: "hello",
    });
  });

  it("handles non-empty to empty", () => {
    expect(diffText("hello", "")).toEqual({
      pos: 0,
      del: 5,
      ins: "",
    });
  });

  it("detects prefix insertion", () => {
    expect(diffText("world", "hello world")).toEqual({
      pos: 0,
      del: 0,
      ins: "hello ",
    });
  });
});

// ── AutomergeSync integration tests ────────────────────────────────

describe("AutomergeSync", () => {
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

  it("enableAutomerge returns an AutomergeSync instance", () => {
    const sync = editor.enableAutomerge();
    expect(sync).toBeInstanceOf(AutomergeSync);
  });

  it("enableAutomerge is idempotent", () => {
    const sync1 = editor.enableAutomerge();
    const sync2 = editor.enableAutomerge();
    expect(sync1).toBe(sync2);
  });

  it("getAutomergeSync returns null before enableAutomerge", () => {
    expect(editor.getAutomergeSync()).toBeNull();
  });

  it("getAutomergeSync returns instance after enableAutomerge", () => {
    const sync = editor.enableAutomerge();
    expect(editor.getAutomergeSync()).toBe(sync);
  });

  it("initializes Automerge doc from existing blocks", () => {
    editor.addBlock({
      id: "b1",
      type: "paragraph",
      content: AttributedString.fromPlain("hello world"),
      metadata: {},
    });

    const sync = editor.enableAutomerge();
    const doc = sync.getDoc();

    expect(doc.blockOrder).toHaveLength(1);
    expect(doc.blockOrder[0]).toBe("b1");
    expect(doc.blocks["b1"].type).toBe("paragraph");
    expect(doc.blocks["b1"].text).toBe("hello world");
  });

  it("initializes with multiple blocks in correct order", () => {
    editor.addBlock({
      id: "b1",
      type: "heading",
      content: AttributedString.fromPlain("Title"),
      metadata: { level: 1 },
    });
    editor.addBlock({
      id: "b2",
      type: "paragraph",
      content: AttributedString.fromPlain("Body text"),
      metadata: {},
    });

    const sync = editor.enableAutomerge();
    const doc = sync.getDoc();

    expect(doc.blockOrder).toEqual(["b1", "b2"]);
    expect(doc.blocks["b1"].type).toBe("heading");
    expect(doc.blocks["b2"].text).toBe("Body text");
  });

  it("captures rich text attributes as marks", () => {
    const content = AttributedString.fromPlain("hello").applyAttributes(
      0,
      5,
      { bold: true },
    );
    editor.addBlock({
      id: "b1",
      type: "paragraph",
      content,
      metadata: {},
    });

    const sync = editor.enableAutomerge();
    const doc = sync.getDoc();
    const marks = Automerge.marks(doc, ["blocks", "b1", "text"]);

    expect(marks.length).toBeGreaterThan(0);
    expect(marks[0].name).toBe("bold");
    expect(marks[0].value).toBe(true);
    expect(marks[0].start).toBe(0);
    expect(marks[0].end).toBe(5);
  });

  // ── Local edits → Automerge doc sync ───────────────────────────

  it("tracks addBlock in Automerge doc", () => {
    const sync = editor.enableAutomerge();

    editor.addBlock({
      id: "b1",
      type: "paragraph",
      content: AttributedString.fromPlain("new block"),
      metadata: {},
    });

    const doc = sync.getDoc();
    expect(doc.blockOrder).toContain("b1");
    expect(doc.blocks["b1"].text).toBe("new block");
  });

  it("tracks removeBlock in Automerge doc", () => {
    editor.addBlock({
      id: "b1",
      type: "paragraph",
      content: AttributedString.fromPlain("to be removed"),
      metadata: {},
    });
    const sync = editor.enableAutomerge();

    expect(sync.getDoc().blockOrder).toContain("b1");

    editor.removeBlock("b1");

    const doc = sync.getDoc();
    expect(doc.blockOrder).not.toContain("b1");
    expect(doc.blocks["b1"]).toBeUndefined();
  });

  it("tracks moveBlock in Automerge doc", () => {
    editor.addBlock({
      id: "b1",
      type: "paragraph",
      content: AttributedString.fromPlain("first"),
      metadata: {},
    });
    editor.addBlock({
      id: "b2",
      type: "paragraph",
      content: AttributedString.fromPlain("second"),
      metadata: {},
    });
    const sync = editor.enableAutomerge();

    editor.moveBlock("b1", 1);

    expect(sync.getDoc().blockOrder).toEqual(["b2", "b1"]);
  });

  // ── Sync protocol ─────────────────────────────────────────────

  it("save and load preserve document state", () => {
    editor.addBlock({
      id: "b1",
      type: "paragraph",
      content: AttributedString.fromPlain("hello"),
      metadata: {},
    });
    const sync = editor.enableAutomerge();

    const binary = sync.save();
    expect(binary).toBeInstanceOf(Uint8Array);

    // Create a new editor and load
    const root2 = document.createElement("div");
    document.body.appendChild(root2);
    const editor2 = new Editor(root2);
    const sync2 = editor2.enableAutomerge();

    sync2.load(binary);

    const doc2 = sync2.getDoc();
    expect(doc2.blockOrder).toEqual(["b1"]);
    expect(doc2.blocks["b1"].text).toBe("hello");

    editor2.destroy();
    root2.remove();
  });

  it("merge combines two independent documents", () => {
    // Editor 1: create a block
    editor.addBlock({
      id: "b1",
      type: "paragraph",
      content: AttributedString.fromPlain("from peer 1"),
      metadata: {},
    });
    const sync1 = editor.enableAutomerge();

    // Fork the document (simulating peer 2 getting the doc)
    const forkedDoc = sync1.fork();

    // Make a change on the forked doc
    const changedDoc = Automerge.change(forkedDoc, (d) => {
      d.blockOrder.push("b2");
      d.blocks["b2"] = {
        type: "paragraph",
        text: "",
        metadata: {},
      };
      Automerge.splice(d, ["blocks", "b2", "text"], 0, 0, "from peer 2");
    });

    // Merge the forked changes back
    sync1.merge(changedDoc);

    const merged = sync1.getDoc();
    expect(merged.blockOrder).toContain("b1");
    expect(merged.blockOrder).toContain("b2");
    expect(merged.blocks["b2"].text).toBe("from peer 2");
  });

  it("sync protocol exchanges changes between two peers", () => {
    // Peer 1 creates a document with content
    editor.addBlock({
      id: "b1",
      type: "paragraph",
      content: AttributedString.fromPlain("hello"),
      metadata: {},
    });
    const sync1 = editor.enableAutomerge();

    // Peer 2 joins by loading peer 1's document state first
    // (in a real app, the initial doc would be shared before
    // incremental sync begins)
    const root2 = document.createElement("div");
    document.body.appendChild(root2);
    const editor2 = new Editor(root2);
    const sync2 = editor2.enableAutomerge();
    sync2.load(sync1.save());

    // Now do incremental sync after peer 1 makes more changes
    editor.addBlock({
      id: "b2",
      type: "paragraph",
      content: AttributedString.fromPlain("world"),
      metadata: {},
    });

    let ss1 = AutomergeSync.initSyncState();
    let ss2 = AutomergeSync.initSyncState();

    for (let i = 0; i < 5; i++) {
      const [nss1, msg1] = sync1.generateSyncMessage(ss1);
      ss1 = nss1;
      if (msg1) {
        ss2 = sync2.receiveSyncMessage(ss2, msg1);
      }

      const [nss2, msg2] = sync2.generateSyncMessage(ss2);
      ss2 = nss2;
      if (msg2) {
        ss1 = sync1.receiveSyncMessage(ss1, msg2);
      }
    }

    // Both should have converged
    const doc1 = sync1.getDoc();
    const doc2 = sync2.getDoc();
    expect(doc2.blockOrder).toEqual(doc1.blockOrder);
    expect(doc2.blocks["b1"]?.text).toBe("hello");
    expect(doc2.blocks["b2"]?.text).toBe("world");

    editor2.destroy();
    root2.remove();
  });

  it("getAllChanges and applyChanges work", () => {
    editor.addBlock({
      id: "b1",
      type: "paragraph",
      content: AttributedString.fromPlain("original"),
      metadata: {},
    });
    const sync1 = editor.enableAutomerge();

    const changes = sync1.getAllChanges();
    expect(changes.length).toBeGreaterThan(0);

    // Apply to a new peer
    const root2 = document.createElement("div");
    document.body.appendChild(root2);
    const editor2 = new Editor(root2);
    const sync2 = editor2.enableAutomerge();

    sync2.applyChanges(changes);

    expect(sync2.getDoc().blocks["b1"]?.text).toBe("original");

    editor2.destroy();
    root2.remove();
  });

  it("getHeads and getChanges work for incremental sync", () => {
    editor.addBlock({
      id: "b1",
      type: "paragraph",
      content: AttributedString.fromPlain("first"),
      metadata: {},
    });
    const sync = editor.enableAutomerge();

    const headsBefore = sync.getHeads();

    // Make another change
    editor.addBlock({
      id: "b2",
      type: "paragraph",
      content: AttributedString.fromPlain("second"),
      metadata: {},
    });

    const incrementalChanges = sync.getChanges(headsBefore);
    expect(incrementalChanges.length).toBeGreaterThan(0);
  });

  // ── Cleanup ────────────────────────────────────────────────────

  it("destroy cleans up automerge sync", () => {
    const sync = editor.enableAutomerge();
    editor.destroy();
    expect(editor.getAutomergeSync()).toBeNull();
  });

  it("isApplying is false by default", () => {
    const sync = editor.enableAutomerge();
    expect(sync.isApplying).toBe(false);
  });

  it("has a valid actor ID", () => {
    const sync = editor.enableAutomerge();
    const actorId = sync.getActorId();
    expect(actorId).toBeDefined();
    expect(typeof actorId).toBe("string");
    expect(actorId.length).toBeGreaterThan(0);
  });

  it("handles empty editor initialization", () => {
    const sync = editor.enableAutomerge();
    const doc = sync.getDoc();
    // Empty editors skip doc initialization so that applying remote changes
    // doesn't conflict with an independent root-level assignment.
    expect(doc.blockOrder).toBeUndefined();
    expect(doc.blocks).toBeUndefined();
  });
});
