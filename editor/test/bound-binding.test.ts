import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { Editor } from "@/editor";
import { Transaction } from "@/transaction";
import { NoteBinding } from "../src/bound/binding";
import { portFor } from "../src/bound/index";
import { markSteps, marksAfterInsert, textDiff } from "../src/bound/marks";
import type { Edit, NoteBlock, NoteHost } from "../src/bound/types";
// The stand-in is plain JavaScript shared with the demo page.
import "../../desktop/ui/editor/memory-host.js";

type MemoryHost = NoteHost & {
  remote(edits: Array<Record<string, unknown>>): Edit[];
  blocks(): NoteBlock[];
  sent(): Edit[];
  clearSent(): void;
};
const createHost = (globalThis as any).SpriteMemoryHost.create as (blocks: Partial<NoteBlock>[]) => MemoryHost;

const para = (id: string, text: string): NoteBlock => ({ id, kind: "paragraph", level: 0, checked: false, text, marks: [] });

describe("the bound editor", () => {
  let root: HTMLElement;
  let editor: Editor;
  let host: MemoryHost;
  let binding: NoteBinding;
  let port: ReturnType<typeof portFor>;

  async function open(blocks: NoteBlock[]): Promise<void> {
    host = createHost(blocks);
    editor = new Editor(root);
    port = portFor(editor);
    binding = new NoteBinding(port, host);
    await binding.start();
  }

  const ctrl = (id: string) => (editor as any).controllerMap.get(id);

  /** Type or delete at the caret, the way the browser reports it. */
  function input(id: string, inputType: string, data?: string): void {
    ctrl(id).contentEditable.dispatchEvent(new InputEvent("beforeinput", { inputType, data, cancelable: true, bubbles: true }));
  }

  /** What the editor shows, in the host's terms. */
  function shown(): Array<{ id: string; text: string }> {
    return editor.getBlocks().map((b) => ({ id: b.id, text: b.content.text }));
  }
  function held(): Array<{ id: string; text: string }> {
    return host.blocks().map((b) => ({ id: b.id, text: b.text }));
  }

  beforeEach(() => {
    root = document.createElement("div");
    document.body.appendChild(root);
  });

  afterEach(() => {
    binding.stop();
    editor.destroy();
    root.remove();
  });

  it("opens the host's note", async () => {
    await open([
      { id: "h", kind: "heading", level: 2, checked: false, text: "Title", marks: [] },
      { id: "t", kind: "task", level: 0, checked: true, text: "Done", marks: [{ name: "bold", value: true, start: 0, end: 2 }] },
    ]);
    const [h, t] = editor.getBlocks();
    expect([h.type, h.metadata.level, h.content.text]).toEqual(["heading", 2, "Title"]);
    expect([t.type, t.metadata.checked]).toEqual(["checklist", true]);
    expect(t.content.attributesAt(0)).toEqual({ bold: true });
    expect(t.content.attributesAt(3)).toEqual({});
    expect(host.sent()).toEqual([]);
  });

  it("typing sends one insert per key", async () => {
    await open([para("b1", "Hello")]);
    editor.focusBlock("b1", 5);
    input("b1", "insertText", "!");
    input("b1", "insertText", "?");
    expect(host.sent()).toEqual([
      { op: "insert_text", block: "b1", offset: 5, text: "!" },
      { op: "insert_text", block: "b1", offset: 6, text: "?" },
    ]);
    expect(held()).toEqual(shown());
    expect(binding.timings.sent.length).toBe(2);
  });

  it("deleting sends one delete", async () => {
    await open([para("b1", "Hello")]);
    editor.focusBlock("b1", 5);
    input("b1", "deleteContentBackward");
    expect(host.sent()).toEqual([{ op: "delete_text", block: "b1", offset: 4, len: 1 }]);
    expect(host.blocks()[0].text).toBe("Hell");
  });

  it("splitting a block sends a delete and a new block after it", async () => {
    await open([para("b1", "Hello World"), para("b2", "Next")]);
    editor.bus.emit("block:split", { blockId: "b1", offset: 5 });
    const sent = host.sent();
    expect(sent).toContainEqual({ op: "delete_text", block: "b1", offset: 5, len: 6 });
    const inserted = sent.find((e) => e.op === "insert_block") as Extract<Edit, { op: "insert_block" }>;
    expect(inserted.at).toEqual({ after: "b1" });
    expect(held().map((b) => b.text)).toEqual(["Hello", " World", "Next"]);
    expect(held()).toEqual(shown());
  });

  it("joining two blocks sends an insert and a removed block", async () => {
    await open([para("b1", "Hello"), para("b2", " World")]);
    editor.bus.emit("block:merge", { blockId: "b2", direction: "backward" });
    const sent = host.sent();
    expect(sent).toContainEqual({ op: "insert_text", block: "b1", offset: 5, text: " World" });
    // The removal says where the block was and, being a join, where its text went.
    expect(sent).toContainEqual({ op: "delete_block", block: "b2", was: { after: "b1" }, into: { block: "b1", offset: 5 } });
    expect(held()).toEqual([{ id: "b1", text: "Hello World" }]);
    expect(held()).toEqual(shown());
  });

  it("a mark sends only the range that changed", async () => {
    await open([para("b1", "Hello World")]);
    ctrl("b1").applyTransaction(new Transaction("b1").applyAttributes(0, 5, { bold: true }));
    expect(host.sent()).toEqual([{ op: "set_mark", block: "b1", start: 0, end: 5, name: "bold", value: true }]);
    host.clearSent();

    // Typing inside the bold word sends the letter and no marks at all.
    editor.focusBlock("b1", 3);
    input("b1", "insertText", "x");
    expect(host.sent()).toEqual([{ op: "insert_text", block: "b1", offset: 3, text: "x" }]);
    expect(host.blocks()[0].marks).toEqual([{ name: "bold", value: true, start: 0, end: 6 }]);
    host.clearSent();

    ctrl("b1").applyTransaction(new Transaction("b1").removeAttributes(0, 3, ["bold"]));
    expect(host.sent()).toEqual([{ op: "clear_mark", block: "b1", start: 0, end: 3, name: "bold" }]);
    expect(host.blocks()[0].marks).toEqual([{ name: "bold", value: true, start: 3, end: 6 }]);
  });

  it("moving, removing and changing the kind of a block", async () => {
    await open([para("b1", "One"), para("b2", "Two"), para("b3", "Three")]);
    editor.moveBlock("b3", 0);
    expect(host.sent()).toEqual([{ op: "move_block", block: "b3", at: "start", from: { after: "b2" } }]);
    expect(held().map((b) => b.id)).toEqual(["b3", "b1", "b2"]);
    host.clearSent();

    editor.removeBlock("b1");
    expect(host.sent()).toEqual([{ op: "delete_block", block: "b1", was: { after: "b3" } }]);
    host.clearSent();

    editor.bus.emit("block:convertType", { blockId: "b2", newType: "heading", metadata: { level: 2 } });
    expect(host.sent()).toContainEqual({ op: "set_kind", block: "b2", kind: "heading", level: 2 });
    expect(host.blocks().find((b) => b.id === "b2")).toMatchObject({ kind: "heading", level: 2 });
  });

  it("a remote insert before the caret moves the caret with its character", async () => {
    await open([para("b1", "Hello World"), para("b2", "Other")]);
    editor.focusBlock("b1", 5);
    expect(port.getCaret()).toEqual({ block: "b1", offset: 5 });

    host.remote([{ op: "insert_text", block: "b1", offset: 0, text: "Hi! " }]);
    expect(editor.getBlock("b1")!.content.text).toBe("Hi! Hello World");
    expect(port.getCaret()).toEqual({ block: "b1", offset: 9 });

    // After the caret, and exactly at the caret: it stays.
    host.remote([{ op: "insert_text", block: "b1", offset: 12, text: "big " }]);
    host.remote([{ op: "insert_text", block: "b1", offset: 9, text: "," }]);
    expect(port.getCaret()).toEqual({ block: "b1", offset: 9 });

    // A delete that spans the caret pulls it to the start of the hole.
    host.remote([{ op: "delete_text", block: "b1", offset: 4, len: 7 }]);
    expect(port.getCaret()).toEqual({ block: "b1", offset: 4 });

    // Typing carries on at the caret, and nothing remote was echoed back.
    expect(host.sent()).toEqual([]);
    input("b1", "insertText", "X");
    expect(host.sent()).toEqual([{ op: "insert_text", block: "b1", offset: 4, text: "X" }]);
    expect(held()).toEqual(shown());
  });

  it("remote changes in other blocks leave the caret alone", async () => {
    await open([para("b1", "Hello"), para("b2", "Other")]);
    editor.focusBlock("b1", 2);
    host.remote([
      { op: "insert_text", block: "b2", offset: 5, text: " words" },
      { op: "insert_block", at: "start", id: "r1", kind: "task", level: 0, checked: false, text: "From the box" },
      { op: "set_checked", block: "r1", checked: true },
      { op: "set_mark", block: "b2", start: 0, end: 5, name: "italic", value: true },
      { op: "move_block", block: "b2", at: { before: "b1" } },
    ]);
    expect(shown()).toEqual([
      { id: "r1", text: "From the box" },
      { id: "b2", text: "Other words" },
      { id: "b1", text: "Hello" },
    ]);
    expect(editor.getBlock("r1")!.metadata.checked).toBe(true);
    expect(editor.getBlock("b2")!.content.attributesAt(1)).toEqual({ italic: true });
    expect(port.getCaret()).toEqual({ block: "b1", offset: 2 });
    expect(host.sent()).toEqual([]);

    host.remote([{ op: "delete_block", block: "b2" }]);
    expect(shown().map((b) => b.id)).toEqual(["r1", "b1"]);
    expect(host.sent()).toEqual([]);
  });

  it("remote changes are not in the person's undo history", async () => {
    await open([para("b1", "Hello")]);
    editor.focusBlock("b1", 5);
    input("b1", "insertText", "!");
    host.remote([{ op: "insert_block", at: "end", id: "r1", kind: "paragraph", level: 0, checked: false, text: "Box" }]);
    editor.undo();
    expect(shown().map((b) => b.id)).toContain("r1");
  });

  it("a refused edit stops the sending, is told, and the note is read again", async () => {
    await open([para("b1", "Hello")]);
    const failures: Array<unknown> = [];
    binding.onFailure((failure) => failures.push(failure && (failure.error as Error).message));
    const apply = host.apply.bind(host);
    let refuse = true;
    const asked: Edit[][] = [];
    host.apply = (edits) => {
      asked.push(edits);
      if (refuse) return Promise.reject(new Error("no"));
      return apply(edits);
    };
    editor.focusBlock("b1", 5);
    input("b1", "insertText", "!");
    await Promise.resolve();
    // The host does not have "!": nothing more goes out, nothing comes in.
    expect(binding.failure()).not.toBeNull();
    refuse = false;
    input("b1", "insertText", "?");
    host.remote([{ op: "insert_text", block: "b1", offset: 0, text: "Box " }]);
    expect(asked.length).toBe(1);
    await new Promise((done) => setTimeout(done, 0));
    // Read again: the editor shows what the host holds, and sending resumes.
    expect(binding.failure()).toBeNull();
    expect(failures).toEqual(["no", null]);
    expect(shown()).toEqual([{ id: "b1", text: "Box Hello" }]);
    input("b1", "insertText", "!");
    expect(held()).toEqual(shown());
    expect(asked.length).toBe(2);
  });

  it("an emoji replaced by another is sent whole", async () => {
    await open([para("b1", "a😀b")]);
    port.updateBlockContent("b1", editor.getBlock("b1")!.content.constructor.fromSpans([{ text: "a😁b", attributes: {} }]));
    expect(host.sent()).toEqual([
      { op: "delete_text", block: "b1", offset: 1, len: 2 },
      { op: "insert_text", block: "b1", offset: 1, text: "😁" },
    ]);
  });
});

