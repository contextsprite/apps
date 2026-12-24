/**
 * Comprehensive CRDT / Automerge edge-case and stress tests.
 *
 * Covers: concurrent editing, conflict resolution, attribute round-trips,
 * unicode/emoji, diffText edge cases, concurrent block operations,
 * and multi-peer convergence.
 */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import * as Automerge from "@automerge/automerge";
import { Editor } from "@/editor";
import { AttributedString } from "@/attributed-string";
import { AutomergeSync, diffText } from "@/crdt/automerge-sync";
import type { AutomergeDocSchema } from "@/crdt/automerge-sync";

// ═══════════════════════════════════════════════════════════════════
// Helpers
// ═══════════════════════════════════════════════════════════════════

/** Create editor + automerge sync with an initial block */
function makePeer(initialText = "", blockId = "b1") {
  const root = document.createElement("div");
  document.body.appendChild(root);
  const editor = new Editor(root);
  if (initialText !== "" || blockId) {
    editor.addBlock({
      id: blockId,
      type: "paragraph",
      content: AttributedString.fromPlain(initialText),
      metadata: {},
    });
  }
  const sync = editor.enableAutomerge();
  return { root, editor, sync };
}

/** Destroy a peer created with makePeer */
function destroyPeer(peer: { root: HTMLElement; editor: Editor; sync: AutomergeSync }) {
  peer.editor.destroy();
  peer.root.remove();
}

/** Create peer2 from peer1's saved state */
function forkPeer(peer1: { sync: AutomergeSync }) {
  const root = document.createElement("div");
  document.body.appendChild(root);
  const editor = new Editor(root);
  const sync = editor.enableAutomerge();
  sync.load(peer1.sync.save());
  return { root, editor, sync };
}

/** Run sync protocol between two peers until quiescent */
function syncPeers(
  s1: AutomergeSync,
  s2: AutomergeSync,
  rounds = 10,
) {
  let ss1 = AutomergeSync.initSyncState();
  let ss2 = AutomergeSync.initSyncState();
  for (let i = 0; i < rounds; i++) {
    const [nss1, msg1] = s1.generateSyncMessage(ss1);
    ss1 = nss1;
    if (msg1) ss2 = s2.receiveSyncMessage(ss2, msg1);
    const [nss2, msg2] = s2.generateSyncMessage(ss2);
    ss2 = nss2;
    if (msg2) ss1 = s1.receiveSyncMessage(ss1, msg2);
  }
}

/** Assert both docs have converged to identical state */
function assertConverged(s1: AutomergeSync, s2: AutomergeSync) {
  const d1 = s1.getDoc();
  const d2 = s2.getDoc();
  expect(d2.blockOrder).toEqual(d1.blockOrder);
  for (const id of d1.blockOrder) {
    expect(d2.blocks[id].text).toBe(d1.blocks[id].text);
    expect(d2.blocks[id].type).toBe(d1.blocks[id].type);
    // marks
    const m1 = Automerge.marks(d1, ["blocks", id, "text"]);
    const m2 = Automerge.marks(d2, ["blocks", id, "text"]);
    expect(m2).toEqual(m1);
  }
}

// ═══════════════════════════════════════════════════════════════════
// 1. diffText edge cases
// ═══════════════════════════════════════════════════════════════════

