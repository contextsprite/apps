/**
 * Typing together, in the editor: the person's selection and a composition
 * under way survive another writer's change (notes design, section 2, card 5).
 * The real editor and the real binding on the stand-in host. Text and
 * selection only; marks are a later card. All text here is invented.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { Editor } from "@/editor";
import { NoteBinding } from "../src/bound/binding";
import { portFor } from "../src/bound/index";
import type { Edit, NoteBlock, NoteHost } from "../src/bound/types";
import "../../desktop/ui/editor/memory-host.js";

type MemoryHost = NoteHost & {
  remote(edits: Array<Record<string, unknown>>): Edit[];
  blocks(): NoteBlock[];
  sent(): Edit[];
};
const createHost = (globalThis as any).SpriteMemoryHost.create as (blocks: Partial<NoteBlock>[]) => MemoryHost;
const para = (id: string, text: string): NoteBlock => ({ id, kind: "paragraph", level: 0, checked: false, text, marks: [] });
const turn = () => new Promise((done) => setTimeout(done, 0));

describe("typing together in the editor", () => {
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
    binding.watchComposition(root);
    await binding.start();
  }

  const box = (id: string): HTMLElement => (editor as any).controllerMap.get(id).contentEditable;
  const shown = () => editor.getBlocks().map((b) => b.content.text);
  const held = () => host.blocks().map((b) => b.text);
  const select = (a: [string, number], f: [string, number]) =>
    port.setSelection!({ block: a[0], offset: a[1] }, { block: f[0], offset: f[1] });
  const selection = () => {
    const s = port.getSelection!();
    return s ? [s.anchor.block, s.anchor.offset, s.focus.block, s.focus.offset] : null;
  };
  /** The selected text as the page has it, block ends as "|". */
  const selected = () => {
    const s = port.getSelection!();
    if (!s) return "";
    const blocks = editor.getBlocks();
    const [ia, ifo] = [blocks.findIndex((b) => b.id === s.anchor.block), blocks.findIndex((b) => b.id === s.focus.block)];
    const forward = ia < ifo || (ia === ifo && s.anchor.offset <= s.focus.offset);
    const [from, to, i, j] = forward ? [s.anchor, s.focus, ia, ifo] : [s.focus, s.anchor, ifo, ia];
    if (i === j) return blocks[i].content.text.slice(from.offset, to.offset);
    return [blocks[i].content.text.slice(from.offset), ...blocks.slice(i + 1, j).map((b) => b.content.text), blocks[j].content.text.slice(0, to.offset)].join("|");
  };
  /** Both ends are in blocks that exist, inside their text. */
  function expectInsideTheText(): void {
    const s = port.getSelection!();
    const ends = s ? [s.anchor, s.focus] : port.getCaret() ? [port.getCaret()!] : [];
    for (const end of ends) {
      const block = editor.getBlock(end.block);
      expect(block, "the selection is in a block that exists").toBeTruthy();
      expect(end.offset).toBeGreaterThanOrEqual(0);
      expect(end.offset).toBeLessThanOrEqual(block!.content.text.length);
    }
  }
  function type(id: string, data: string): void {
    box(id).dispatchEvent(new InputEvent("beforeinput", { inputType: "insertText", data, cancelable: true, bubbles: true }));
  }
  /** What an input method does: the text in the page changes, with no key the editor handles. */
  async function compose(id: string, offset: number, text: string): Promise<void> {
    const walker = document.createTreeWalker(box(id), NodeFilter.SHOW_TEXT);
    let left = offset;
    let node = walker.nextNode() as Text | null;
    while (node && left > node.data.length) {
      left -= node.data.length;
      node = walker.nextNode() as Text | null;
    }
    expect(node, "a text node to compose in").toBeTruthy();
    node!.insertData(left, text);
    await Promise.resolve();
    await Promise.resolve();
  }
  const composition = (id: string, name: "compositionstart" | "compositionend") =>
    box(id).dispatchEvent(new CompositionEvent(name, { bubbles: true }));

  beforeEach(() => {
    root = document.createElement("div");
    document.body.appendChild(root);
  });
  afterEach(() => {
    binding.stop();
    editor.destroy();
    root.remove();
  });

  // ── Selection ────────────────────────────────────────────────────

  it("selection: a caret stays on its character through a remote insert before, at and after it", async () => {
    await open([para("b1", "Hello World")]);
    editor.focusBlock("b1", 5);
    host.remote([{ op: "insert_text", block: "b1", offset: 2, text: "__" }]);
    expect(port.getCaret()).toEqual({ block: "b1", offset: 7 });
    host.remote([{ op: "insert_text", block: "b1", offset: 7, text: "at" }]);
    expect(port.getCaret()).toEqual({ block: "b1", offset: 7 });
    host.remote([{ op: "insert_text", block: "b1", offset: 12, text: "after" }]);
    expect(port.getCaret()).toEqual({ block: "b1", offset: 7 });
    expect(port.getSelection!()).toBeNull();
    expect(shown()).toEqual(held());
  });

  it("selection: a range inside a block keeps its letters through a remote insert before, inside and after", async () => {
    await open([para("b1", "Hello World again"), para("b2", "Other")]);
    select(["b1", 6], ["b1", 11]);
    expect(selected()).toBe("World");

    host.remote([{ op: "insert_text", block: "b1", offset: 0, text: "Oh. " }]);
    expect(selection()).toEqual(["b1", 10, "b1", 15]);
    expect(selected()).toBe("World");

    // Inside: the range grows around what was put in it.
    host.remote([{ op: "insert_text", block: "b1", offset: 12, text: "--" }]);
    expect(selection()).toEqual(["b1", 10, "b1", 17]);
    expect(selected()).toBe("Wo--rld");

    host.remote([{ op: "insert_text", block: "b1", offset: 20, text: "!" }]);
    expect(selection()).toEqual(["b1", 10, "b1", 17]);

    // Exactly at its end: outside it. Exactly at its start: by the caret's
    // rule ("text put exactly at the caret goes after it") it is inside.
    host.remote([{ op: "insert_text", block: "b1", offset: 17, text: ">" }]);
    expect(selected()).toBe("Wo--rld");
    host.remote([{ op: "insert_text", block: "b1", offset: 10, text: "<" }]);
    expect(selected()).toBe("<Wo--rld");
    expect(shown()).toEqual(held());
    expectInsideTheText();
  });

  it("selection: a range made backwards keeps its direction", async () => {
    await open([para("b1", "Hello World again")]);
    select(["b1", 11], ["b1", 6]);
    host.remote([{ op: "insert_text", block: "b1", offset: 0, text: "Oh. " }]);
    expect(selection()).toEqual(["b1", 15, "b1", 10]);
    expect(selected()).toBe("World");
  });

  it("selection: a range across blocks survives changes before it, inside it and after it", async () => {
    await open([para("b1", "First block"), para("b2", "Middle"), para("b3", "Third block")]);
    select(["b1", 6], ["b3", 5]);
    expect(selected()).toBe("block|Middle|Third");

    host.remote([{ op: "insert_text", block: "b1", offset: 0, text: "The " }]);
    expect(selected()).toBe("block|Middle|Third");
    host.remote([{ op: "insert_text", block: "b2", offset: 3, text: "~" }]);
    expect(selected()).toBe("block|Mid~dle|Third");
    host.remote([{ op: "insert_text", block: "b3", offset: 11, text: " ends" }]);
    expect(selected()).toBe("block|Mid~dle|Third");
    expect(selection()).toEqual(["b1", 10, "b3", 5]);

    // Blocks put in and taken out between the two ends.
    host.remote([{ op: "insert_block", at: { after: "b1" }, id: "r1", kind: "paragraph", level: 0, checked: false, text: "New" }]);
    expect(selected()).toBe("block|New|Mid~dle|Third");
    host.remote([{ op: "delete_block", block: "b2" }]);
    expect(selected()).toBe("block|New|Third");
    expect(shown()).toEqual(held());
    expectInsideTheText();
  });

  it("selection: a remote delete over part of it leaves what is left, and never points outside the text", async () => {
    await open([para("b1", "Hello World again"), para("b2", "Other")]);
    select(["b1", 6], ["b1", 11]);
    // "rld ag" goes: "Wo" is left.
    host.remote([{ op: "delete_text", block: "b1", offset: 8, len: 6 }]);
    expect(shown()[0]).toBe("Hello Woain");
    expect(selection()).toEqual(["b1", 6, "b1", 8]);
    expect(selected()).toBe("Wo");
    // The start goes: "o" is left.
    host.remote([{ op: "delete_text", block: "b1", offset: 4, len: 3 }]);
    expect(selected()).toBe("o");
    expectInsideTheText();
    // All of it goes: a caret at the hole.
    host.remote([{ op: "delete_text", block: "b1", offset: 2, len: 5 }]);
    expect(port.getSelection!()).toBeNull();
    expect(port.getCaret()).toEqual({ block: "b1", offset: 2 });
    expect(shown()[0]).toBe("Hen");
    // A delete of everything after the caret: still inside.
    host.remote([{ op: "delete_text", block: "b1", offset: 0, len: 3 }]);
    expect(port.getCaret()).toEqual({ block: "b1", offset: 0 });
    expectInsideTheText();
  });

  it("selection: the block one end is in is removed, and a caret is left at the other end", async () => {
    await open([para("b1", "First block"), para("b2", "Middle"), para("b3", "Third block")]);
    select(["b1", 6], ["b3", 5]);
    host.remote([{ op: "delete_block", block: "b3" }]);
    expect(port.getSelection!()).toBeNull();
    expect(port.getCaret()).toEqual({ block: "b1", offset: 6 });
    expectInsideTheText();
    expect(shown()).toEqual(held());
  });

  // ── Block moves by another writer, around the caret ──────────────

  it("blocks: another writer splits the block the caret is in, before the caret: the caret stays in the first block, at its end", async () => {
    // What the host sends for a split: the tail deleted, a new block with it.
    // The binding cannot know the tail moved, so the caret does not follow
    // its letter into the new block. The text is whole; nothing is lost.
    await open([para("b1", "Hello World")]);
    editor.focusBlock("b1", 8);
    host.remote([
      { op: "delete_text", block: "b1", offset: 5, len: 6 },
      { op: "insert_block", at: { after: "b1" }, id: "r1", kind: "paragraph", level: 0, checked: false, text: " World" },
    ]);
    expect(shown()).toEqual(["Hello", " World"]);
    expect(port.getCaret()).toEqual({ block: "b1", offset: 5 });
    type("b1", "!");
    expect(held()).toEqual(["Hello!", " World"]);
    expect(shown()).toEqual(held());
  });

  it("blocks: another writer inserts, moves and removes blocks next to the one being typed in", async () => {
    await open([para("b1", "One"), para("b2", "Two"), para("b3", "Three")]);
    editor.focusBlock("b2", 3);
    host.remote([{ op: "insert_block", at: "start", id: "r1", kind: "paragraph", level: 0, checked: false, text: "Zero" }]);
    type("b2", "!");
    host.remote([{ op: "delete_block", block: "b1" }]);
    type("b2", "?");
    host.remote([{ op: "move_block", block: "b3", at: "start" }]);
    type("b2", ".");
    expect(shown()).toEqual(["Three", "Zero", "Two!?."]);
    expect(shown()).toEqual(held());
    expect(port.getCaret()).toEqual({ block: "b2", offset: 6 });
  });

  it("blocks: the block being typed in is removed: the caret is let go and nothing more is sent for it", async () => {
    await open([para("b1", "One"), para("b2", "Two")]);
    editor.focusBlock("b2", 3);
    type("b2", "!");
    host.remote([{ op: "delete_block", block: "b2" }]);
    expect(shown()).toEqual(["One"]);
    expect(shown()).toEqual(held());
    expectInsideTheText();
  });

  // ── Composition ──────────────────────────────────────────────────

  it("composition: a remote change waits until the composition ends, and is then applied", async () => {
    await open([para("b1", "Hello World"), para("b2", "Other")]);
    editor.focusBlock("b1", 5);
    composition("b1", "compositionstart");
    expect(binding.isComposing()).toBe(true);

    // In the block being composed in, and in another block: neither is drawn.
    host.remote([{ op: "insert_text", block: "b1", offset: 0, text: "[box] " }]);
    host.remote([{ op: "insert_text", block: "b2", offset: 5, text: " words" }]);
    expect(shown()).toEqual(["Hello World", "Other"]);
    expect(box("b1").textContent).toBe("Hello World");

    composition("b1", "compositionend");
    // Not in the same turn: the editor reads the composed text first.
    expect(shown()).toEqual(["Hello World", "Other"]);
    await turn();
    expect(shown()).toEqual(["[box] Hello World", "Other words"]);
    expect(shown()).toEqual(held());
    expect(port.getCaret()).toEqual({ block: "b1", offset: 11 });
  });

  it("composition: what is composed while a remote change is held lands on its letters on both sides", async () => {
    await open([para("b1", "Hello World")]);
    editor.focusBlock("b1", 5);
    composition("b1", "compositionstart");
    host.remote([{ op: "insert_text", block: "b1", offset: 0, text: "[box] " }]);
    host.remote([{ op: "delete_text", block: "b1", offset: 12, len: 5 }]);
    // The input method writes "é" after "Hello", then replaces it with "éa".
    await compose("b1", 5, "é");
    await compose("b1", 6, "a");
    expect(shown()).toEqual(["Helloéa World"]);
    // The host has the composed text where it belongs, after its own changes.
    expect(held()).toEqual(["[box] Helloéa "]);

    composition("b1", "compositionend");
    await turn();
    expect(shown()).toEqual(["[box] Helloéa "]);
    expect(shown()).toEqual(held());
    // Typing goes on at the right place.
    type("b1", "!");
    expect(shown()).toEqual(held());
  });

  it("composition: composed text at the very place the other writer writes goes first, on both sides", async () => {
    await open([para("b1", "Hello World")]);
    editor.focusBlock("b1", 5);
    composition("b1", "compositionstart");
    host.remote([{ op: "insert_text", block: "b1", offset: 5, text: "[box]" }]);
    await compose("b1", 5, "한");
    composition("b1", "compositionend");
    await turn();
    expect(shown()).toEqual(["Hello한[box] World"]);
    expect(shown()).toEqual(held());
  });

  it("composition: composed text inside what the other writer deleted is kept", async () => {
    await open([para("b1", "Hello World")]);
    editor.focusBlock("b1", 8);
    composition("b1", "compositionstart");
    host.remote([{ op: "delete_text", block: "b1", offset: 6, len: 5 }]);
    await compose("b1", 8, "ü");
    composition("b1", "compositionend");
    await turn();
    expect(shown()).toEqual(["Hello ü"]);
    expect(shown()).toEqual(held());
  });

  it("composition: a second composition that starts before the held changes are drawn keeps them held, in order", async () => {
    await open([para("b1", "Hello World")]);
    editor.focusBlock("b1", 11);
    composition("b1", "compositionstart");
    host.remote([{ op: "insert_text", block: "b1", offset: 0, text: "1" }]);
    composition("b1", "compositionend");
    composition("b1", "compositionstart");
    await turn();
    host.remote([{ op: "insert_text", block: "b1", offset: 1, text: "2" }]);
    expect(shown()).toEqual(["Hello World"]);
    composition("b1", "compositionend");
    // A change that arrives after the end, before the held ones are drawn, waits behind them.
    host.remote([{ op: "insert_text", block: "b1", offset: 2, text: "3" }]);
    await turn();
    expect(shown()).toEqual(["123Hello World"]);
    expect(shown()).toEqual(held());
  });

  it("composition: the block being composed in is removed by the other writer: it goes when the composition ends", async () => {
    await open([para("b1", "One"), para("b2", "Two")]);
    editor.focusBlock("b2", 3);
    composition("b2", "compositionstart");
    host.remote([{ op: "delete_block", block: "b2" }]);
    expect(shown()).toEqual(["One", "Two"]);
    composition("b2", "compositionend");
    await turn();
    expect(shown()).toEqual(["One"]);
    expect(shown()).toEqual(held());
  });

  it("composition: an edit refused while changes are held reads the note again, and the held changes are not drawn a second time", async () => {
    await open([para("b1", "Hello"), para("b2", "Two")]);
    editor.focusBlock("b2", 3);
    composition("b2", "compositionstart");
    host.remote([{ op: "insert_text", block: "b1", offset: 5, text: " World" }]);
    expect(shown()).toEqual(["Hello", "Two"]);
    // The host refuses the composed text, and the note is read again.
    const apply = host.apply.bind(host);
    host.apply = () => Promise.reject(new Error("no"));
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      await compose("b2", 3, "é");
      for (let i = 0; i < 5 && binding.failure(); i++) await turn();
    } finally {
      errors.mockRestore();
      host.apply = apply;
    }
    expect(binding.failure()).toBeNull();
    expect(shown()).toEqual(["Hello World", "Two"]);
    // The note read again already has what was held: ending the composition draws nothing more.
    root.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }));
    await turn();
    expect(shown()).toEqual(["Hello World", "Two"]);
    expect(shown()).toEqual(held());
    // And a change that comes later is drawn once.
    host.remote([{ op: "insert_text", block: "b1", offset: 11, text: "!" }]);
    await turn();
    expect(shown()).toEqual(["Hello World!", "Two"]);
    expect(shown()).toEqual(held());
  });

  it("composition: a change that arrives right after the end, with nothing held, waits until the composed text is read", async () => {
    await open([para("b1", "Hello World")]);
    editor.focusBlock("b1", 5);
    composition("b1", "compositionstart");
    // The input method puts its text in the page and ends at once; the editor has not read it yet.
    (document.createTreeWalker(box("b1"), NodeFilter.SHOW_TEXT).nextNode() as Text).insertData(5, "é");
    composition("b1", "compositionend");
    host.remote([{ op: "insert_text", block: "b1", offset: 0, text: "[box] " }]);
    // Not drawn in this turn: drawing now would put the block back without "é".
    expect(box("b1").textContent).toBe("Helloé World");
    await turn();
    await turn();
    expect(shown()).toEqual(["[box] Helloé World"]);
    expect(shown()).toEqual(held());
  });
});