describe("mark arithmetic", () => {
  it("finds one replaced run", () => {
    expect(textDiff("hello", "hello world")).toEqual({ offset: 5, removed: 0, inserted: " world" });
    expect(textDiff("hello", "hullo")).toEqual({ offset: 1, removed: 1, inserted: "u" });
    expect(textDiff("aaa", "aa")).toEqual({ offset: 2, removed: 1, inserted: "" });
  });

  it("never cuts a character in two", () => {
    expect(textDiff("a😀b", "a😁b")).toEqual({ offset: 1, removed: 2, inserted: "😁" });
    expect(textDiff("a😀b", "a🙀b")).toEqual({ offset: 1, removed: 2, inserted: "🙀" });
    expect(textDiff("😀", "😁😀")).toEqual({ offset: 0, removed: 0, inserted: "😁" });
    expect(textDiff("😀😀", "😀")).toEqual({ offset: 2, removed: 2, inserted: "" });
    expect(textDiff("a😀", "a")).toEqual({ offset: 1, removed: 2, inserted: "" });
  });

  it("only the differing range becomes a step", () => {
    const before = [{ name: "bold", value: true, start: 0, end: 5 }];
    const after = [{ name: "bold", value: true, start: 0, end: 8 }];
    expect(markSteps(before, after)).toEqual([{ op: "set_mark", name: "bold", value: true, start: 5, end: 8 }]);
    expect(markSteps(after, before)).toEqual([{ op: "clear_mark", name: "bold", start: 5, end: 8 }]);
    expect(markSteps(before, before)).toEqual([]);
  });

  it("a mark grows when text lands in it or right after it", () => {
    const marks = [{ name: "bold", value: true, start: 2, end: 4 }];
    expect(marksAfterInsert(marks, 4, 1)).toEqual([{ name: "bold", value: true, start: 2, end: 5 }]);
    expect(marksAfterInsert(marks, 2, 1)).toEqual([{ name: "bold", value: true, start: 3, end: 5 }]);
  });
});