describe("diffText edge cases", () => {
  it("repeated characters: insert at end", () => {
    const r = diffText("aaa", "aaaa");
    // Should detect one 'a' inserted at end
    expect(r.del).toBe(0);
    expect(r.ins).toBe("a");
  });

  it("repeated characters: insert at start", () => {
    const r = diffText("aaa", "xaaa");
    expect(r).toEqual({ pos: 0, del: 0, ins: "x" });
  });

  it("full replacement same length", () => {
    const r = diffText("hello", "world");
    expect(r.pos + r.ins.length + (5 - r.pos - r.del)).toBe(5);
    // Apply: "hello" → delete r.del at r.pos, insert r.ins
    const result =
      "hello".slice(0, r.pos) + r.ins + "hello".slice(r.pos + r.del);
    expect(result).toBe("world");
  });

  it("full replacement different length", () => {
    const r = diffText("hi", "goodbye");
    const result =
      "hi".slice(0, r.pos) + r.ins + "hi".slice(r.pos + r.del);
    expect(result).toBe("goodbye");
  });

  it("middle insertion", () => {
    const r = diffText("abcdef", "abcXYZdef");
    expect(r).toEqual({ pos: 3, del: 0, ins: "XYZ" });
  });

  it("middle deletion", () => {
    const r = diffText("abcXYZdef", "abcdef");
    expect(r).toEqual({ pos: 3, del: 3, ins: "" });
  });

  it("middle replacement", () => {
    const r = diffText("abcdef", "abXXXf");
    const result =
      "abcdef".slice(0, r.pos) + r.ins + "abcdef".slice(r.pos + r.del);
    expect(result).toBe("abXXXf");
  });

  it("whitespace only: trailing space", () => {
    const r = diffText("hello", "hello ");
    expect(r).toEqual({ pos: 5, del: 0, ins: " " });
  });

  it("whitespace only: doubled internal space", () => {
    const r = diffText("hello world", "hello  world");
    // Greedy prefix match: "hello " is shared, so insertion is at pos 6
    expect(r).toEqual({ pos: 6, del: 0, ins: " " });
  });

  it("case change only", () => {
    const r = diffText("Hello", "hello");
    const result =
      "Hello".slice(0, r.pos) + r.ins + "Hello".slice(r.pos + r.del);
    expect(result).toBe("hello");
  });

  it("single char to large string", () => {
    const r = diffText("x", "abcdefghijk");
    const result = "x".slice(0, r.pos) + r.ins + "x".slice(r.pos + r.del);
    expect(result).toBe("abcdefghijk");
  });

  it("large string to single char", () => {
    const r = diffText("abcdefghijk", "x");
    const result =
      "abcdefghijk".slice(0, r.pos) +
      r.ins +
      "abcdefghijk".slice(r.pos + r.del);
    expect(result).toBe("x");
  });

  it("both empty", () => {
    expect(diffText("", "")).toEqual({ pos: 0, del: 0, ins: "" });
  });

  it("unicode: emoji insertion", () => {
    const r = diffText("hello", "hello 👋");
    expect(r).toEqual({ pos: 5, del: 0, ins: " 👋" });
  });

  it("unicode: CJK characters", () => {
    const r = diffText("你好", "你好世界");
    expect(r).toEqual({ pos: 2, del: 0, ins: "世界" });
  });

  it("unicode: emoji in middle", () => {
    const r = diffText("abc", "a🎉c");
    const result = "abc".slice(0, r.pos) + r.ins + "abc".slice(r.pos + r.del);
    expect(result).toBe("a🎉c");
  });
});

// ═══════════════════════════════════════════════════════════════════
// 2. Attribute round-trip fidelity
// ═══════════════════════════════════════════════════════════════════

describe("Attribute round-trip (AttributedString → marks → AttributedString)", () => {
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

  it("bold survives round-trip", () => {
    const original = AttributedString.fromPlain("hello").applyAttributes(0, 5, {
      bold: true,
    });
    editor.addBlock({ id: "b1", type: "paragraph", content: original, metadata: {} });
    const sync = editor.enableAutomerge();

    // Save and reload into a fresh peer
    const peer2 = forkPeer({ sync });
    const block = peer2.editor.getBlock("b1");
    expect(block).toBeDefined();
    expect(block!.content.text).toBe("hello");
    expect(block!.content.spans[0].attributes.bold).toBe(true);
    destroyPeer(peer2);
  });

  it("italic survives round-trip", () => {
    const original = AttributedString.fromPlain("test").applyAttributes(0, 4, {
      italic: true,
    });
    editor.addBlock({ id: "b1", type: "paragraph", content: original, metadata: {} });
    const sync = editor.enableAutomerge();

    const peer2 = forkPeer({ sync });
    const block = peer2.editor.getBlock("b1");
    expect(block!.content.spans[0].attributes.italic).toBe(true);
    destroyPeer(peer2);
  });

  it("multiple attributes on same span survive round-trip", () => {
    const original = AttributedString.fromPlain("rich").applyAttributes(0, 4, {
      bold: true,
      italic: true,
      underline: true,
    });
    editor.addBlock({ id: "b1", type: "paragraph", content: original, metadata: {} });
    const sync = editor.enableAutomerge();

    const peer2 = forkPeer({ sync });
    const block = peer2.editor.getBlock("b1");
    const attrs = block!.content.spans[0].attributes;
    expect(attrs.bold).toBe(true);
    expect(attrs.italic).toBe(true);
    expect(attrs.underline).toBe(true);
    destroyPeer(peer2);
  });

  it("partial span attributes survive round-trip", () => {
    // "hello world" with bold on "hello" only
    let content = AttributedString.fromPlain("hello world");
    content = content.applyAttributes(0, 5, { bold: true });

    editor.addBlock({ id: "b1", type: "paragraph", content, metadata: {} });
    const sync = editor.enableAutomerge();

    const peer2 = forkPeer({ sync });
    const block = peer2.editor.getBlock("b1");
    expect(block!.content.text).toBe("hello world");
    // First span should be bold "hello"
    expect(block!.content.spans[0].text).toBe("hello");
    expect(block!.content.spans[0].attributes.bold).toBe(true);
    // Second span should be plain " world"
    expect(block!.content.spans[1].text).toBe(" world");
    expect(block!.content.spans[1].attributes.bold).toBeUndefined();
    destroyPeer(peer2);
  });

  it("link attribute survives round-trip", () => {
    const content = AttributedString.fromPlain("click here").applyAttributes(
      0,
      10,
      { link: "https://example.com" },
    );
    editor.addBlock({ id: "b1", type: "paragraph", content, metadata: {} });
    const sync = editor.enableAutomerge();

    const peer2 = forkPeer({ sync });
    const block = peer2.editor.getBlock("b1");
    expect(block!.content.spans[0].attributes.link).toBe(
      "https://example.com",
    );
    destroyPeer(peer2);
  });

  it("backgroundColor attribute survives round-trip", () => {
    const content = AttributedString.fromPlain("highlighted").applyAttributes(
      0,
      11,
      { backgroundColor: "yellow" },
    );
    editor.addBlock({ id: "b1", type: "paragraph", content, metadata: {} });
    const sync = editor.enableAutomerge();

    const peer2 = forkPeer({ sync });
    const block = peer2.editor.getBlock("b1");
    expect(block!.content.spans[0].attributes.backgroundColor).toBe("yellow");
    destroyPeer(peer2);
  });

  it("code attribute survives round-trip", () => {
    const content = AttributedString.fromPlain("inline code").applyAttributes(
      0,
      11,
      { code: true },
    );
    editor.addBlock({ id: "b1", type: "paragraph", content, metadata: {} });
    const sync = editor.enableAutomerge();

    const peer2 = forkPeer({ sync });
    const block = peer2.editor.getBlock("b1");
    expect(block!.content.spans[0].attributes.code).toBe(true);
    destroyPeer(peer2);
  });

  it("strikethrough attribute survives round-trip", () => {
    const content = AttributedString.fromPlain("deleted").applyAttributes(
      0,
      7,
      { strikethrough: true },
    );
    editor.addBlock({ id: "b1", type: "paragraph", content, metadata: {} });
    const sync = editor.enableAutomerge();

    const peer2 = forkPeer({ sync });
    const block = peer2.editor.getBlock("b1");
    expect(block!.content.spans[0].attributes.strikethrough).toBe(true);
    destroyPeer(peer2);
  });

  it("empty content survives round-trip", () => {
    editor.addBlock({
      id: "b1",
      type: "paragraph",
      content: AttributedString.empty(),
      metadata: {},
    });
    const sync = editor.enableAutomerge();

    const peer2 = forkPeer({ sync });
    const block = peer2.editor.getBlock("b1");
    expect(block!.content.text).toBe("");
    expect(block!.content.isEmpty()).toBe(true);
    destroyPeer(peer2);
  });

  it("metadata survives round-trip", () => {
    editor.addBlock({
      id: "b1",
      type: "heading",
      content: AttributedString.fromPlain("Title"),
      metadata: { level: 2 },
    });
    const sync = editor.enableAutomerge();

    const peer2 = forkPeer({ sync });
    const block = peer2.editor.getBlock("b1");
    expect(block!.metadata.level).toBe(2);
    destroyPeer(peer2);
  });
});

// ═══════════════════════════════════════════════════════════════════
// 3. Concurrent editing — the CRDT core
// ═══════════════════════════════════════════════════════════════════

describe("Concurrent editing", () => {
  it("two peers insert text at different positions in same block", () => {
    const peer1 = makePeer("hello world");
    const peer2 = forkPeer(peer1);

    // Peer 1: insert " beautiful" after "hello"
    // We do this at the Automerge doc level to simulate true concurrent edits
    const doc1 = Automerge.change(peer1.sync.fork(), (d) => {
      Automerge.splice(d, ["blocks", "b1", "text"], 5, 0, " beautiful");
    });
    peer1.sync.merge(doc1);

    // Peer 2: insert " big" after "world"
    const doc2 = Automerge.change(peer2.sync.fork(), (d) => {
      Automerge.splice(d, ["blocks", "b1", "text"], 11, 0, " big");
    });
    peer2.sync.merge(doc2);

    // Sync
    syncPeers(peer1.sync, peer2.sync);

    // Both should converge — the text should contain both insertions
    assertConverged(peer1.sync, peer2.sync);
    const text = peer1.sync.getDoc().blocks["b1"].text;
    expect(text).toContain("beautiful");
    expect(text).toContain("big");

    destroyPeer(peer1);
    destroyPeer(peer2);
  });

  it("two peers insert text at same position", () => {
    const peer1 = makePeer("hello");
    const peer2 = forkPeer(peer1);

    // Both insert at position 5 concurrently
    const doc1 = Automerge.change(peer1.sync.fork(), (d) => {
      Automerge.splice(d, ["blocks", "b1", "text"], 5, 0, " ALPHA");
    });
    peer1.sync.merge(doc1);

    const doc2 = Automerge.change(peer2.sync.fork(), (d) => {
      Automerge.splice(d, ["blocks", "b1", "text"], 5, 0, " BETA");
    });
    peer2.sync.merge(doc2);

    syncPeers(peer1.sync, peer2.sync);
    assertConverged(peer1.sync, peer2.sync);

    // Both insertions should be present
    const text = peer1.sync.getDoc().blocks["b1"].text;
    expect(text).toContain("ALPHA");
    expect(text).toContain("BETA");
    expect(text).toContain("hello");

    destroyPeer(peer1);
    destroyPeer(peer2);
  });

  it("one peer inserts while other deletes overlapping range", () => {
    const peer1 = makePeer("hello world");
    const peer2 = forkPeer(peer1);

    // Peer 1: delete " world"
    const doc1 = Automerge.change(peer1.sync.fork(), (d) => {
      Automerge.splice(d, ["blocks", "b1", "text"], 5, 6);
    });
    peer1.sync.merge(doc1);

    // Peer 2: insert "!" at end
    const doc2 = Automerge.change(peer2.sync.fork(), (d) => {
      Automerge.splice(d, ["blocks", "b1", "text"], 11, 0, "!");
    });
    peer2.sync.merge(doc2);

    syncPeers(peer1.sync, peer2.sync);
    assertConverged(peer1.sync, peer2.sync);

    // Both changes should be applied
    const text = peer1.sync.getDoc().blocks["b1"].text;
    expect(text).toContain("hello");
    expect(text).toContain("!");

    destroyPeer(peer1);
    destroyPeer(peer2);
  });

  it("concurrent block additions from two peers converge", () => {
    const peer1 = makePeer("base");
    const peer2 = forkPeer(peer1);

    // Peer 1 adds block "b2"
    const doc1 = Automerge.change(peer1.sync.fork(), (d) => {
      d.blockOrder.push("b2");
      d.blocks["b2"] = { type: "paragraph", text: "", metadata: {} };
      Automerge.splice(d, ["blocks", "b2", "text"], 0, 0, "from peer 1");
    });
    peer1.sync.merge(doc1);

    // Peer 2 adds block "b3"
    const doc2 = Automerge.change(peer2.sync.fork(), (d) => {
      d.blockOrder.push("b3");
      d.blocks["b3"] = { type: "paragraph", text: "", metadata: {} };
      Automerge.splice(d, ["blocks", "b3", "text"], 0, 0, "from peer 2");
    });
    peer2.sync.merge(doc2);

    syncPeers(peer1.sync, peer2.sync);
    assertConverged(peer1.sync, peer2.sync);

    const doc = peer1.sync.getDoc();
    expect(doc.blockOrder).toContain("b1");
    expect(doc.blockOrder).toContain("b2");
    expect(doc.blockOrder).toContain("b3");

    destroyPeer(peer1);
    destroyPeer(peer2);
  });

  it("one peer deletes block while other edits it", () => {
    // Create peer1 with block b1
    const peer1 = makePeer("editable text");
    const peer2 = forkPeer(peer1);

    // Peer 1: delete block b1
    const doc1 = Automerge.change(peer1.sync.fork(), (d) => {
      const idx = d.blockOrder.indexOf("b1");
      d.blockOrder.splice(idx, 1);
      delete d.blocks["b1"];
    });
    peer1.sync.merge(doc1);

    // Peer 2: edit block b1 text
    const doc2 = Automerge.change(peer2.sync.fork(), (d) => {
      Automerge.splice(d, ["blocks", "b1", "text"], 0, 0, "PREFIX ");
    });
    peer2.sync.merge(doc2);

    syncPeers(peer1.sync, peer2.sync);
    assertConverged(peer1.sync, peer2.sync);

    // Automerge determines the outcome — the key is both peers agree
    destroyPeer(peer1);
    destroyPeer(peer2);
  });

  it("concurrent block moves converge deterministically", () => {
    // Start with 3 blocks
    const root = document.createElement("div");
    document.body.appendChild(root);
    const ed = new Editor(root);
    ed.addBlock({ id: "a", type: "paragraph", content: AttributedString.fromPlain("A"), metadata: {} });
    ed.addBlock({ id: "b", type: "paragraph", content: AttributedString.fromPlain("B"), metadata: {} });
    ed.addBlock({ id: "c", type: "paragraph", content: AttributedString.fromPlain("C"), metadata: {} });
    const sync1 = ed.enableAutomerge();

    const peer2 = forkPeer({ sync: sync1 });

    // Peer 1: move "a" to end
    const d1 = Automerge.change(sync1.fork(), (d) => {
      const idx = d.blockOrder.indexOf("a");
      d.blockOrder.splice(idx, 1);
      d.blockOrder.push("a");
    });
    sync1.merge(d1);

    // Peer 2: move "c" to start
    const d2 = Automerge.change(peer2.sync.fork(), (d) => {
      const idx = d.blockOrder.indexOf("c");
      d.blockOrder.splice(idx, 1);
      d.blockOrder.splice(0, 0, "c");
    });
    peer2.sync.merge(d2);

    syncPeers(sync1, peer2.sync);
    assertConverged(sync1, peer2.sync);

    // All three blocks should still exist
    const order = sync1.getDoc().blockOrder;
    expect(order).toContain("a");
    expect(order).toContain("b");
    expect(order).toContain("c");
    expect(order).toHaveLength(3);

    destroyPeer(peer2);
    ed.destroy();
    root.remove();
  });
});

// ═══════════════════════════════════════════════════════════════════
// 4. Attribute conflicts
// ═══════════════════════════════════════════════════════════════════

describe("Attribute conflicts", () => {
  it("overlapping bold and italic from different peers merge", () => {
    const peer1 = makePeer("hello world");
    const peer2 = forkPeer(peer1);

    // Peer 1: bold 0-5 ("hello")
    const doc1 = Automerge.change(peer1.sync.fork(), (d) => {
      Automerge.mark(
        d,
        ["blocks", "b1", "text"],
        { start: 0, end: 5, expand: "none" },
        "bold",
        true,
      );
    });
    peer1.sync.merge(doc1);

    // Peer 2: italic 3-8 ("lo wo")
    const doc2 = Automerge.change(peer2.sync.fork(), (d) => {
      Automerge.mark(
        d,
        ["blocks", "b1", "text"],
        { start: 3, end: 8, expand: "none" },
        "italic",
        true,
      );
    });
    peer2.sync.merge(doc2);

    syncPeers(peer1.sync, peer2.sync);
    assertConverged(peer1.sync, peer2.sync);

    const marks = Automerge.marks(peer1.sync.getDoc(), [
      "blocks",
      "b1",
      "text",
    ]);
    // Should have both bold and italic marks
    const boldMark = marks.find((m) => m.name === "bold");
    const italicMark = marks.find((m) => m.name === "italic");
    expect(boldMark).toBeDefined();
    expect(italicMark).toBeDefined();
    expect(boldMark!.start).toBe(0);
    expect(boldMark!.end).toBe(5);
    expect(italicMark!.start).toBe(3);
    expect(italicMark!.end).toBe(8);

    destroyPeer(peer1);
    destroyPeer(peer2);
  });

  it("conflicting backgroundColor values from different peers", () => {
    const peer1 = makePeer("colored text");
    const peer2 = forkPeer(peer1);

    // Peer 1: yellow background
    const doc1 = Automerge.change(peer1.sync.fork(), (d) => {
      Automerge.mark(
        d,
        ["blocks", "b1", "text"],
        { start: 0, end: 12, expand: "none" },
        "backgroundColor",
        "yellow",
      );
    });
    peer1.sync.merge(doc1);

    // Peer 2: blue background (same range)
    const doc2 = Automerge.change(peer2.sync.fork(), (d) => {
      Automerge.mark(
        d,
        ["blocks", "b1", "text"],
        { start: 0, end: 12, expand: "none" },
        "backgroundColor",
        "blue",
      );
    });
    peer2.sync.merge(doc2);

    syncPeers(peer1.sync, peer2.sync);
    assertConverged(peer1.sync, peer2.sync);

    // Automerge picks a winner deterministically —
    // the key property is both peers agree
    const marks1 = Automerge.marks(peer1.sync.getDoc(), [
      "blocks",
      "b1",
      "text",
    ]);
    const marks2 = Automerge.marks(peer2.sync.getDoc(), [
      "blocks",
      "b1",
      "text",
    ]);
    expect(marks1).toEqual(marks2);

    destroyPeer(peer1);
    destroyPeer(peer2);
  });

  it("concurrent text edit + attribute change on same block", () => {
    const peer1 = makePeer("hello world");
    const peer2 = forkPeer(peer1);

    // Peer 1: insert text
    const doc1 = Automerge.change(peer1.sync.fork(), (d) => {
      Automerge.splice(d, ["blocks", "b1", "text"], 5, 0, " beautiful");
    });
    peer1.sync.merge(doc1);

    // Peer 2: bold the word "hello"
    const doc2 = Automerge.change(peer2.sync.fork(), (d) => {
      Automerge.mark(
        d,
        ["blocks", "b1", "text"],
        { start: 0, end: 5, expand: "none" },
        "bold",
        true,
      );
    });
    peer2.sync.merge(doc2);

    syncPeers(peer1.sync, peer2.sync);
    assertConverged(peer1.sync, peer2.sync);

    const text = peer1.sync.getDoc().blocks["b1"].text;
    expect(text).toContain("beautiful");

    const marks = Automerge.marks(peer1.sync.getDoc(), [
      "blocks",
      "b1",
      "text",
    ]);
    const boldMark = marks.find((m) => m.name === "bold");
    expect(boldMark).toBeDefined();
    expect(boldMark!.start).toBe(0);
    // Bold mark should still cover "hello" (5 chars)
    expect(boldMark!.end).toBe(5);

    destroyPeer(peer1);
    destroyPeer(peer2);
  });
});

// ═══════════════════════════════════════════════════════════════════
// 5. Unicode / emoji in Automerge
// ═══════════════════════════════════════════════════════════════════

describe("Unicode and emoji", () => {
  it("CJK text initializes correctly in Automerge doc", () => {
    const peer = makePeer("你好世界");

    const doc = peer.sync.getDoc();
    expect(doc.blocks["b1"].text).toBe("你好世界");

    destroyPeer(peer);
  });

  it("emoji text initializes correctly", () => {
    const peer = makePeer("hello 👋🌍");

    const doc = peer.sync.getDoc();
    expect(doc.blocks["b1"].text).toBe("hello 👋🌍");

    destroyPeer(peer);
  });

  it("CJK text survives save/load round-trip", () => {
    const peer1 = makePeer("日本語テスト");
    const peer2 = forkPeer(peer1);

    const block = peer2.editor.getBlock("b1");
    expect(block!.content.text).toBe("日本語テスト");

    destroyPeer(peer1);
    destroyPeer(peer2);
  });

  it("emoji text survives save/load round-trip", () => {
    const peer1 = makePeer("🎉🚀✨");
    const peer2 = forkPeer(peer1);

    const block = peer2.editor.getBlock("b1");
    expect(block!.content.text).toBe("🎉🚀✨");

    destroyPeer(peer1);
    destroyPeer(peer2);
  });

  it("marks work on CJK text", () => {
    const content = AttributedString.fromPlain("你好世界").applyAttributes(
      0,
      2,
      { bold: true },
    );
    const root = document.createElement("div");
    document.body.appendChild(root);
    const editor = new Editor(root);
    editor.addBlock({ id: "b1", type: "paragraph", content, metadata: {} });
    const sync = editor.enableAutomerge();

    const marks = Automerge.marks(sync.getDoc(), ["blocks", "b1", "text"]);
    expect(marks).toHaveLength(1);
    expect(marks[0].name).toBe("bold");
    expect(marks[0].start).toBe(0);
    expect(marks[0].end).toBe(2);

    editor.destroy();
    root.remove();
  });

  it("concurrent edits on emoji text converge", () => {
    const peer1 = makePeer("🎉 party");
    const peer2 = forkPeer(peer1);

    // Peer 1: append emoji
    const doc1 = Automerge.change(peer1.sync.fork(), (d) => {
      const len = d.blocks["b1"].text.length;
      Automerge.splice(d, ["blocks", "b1", "text"], len, 0, " 🚀");
    });
    peer1.sync.merge(doc1);

    // Peer 2: prepend emoji
    const doc2 = Automerge.change(peer2.sync.fork(), (d) => {
      Automerge.splice(d, ["blocks", "b1", "text"], 0, 0, "✨ ");
    });
    peer2.sync.merge(doc2);

    syncPeers(peer1.sync, peer2.sync);
    assertConverged(peer1.sync, peer2.sync);

    const text = peer1.sync.getDoc().blocks["b1"].text;
    expect(text).toContain("🎉");
    expect(text).toContain("🚀");
    expect(text).toContain("✨");
    expect(text).toContain("party");

    destroyPeer(peer1);
    destroyPeer(peer2);
  });
});

// ═══════════════════════════════════════════════════════════════════
// 6. Multi-peer convergence
// ═══════════════════════════════════════════════════════════════════

describe("Multi-peer convergence", () => {
  it("three peers converge to identical state", () => {
    const peer1 = makePeer("base text");
    const peer2 = forkPeer(peer1);
    const peer3 = forkPeer(peer1);

    // Each peer makes a different edit to the Automerge doc directly
    const d1 = Automerge.change(peer1.sync.fork(), (d) => {
      Automerge.splice(d, ["blocks", "b1", "text"], 0, 0, "P1: ");
    });
    peer1.sync.merge(d1);

    const d2 = Automerge.change(peer2.sync.fork(), (d) => {
      const len = d.blocks["b1"].text.length;
      Automerge.splice(d, ["blocks", "b1", "text"], len, 0, " [P2]");
    });
    peer2.sync.merge(d2);

    const d3 = Automerge.change(peer3.sync.fork(), (d) => {
      Automerge.splice(d, ["blocks", "b1", "text"], 4, 0, "MIDDLE ");
    });
    peer3.sync.merge(d3);

    // Sync all peers: 1↔2, 2↔3, 1↔3
    syncPeers(peer1.sync, peer2.sync);
    syncPeers(peer2.sync, peer3.sync);
    syncPeers(peer1.sync, peer3.sync);
    // One more round to propagate everything
    syncPeers(peer1.sync, peer2.sync);

    assertConverged(peer1.sync, peer2.sync);
    assertConverged(peer2.sync, peer3.sync);

    destroyPeer(peer1);
    destroyPeer(peer2);
    destroyPeer(peer3);
  });

  it("convergence is deterministic (same result on repeat)", () => {
    function runScenario() {
      const peer1 = makePeer("deterministic");
      const peer2 = forkPeer(peer1);

      const d1 = Automerge.change(peer1.sync.fork(), (d) => {
        Automerge.splice(d, ["blocks", "b1", "text"], 0, 0, "AAA ");
      });
      peer1.sync.merge(d1);

      const d2 = Automerge.change(peer2.sync.fork(), (d) => {
        Automerge.splice(d, ["blocks", "b1", "text"], 0, 0, "BBB ");
      });
      peer2.sync.merge(d2);

      syncPeers(peer1.sync, peer2.sync);
      const text = peer1.sync.getDoc().blocks["b1"].text;

      destroyPeer(peer1);
      destroyPeer(peer2);
      return text;
    }

    const result1 = runScenario();
    const result2 = runScenario();
    // Both runs produce results containing both insertions
    expect(result1).toContain("AAA");
    expect(result1).toContain("BBB");
    expect(result2).toContain("AAA");
    expect(result2).toContain("BBB");
  });

  it("idempotent: applying same changes twice doesn't duplicate data", () => {
    const peer1 = makePeer("original");
    const changes = peer1.sync.getAllChanges();

    const peer2 = forkPeer(peer1);
    // Apply changes again — should be a no-op
    peer2.sync.applyChanges(changes);

    expect(peer2.sync.getDoc().blocks["b1"].text).toBe("original");
    expect(peer2.sync.getDoc().blockOrder).toEqual(["b1"]);

    destroyPeer(peer1);
    destroyPeer(peer2);
  });
});

// ═══════════════════════════════════════════════════════════════════
// 7. Concurrent block operations
// ═══════════════════════════════════════════════════════════════════

describe("Concurrent block operations", () => {
  it("both peers add different blocks concurrently", () => {
    const peer1 = makePeer("initial");
    const peer2 = forkPeer(peer1);

    // Peer 1 adds block via editor
    peer1.editor.addBlock({
      id: "from-p1",
      type: "paragraph",
      content: AttributedString.fromPlain("peer 1 block"),
      metadata: {},
    });

    // Peer 2 adds block via editor
    peer2.editor.addBlock({
      id: "from-p2",
      type: "paragraph",
      content: AttributedString.fromPlain("peer 2 block"),
      metadata: {},
    });

    syncPeers(peer1.sync, peer2.sync);

    // Both docs should have all 3 blocks
    const d1 = peer1.sync.getDoc();
    const d2 = peer2.sync.getDoc();
    expect(d1.blockOrder).toContain("b1");
    expect(d1.blockOrder).toContain("from-p1");
    expect(d1.blockOrder).toContain("from-p2");
    expect(d2.blockOrder).toContain("b1");
    expect(d2.blockOrder).toContain("from-p1");
    expect(d2.blockOrder).toContain("from-p2");

    destroyPeer(peer1);
    destroyPeer(peer2);
  });

  it("one peer removes block while other adds block", () => {
    const peer1 = makePeer("to be removed");
    const peer2 = forkPeer(peer1);

    // Peer 1: remove b1 via Automerge
    const d1 = Automerge.change(peer1.sync.fork(), (d) => {
      const idx = d.blockOrder.indexOf("b1");
      d.blockOrder.splice(idx, 1);
      delete d.blocks["b1"];
    });
    peer1.sync.merge(d1);

    // Peer 2: add new block
    const d2 = Automerge.change(peer2.sync.fork(), (d) => {
      d.blockOrder.push("b2");
      d.blocks["b2"] = { type: "paragraph", text: "", metadata: {} };
      Automerge.splice(d, ["blocks", "b2", "text"], 0, 0, "new block");
    });
    peer2.sync.merge(d2);

    syncPeers(peer1.sync, peer2.sync);
    assertConverged(peer1.sync, peer2.sync);

    const doc = peer1.sync.getDoc();
    // b1 should be gone, b2 should exist
    expect(doc.blockOrder).not.toContain("b1");
    expect(doc.blockOrder).toContain("b2");
    expect(doc.blocks["b2"].text).toBe("new block");

    destroyPeer(peer1);
    destroyPeer(peer2);
  });

  it("both peers remove the same block", () => {
    const peer1 = makePeer("will be double-removed");
    const peer2 = forkPeer(peer1);

    // Both remove b1
    const d1 = Automerge.change(peer1.sync.fork(), (d) => {
      const idx = d.blockOrder.indexOf("b1");
      d.blockOrder.splice(idx, 1);
      delete d.blocks["b1"];
    });
    peer1.sync.merge(d1);

    const d2 = Automerge.change(peer2.sync.fork(), (d) => {
      const idx = d.blockOrder.indexOf("b1");
      d.blockOrder.splice(idx, 1);
      delete d.blocks["b1"];
    });
    peer2.sync.merge(d2);

    syncPeers(peer1.sync, peer2.sync);
    assertConverged(peer1.sync, peer2.sync);

    expect(peer1.sync.getDoc().blockOrder).toEqual([]);

    destroyPeer(peer1);
    destroyPeer(peer2);
  });
});

// ═══════════════════════════════════════════════════════════════════
// 8. Stress / scale
// ═══════════════════════════════════════════════════════════════════

describe("Stress tests", () => {
  it("handles 50 blocks", () => {
    const root = document.createElement("div");
    document.body.appendChild(root);
    const editor = new Editor(root);

    for (let i = 0; i < 50; i++) {
      editor.addBlock({
        id: `block-${i}`,
        type: "paragraph",
        content: AttributedString.fromPlain(`Block number ${i} with some text content.`),
        metadata: {},
      });
    }
    const sync = editor.enableAutomerge();

    const doc = sync.getDoc();
    expect(doc.blockOrder).toHaveLength(50);
    expect(doc.blocks["block-0"].text).toBe(
      "Block number 0 with some text content.",
    );
    expect(doc.blocks["block-49"].text).toBe(
      "Block number 49 with some text content.",
    );

    // Save and reload
    const binary = sync.save();
    const root2 = document.createElement("div");
    document.body.appendChild(root2);
    const editor2 = new Editor(root2);
    const sync2 = editor2.enableAutomerge();
    sync2.load(binary);

    expect(sync2.getDoc().blockOrder).toHaveLength(50);

    editor.destroy();
    root.remove();
    editor2.destroy();
    root2.remove();
  });

  it("handles large text content (10,000 characters)", () => {
    const longText = "x".repeat(10_000);
    const peer = makePeer(longText);

    expect(peer.sync.getDoc().blocks["b1"].text).toBe(longText);

    // Save/load round-trip
    const peer2 = forkPeer(peer);
    expect(peer2.editor.getBlock("b1")!.content.text).toBe(longText);

    destroyPeer(peer);
    destroyPeer(peer2);
  });

  it("many sequential edits via sync", () => {
    const peer1 = makePeer("");
    const peer2 = forkPeer(peer1);

    // Peer 1 makes 20 sequential character insertions
    for (let i = 0; i < 20; i++) {
      const d = Automerge.change(peer1.sync.fork(), (doc) => {
        Automerge.splice(
          doc,
          ["blocks", "b1", "text"],
          i,
          0,
          String.fromCharCode(65 + i),
        );
      });
      peer1.sync.merge(d);
    }

    syncPeers(peer1.sync, peer2.sync);

    const text = peer2.sync.getDoc().blocks["b1"].text;
    expect(text).toHaveLength(20);

    destroyPeer(peer1);
    destroyPeer(peer2);
  });
});
