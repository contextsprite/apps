/**
 * Typing together, from the page's side: the real page code
 * (desktop/ui/sections/notes.js: `cross`, `show`, the edits on their way and
 * the ones waiting) with the real binding and the real editor, against a
 * small host that keeps the two numbers as core/src/note_host.rs does.
 *
 * The host here is a stand-in written for this test, not the Rust one. The
 * two are held to each other by the cases in notes-moves.json, which the
 * Rust host's tests read as well. All text is invented.
 */
import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import { readFileSync } from "fs";
import { resolve } from "path";
import { mountBound } from "../src/bound/index";
import type { BoundEditor } from "../src/bound/index";
import { cross } from "../src/bound/moves";
import type { Edit } from "../src/bound/types";
import moves from "./notes-moves.json";

const source = readFileSync(resolve(__dirname, "../../desktop/ui/sections/notes.js"), "utf8");
const flush = async () => {
  for (let i = 0; i < 12; i++) await Promise.resolve();
};

interface HostBlock {
  id: string;
  text: string;
}

/** The host's side, as `HostState` in core/src/note_host.rs keeps it. */
class Host {
  counter = 0;
  applied = 0;
  sent: Array<{ n: number; changes: Edit[] }> = [];
  refusals: string[] = [];
  private made = 0;
  constructor(public blocks: HostBlock[]) {}

  open() {
    return {
      counter: this.counter,
      applied: this.applied,
      blocks: this.blocks.map((b) => ({ id: b.id, kind: "paragraph", level: 0, checked: false, text: b.text, marks: [], by: null })),
    };
  }

  private write(edit: Edit): void {
    const find = (id: string) => {
      const block = this.blocks.find((b) => b.id === id);
      if (!block) throw new Error("no such block");
      return block;
    };
    const index = (place: any): number => {
      if (place === "start") return 0;
      if (place === "end") return this.blocks.length;
      const id = place.after ?? place.before;
      const i = this.blocks.findIndex((b) => b.id === id);
      if (i < 0) throw new Error("no such block");
      return place.after !== undefined ? i + 1 : i;
    };
    switch (edit.op) {
      case "insert_text": {
        const b = find(edit.block);
        if (edit.offset > b.text.length) throw new Error("offset out of range");
        b.text = b.text.slice(0, edit.offset) + edit.text + b.text.slice(edit.offset);
        return;
      }
      case "delete_text": {
        const b = find(edit.block);
        if (edit.offset + edit.len > b.text.length) throw new Error("range out of range");
        b.text = b.text.slice(0, edit.offset) + b.text.slice(edit.offset + edit.len);
        return;
      }
      case "insert_block":
        this.blocks.splice(index(edit.at), 0, { id: edit.id, text: edit.text });
        return;
      case "delete_block":
        find(edit.block);
        this.blocks = this.blocks.filter((b) => b.id !== edit.block);
        return;
      case "move_block": {
        const b = find(edit.block);
        this.blocks = this.blocks.filter((other) => other !== b);
        this.blocks.splice(index(edit.at), 0, b);
        return;
      }
      default:
        return;
    }
  }

  /** The page's edits, made when it had seen batches up to `seen`: `apply` and `apply_past`. */
  apply(edits: Edit[], seen: number): void {
    this.applied += 1;
    if (seen > this.counter) throw new Error("the editor is ahead of the note");
    const unseen = this.sent.filter((each) => each.n > seen);
    const content = ["insert_text", "delete_text", "set_kind", "set_checked"];
    for (const raw of edits) {
      let pieces: Edit[] = [raw];
      const moved: Edit[][] = [];
      for (const batch of unseen) {
        // Text for a block that was truly removed (not joined into its neighbour) is refused.
        const lost = (piece: Edit) =>
          content.includes(piece.op) && batch.changes.some((c) => c.op === "delete_block" && !c.into && c.block === (piece as any).block);
        if (pieces.some(lost)) throw new Error("that block was removed on another device");
        // Two joins that go opposite ways: neither block is left to hold the text.
        const opposite = pieces.some((x) => batch.changes.some((y) =>
          x.op === "delete_block" && y.op === "delete_block" && !!x.into && !!y.into && x.into.block === y.block && y.into.block === x.block));
        if (opposite) throw new Error("those blocks were joined the other way round on another device");
        const [past, now] = cross(pieces, batch.changes, false);
        pieces = past;
        moved.push(now);
      }
      for (const piece of pieces) {
        if (piece.op === "delete_text" && piece.len === 0) continue;
        this.write(piece);
      }
      unseen.forEach((batch, i) => (batch.changes = moved[i]));
    }
  }

  /** Another writer's edits, already merged: applied here, and a batch made for the page. */
  remote(changes: Edit[]): any {
    changes = structuredClone(changes);
    const place = (id: string): any => {
      const i = this.blocks.findIndex((b) => b.id === id);
      return i > 0 ? { after: this.blocks[i - 1].id } : "start";
    };
    for (let i = 0; i < changes.length; i++) {
      const change = changes[i];
      // As `HostState::changes` sends them: a removal says where the block
      // was, and a removal after its text was put at the end of the block
      // before it says where the text went; a move says where it came from.
      if (change.op === "move_block") change.from = place(change.block);
      if (change.op === "delete_block") {
        change.was = place(change.block);
        const gone = this.blocks.find((b) => b.id === change.block);
        const before = this.blocks[this.blocks.findIndex((b) => b.id === change.block) - 1];
        const last = changes[i - 1];
        if (gone && gone.text && before && last && last.op === "insert_text" && last.block === before.id && last.text === gone.text && before.text.endsWith(gone.text)) {
          change.into = { block: before.id, offset: before.text.length - gone.text.length };
        }
      }
      this.write(change);
    }
    this.counter += 1;
    this.sent.push({ n: this.counter, changes: structuredClone(changes) });
    return { note: "n1", counter: this.counter, applied: this.applied, changes: structuredClone(changes), marks: {} };
  }

  /** A block made by the other writer. */
  fresh(): string {
    return "box-" + ++this.made;
  }
}

/** The page: notes.js run as the app runs it, with the app around it stood in for. */
class Page {
  note!: BoundEditor;
  root = document.createElement("div");
  /** Calls to `notes_apply` the host has not answered, oldest first. */
  calls: Array<{ edits: Edit[]; seen: number; resolve: () => void; reject: (e: unknown) => void }> = [];
  /** Batches on their way to the page, oldest first. */
  coming: any[] = [];
  said: string[] = [];
  /** Every edit the page has handed to `notes_apply`, in order. */
  given: Edit[] = [];
  private changed: (event: { payload: any }) => void = () => {};
  private section: any;

  constructor(public host: Host) {
    document.body.appendChild(this.root);
    const call = (name: string, args: any): Promise<any> => {
      switch (name) {
        case "notes_list":
          return Promise.resolve({ notes: [{ id: "n1", title: "Demo", at: 0 }] });
        case "notes_open":
          // Batches made before this answer are in it.
          this.coming = [];
          return Promise.resolve(structuredClone(host.open()));
        case "notes_apply":
          this.given.push(...structuredClone(args.edits));
          return new Promise<void>((resolve, reject) => this.calls.push({ edits: structuredClone(args.edits), seen: args.seen, resolve, reject }));
        case "notes_sync":
          return Promise.resolve({ sent: true, offline: false, title: "Demo" });
        default:
          return Promise.resolve({ sent: true });
      }
    };
    const el = (tag: string, cls?: string, text?: string) => {
      const made = document.createElement(tag);
      if (cls) made.className = cls;
      if (text) made.textContent = text;
      return made;
    };
    const sprite = {
      call,
      ago: () => "",
      banner: (words: string) => this.said.push(words),
      go: () => {},
      section: (_name: string, section: any) => (this.section = section),
    };
    const editor = {
      // The page moves batches past its own edits with the binding's rule (SpriteEditor.cross in the bundle).
      cross,
      mountBound: (element: HTMLElement, noteHost: any, options: any) => (this.note = mountBound(element, noteHost, options)),
    };
    (window as any).__TAURI__ = {
      event: {
        listen: (name: string, handler: any) => {
          if (name === "note-changed") this.changed = handler;
          return Promise.resolve(() => {});
        },
      },
    };
    const kept = { getItem: () => null, setItem: () => {} };
    new Function("$", "el", "sprite", "SpriteEditor", "setInterval", "setTimeout", "localStorage", source)(
      () => this.root, el, sprite, editor, () => 0, () => 0, kept,
    );
  }

  async open(): Promise<void> {
    this.section.show();
    for (let i = 0; i < 50 && !this.note; i++) await flush();
    if (!this.note) throw new Error("the note was not opened: " + this.said.join("; "));
    await this.note.ready;
    await flush();
  }

  close(): void {
    this.note?.destroy();
    this.root.remove();
  }

  private box(id: string): HTMLElement {
    return this.root.querySelector(`[data-block-id="${id}"] [contenteditable]`) as HTMLElement;
  }

  blocks(): HostBlock[] {
    return Array.from(this.root.querySelectorAll("[data-block-id]")).map((block) => ({
      id: (block as HTMLElement).dataset.blockId!,
      text: (block.querySelector("[contenteditable]") as HTMLElement).textContent ?? "",
    }));
  }
  texts(): string[] {
    return this.blocks().map((b) => b.text);
  }

  /** The person types at a place. */
  type(block: string, offset: number, text: string): void {
    this.note.setCaret(block, offset);
    for (const char of text) {
      this.box(block).dispatchEvent(new InputEvent("beforeinput", { inputType: "insertText", data: char, cancelable: true, bubbles: true }));
    }
  }
  /** The person selects [offset, offset + len) and deletes it. */
  erase(block: string, offset: number, len: number): void {
    this.note.setCaret(block, offset + len);
    for (let i = 0; i < len; i++) {
      this.box(block).dispatchEvent(new InputEvent("beforeinput", { inputType: "deleteContentBackward", cancelable: true, bubbles: true }));
    }
  }
  /** The person's edit, in the fixture's words. */
  edit(edit: Edit): void {
    if (edit.op === "insert_text") this.type(edit.block, edit.offset, edit.text);
    else if (edit.op === "delete_text") this.erase(edit.block, edit.offset, edit.len);
    else throw new Error("not a text edit");
  }
  /** Enter at a place, and Backspace at the start of a block. */
  key(block: string, offset: number, inputType: "insertParagraph" | "deleteContentBackward"): void {
    this.note.setCaret(block, offset);
    this.box(block).dispatchEvent(new InputEvent("beforeinput", { inputType, cancelable: true, bubbles: true }));
  }

  /** The box writes; the batch is on its way to the page. */
  boxWrites(changes: Edit[]): void {
    this.coming.push(this.host.remote(changes));
  }
  /** The oldest batch on its way reaches the page. */
  async show(): Promise<boolean> {
    const batch = this.coming.shift();
    if (!batch) return false;
    this.changed({ payload: batch });
    await flush();
    return true;
  }
  /** The oldest call on its way reaches the host, and its answer the page. */
  async send(): Promise<boolean> {
    const next = this.calls.shift();
    if (!next) return false;
    try {
      this.host.apply(next.edits, next.seen);
      next.resolve();
    } catch (error) {
      this.host.refusals.push(String((error as Error).message));
      next.reject((error as Error).message);
    }
    await flush();
    return true;
  }
  async settle(): Promise<void> {
    for (let i = 0; i < 400; i++) {
      const moved = (await this.send()) || (await this.show());
      await flush();
      if (!moved && this.calls.length === 0 && this.coming.length === 0 && !this.note.failure()) return;
    }
    throw new Error("the page and the host never came to rest");
  }

  /** The caret or both ends of the selection are in blocks that exist, inside their text. */
  selectionIsValid(): boolean {
    const selection = this.note.selection();
    const caret = this.note.caret();
    const ends = selection ? [selection.anchor, selection.focus] : caret ? [caret] : [];
    const blocks = this.blocks();
    return ends.every((end) => {
      const block = blocks.find((b) => b.id === end.block);
      return !!block && end.offset >= 0 && end.offset <= block.text.length;
    });
  }
}

const ins = (block: string, offset: number, text: string): Edit => ({ op: "insert_text", block, offset, text });
const del = (block: string, offset: number, len: number): Edit => ({ op: "delete_text", block, offset, len });
const blockOf = (id: string, text: string, after: string): Edit => ({ op: "insert_block", at: { after }, id, kind: "paragraph", level: 0, checked: false, text });

describe("typing together, from the page (notes.js)", () => {
  let page: Page;
  let host: Host;

  async function open(...texts: string[]): Promise<void> {
    host = new Host(texts.map((text, i) => ({ id: "b" + (i + 1), text })));
    page = new Page(host);
    await page.open();
  }
  const same = () => expect(page.texts()).toEqual(host.blocks.map((b) => b.text));

  // A refused edit is said on the console by the binding; the tests read it from the page instead.
  beforeEach(() => void vi.spyOn(console, "error").mockImplementation(() => {}));
  afterEach(() => {
    page?.close();
    vi.restoreAllMocks();
  });

  // ── The move rules over text: the shared cases ───────────────────

  for (const each of moves.cases) {
    it("moves: " + each.name, async () => {
      // The person's edits are on the page and on their way; the box's batch
      // was made without them and is shown before the host has them.
      host = new Host([{ id: "b", text: moves.text }]);
      page = new Page(host);
      await page.open();
      for (const edit of each.page as Edit[]) page.edit(edit);
      page.boxWrites(each.box as Edit[]);
      await page.show();
      expect(page.texts(), "the page, shown the box's change after its own edits").toEqual([each.want]);
      await page.settle();
      expect(host.blocks[0].text, "the host, given the person's edits after the box's change").toBe(each.want);
      expect(page.selectionIsValid()).toBe(true);
    });
  }

  it("moves: two batches arrive before an edit on its way is answered", async () => {
    await open("First paragraph.");
    page.type("b1", 3, "U");
    page.boxWrites([ins("b1", 0, "12345")]);
    page.boxWrites([ins("b1", 6, "Z")]);
    await page.show();
    await page.show();
    expect(page.texts()).toEqual(["12345FZirUst paragraph."]);
    expect(page.note.caret()).toEqual({ block: "b1", offset: 10 });
    await page.settle();
    same();

    // The edit reaches the host between the two batches, and a second key is typed after the first batch only.
    page.close();
    await open("First paragraph.");
    page.type("b1", 3, "U");
    page.boxWrites([ins("b1", 0, "12345")]);
    page.boxWrites([del("b1", 6, 4)]);
    await page.show();
    page.type("b1", 9, "V");
    await page.send();
    await page.show();
    await page.settle();
    expect(page.texts()).toEqual(["12345FUV paragraph."]);
    same();
  });

  it("moves: an edit the host refuses: the page reads the note again and both end on the host's text", async () => {
    await open("First paragraph.", "Second paragraph.");
    const told: unknown[] = [];
    page.note.onFailure((failure) => told.push(failure && String(failure.error)));
    // The host loses the block (a fault here: nothing told the page).
    host.blocks = host.blocks.filter((b) => b.id !== "b2");
    page.type("b2", 0, "x");
    page.type("b1", 0, "typed after the refused one ");
    await page.settle();
    expect(host.refusals).toEqual(["no such block"]);
    expect(told).toEqual(["Error: no such block", null]);
    expect(page.texts()).toEqual(["First paragraph."]);
    same();
    // The page goes on from what it read.
    page.type("b1", 5, "!");
    await page.settle();
    expect(page.texts()).toEqual(["First! paragraph."]);
    same();
  });

  it("composition: a batch that arrives while text is being composed waits, and the composed text and the batch end on one text", async () => {
    await open("Hello World", "Other");
    const text = page.root.querySelector('[data-block-id="b1"] [contenteditable]') as HTMLElement;
    page.note.setCaret("b1", 5);
    text.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
    page.boxWrites([ins("b1", 0, "[box] "), del("b1", 12, 5), ins("b2", 0, "An")]);
    await page.show();
    expect(page.texts()).toEqual(["Hello World", "Other"]);
    // The input method writes into the page; the editor reads it from there.
    const walker = document.createTreeWalker(text, NodeFilter.SHOW_TEXT);
    (walker.nextNode() as Text).insertData(5, "é");
    await flush();
    expect(page.texts()).toEqual(["Helloé World", "Other"]);
    // The host is given the composed text as it stands after the batch it counts as shown.
    await page.send();
    expect(host.blocks.map((b) => b.text)).toEqual(["[box] Helloé ", "AnOther"]);
    text.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }));
    await new Promise((done) => setTimeout(done, 0));
    await page.settle();
    expect(page.texts()).toEqual(["[box] Helloé ", "AnOther"]);
    same();
  });

  // ── Block moves ──────────────────────────────────────────────────

  it("blocks: the box inserts a block while the person types in the one before it and the one after it", async () => {
    await open("One", "Two");
    page.type("b1", 3, "!");
    page.boxWrites([blockOf(host.fresh(), "From the box", "b1")]);
    page.type("b2", 0, "?");
    await page.show();
    await page.settle();
    expect(page.texts()).toEqual(["One!", "From the box", "?Two"]);
    same();
  });

  it("blocks: the box removes the block next to the one being typed in", async () => {
    await open("One", "Two", "Three");
    page.type("b2", 3, "!");
    page.boxWrites([{ op: "delete_block", block: "b1" }]);
    page.type("b2", 4, "?");
    await page.show();
    await page.settle();
    expect(page.texts()).toEqual(["Two!?", "Three"]);
    expect(host.refusals).toEqual([]);
    same();
  });

  it("blocks: the box removes the block being typed in: the block goes, the edits made in it are refused, and the note is read again", async () => {
    // What the design expects (section 2 and BINDING.md): a deleted block
    // lets go of the caret, and an edit of a block the host no longer has is
    // refused, not put somewhere else; the page then reads the note again.
    // The removal wins; what was typed in that block is not kept.
    await open("One", "Two");
    page.type("b2", 3, "!");
    page.boxWrites([{ op: "delete_block", block: "b2" }]);
    await page.show();
    expect(page.texts()).toEqual(["One"]);
    await page.settle();
    expect(host.refusals).toEqual(["that block was removed on another device"]);
    expect(page.texts()).toEqual(["One"]);
    expect(page.selectionIsValid()).toBe(true);
    same();
  });

  it("blocks: the box splits the block the person types in, after the caret", async () => {
    await open("Hello World");
    page.type("b1", 2, "P");
    page.boxWrites([del("b1", 5, 6), blockOf(host.fresh(), " World", "b1")]);
    await page.show();
    await page.settle();
    expect(page.texts()).toEqual(["HePllo", " World"]);
    same();
  });

  it("blocks: the box splits the block the person types in, before the caret: the typing stays in the first block", async () => {
    // The typed text is kept and both ends agree. It does not follow its
    // neighbours into the new block: a split reaches the page as "the tail
    // was deleted, a block with that text was added".
    await open("Hello World");
    page.type("b1", 8, "P");
    page.boxWrites([del("b1", 5, 6), blockOf(host.fresh(), " World", "b1")]);
    await page.show();
    await page.settle();
    expect(page.texts()).toEqual(["HelloP", " World"]);
    same();
  });

  it("blocks: the person splits a block while the box types in its first half and next to it", async () => {
    await open("Hello World", "Next");
    page.key("b1", 5, "insertParagraph");
    page.boxWrites([ins("b1", 0, "[box] "), ins("b2", 4, " [box]")]);
    await page.show();
    await page.settle();
    expect(page.texts()).toEqual(["[box] Hello", " World", "Next [box]"]);
    same();
  });

  it("blocks: the person splits a block while the box types in its second half: the box's text stays in the first block", async () => {
    await open("Hello World");
    page.key("b1", 5, "insertParagraph");
    page.boxWrites([ins("b1", 8, "[box]")]);
    await page.show();
    await page.settle();
    expect(page.texts()).toEqual(["Hello[box]", " World"]);
    same();
  });

  it("blocks: the person joins two blocks while the box types in the first", async () => {
    await open("Hello", " World");
    page.key("b2", 0, "deleteContentBackward");
    page.boxWrites([ins("b1", 0, "[box] ")]);
    await page.show();
    await page.settle();
    expect(page.texts()).toEqual(["[box] Hello World"]);
    same();
  });

  // The person joins two blocks (an insert of the second block's text into
  // the first, then the second block removed) while the box types in the
  // second. The binding says the removal is a join and where the text went
  // (`into`), so the host carries what the box wrote in that block over to
  // the joined block, and the page puts the box's change there.
  it("blocks: the person joins two blocks while the box types in the second: the box's text is kept", async () => {
    await open("Hello", " World");
    page.key("b2", 0, "deleteContentBackward");
    page.boxWrites([ins("b2", 6, "[box]")]);
    await page.show();
    await page.settle();
    same();
    expect(page.texts().join("")).toContain("[box]");
    // At the place it belongs: after the text it was typed after.
    expect(page.texts()).toEqual(["Hello World[box]"]);
    expect(host.refusals).toEqual([]);
    // What the page sent for the join: the text, then the removal saying where the text went.
    expect(page.given).toEqual([
      { op: "insert_text", block: "b1", offset: 5, text: " World" },
      { op: "delete_block", block: "b2", was: { after: "b1" }, into: { block: "b1", offset: 5 } },
    ]);
  });

  // The same the other way round. The box joins two blocks while the person
  // types in the second: the batch says the removal was a join, so the
  // person's edit is an edit of the joined block and is not refused.
  it("blocks: the box joins two blocks while the person types in the second: the person's text is kept", async () => {
    await open("Hello", " World");
    page.type("b2", 6, "!");
    page.boxWrites([ins("b1", 5, " World"), { op: "delete_block", block: "b2" }]);
    await page.show();
    await page.settle();
    same();
    expect(page.texts().join("")).toContain("!");
    expect(page.texts()).toEqual(["Hello World!"]);
    expect(host.refusals).toEqual([]);
    // The caret went with its text.
    expect(page.note.caret()).toEqual({ block: "b1", offset: 12 });
  });

  // The shared cases with blocks: the rule by itself, whichever writer goes first.
  for (const each of (moves as any).blocks.cases) {
    it("moves, blocks: " + each.name, () => {
      const run = (first: Edit[], then: Edit[]) => {
        const model = new Host(each.start.map(([id, text]: [string, string]) => ({ id, text })));
        for (const edit of first.concat(then)) (model as any).write(edit);
        return model.blocks.map((b) => [b.id, b.text]);
      };
      const [pageAfter, boxAfter] = cross(each.page as Edit[], each.box as Edit[], false);
      expect(run(each.box, pageAfter), "the person's edits after the box's").toEqual(each.want);
      expect(run(each.page, boxAfter), "the box's edits after the person's").toEqual(each.want);
    });
  }

  // ── Any order ────────────────────────────────────────────────────

  /**
   * One round: the person and the box write text and move blocks, and
   * batches and calls cross in any order. At rest the page and the host show
   * one text and the selection is inside it. A refusal (the box removed the
   * block being typed in) is part of it: the page reads the note again.
   */
  async function round(seed: number, blocksBy: "person" | "box" | "both"): Promise<void> {
    const trace: string[] = [];
    let state = seed >>> 0 || 1;
    const next = (below: number): number => {
      state ^= state << 13;
      state >>>= 0;
      state ^= state >>> 17;
      state ^= state << 5;
      state >>>= 0;
      return below <= 1 ? 0 : state % below;
    };
    await open("First paragraph.", "Second one.", "Third.");
    for (let step = 0; step < 20; step++) {
      const mine = page.blocks();
      const theirs = host.blocks;
      switch (next(10)) {
        case 0:
        case 1:
        case 2: {
          if (!mine.length) break;
          const b = mine[next(mine.length)];
          if (b.text.length > 2 && next(3) === 0) {
            const at = next(b.text.length - 1);
            page.erase(b.id, at, 1 + next(Math.min(3, b.text.length - at)));
          } else {
            page.type(b.id, next(b.text.length + 1), ["p", "qq", "rrr"][next(3)]);
          }
          break;
        }
        case 3: {
          if (!mine.length || blocksBy === "box") break;
          const i = next(mine.length);
          if (i > 0 && next(2) === 0) page.key(mine[i].id, 0, "deleteContentBackward");
          else page.key(mine[i].id, next(mine[i].text.length + 1), "insertParagraph");
          break;
        }
        case 4: {
          if (!theirs.length || page.coming.length > 5) break;
          const b = theirs[next(theirs.length)];
          const kind = next(4);
          if (b.text.length > 3 && kind === 0) {
            const at = next(b.text.length - 1);
            page.boxWrites([del(b.id, at, 1 + next(Math.min(4, b.text.length - at)))]);
          } else if (b.text.length > 3 && kind === 1) {
            const at = next(b.text.length - 2);
            page.boxWrites([del(b.id, at, 2), ins(b.id, at, "EE")]);
          } else {
            page.boxWrites([ins(b.id, next(b.text.length + 1), ["B", "CC", "DDD"][next(3)])]);
          }
          break;
        }
        case 5: {
          if (!theirs.length || page.coming.length > 5 || blocksBy === "person") break;
          const i = next(theirs.length);
          const b = theirs[i];
          const kind = next(5);
          if (kind === 0) page.boxWrites([blockOf(host.fresh(), "Box block", b.id)]);
          else if (kind === 1 && theirs.length > 1) page.boxWrites([{ op: "delete_block", block: b.id }]);
          else if (kind === 2 && b.text.length > 1) {
            const at = next(b.text.length);
            page.boxWrites([del(b.id, at, b.text.length - at), blockOf(host.fresh(), b.text.slice(at), b.id)]);
          } else if (kind === 3 && i > 0) {
            const before = theirs[i - 1];
            page.boxWrites([...(b.text ? [ins(before.id, before.text.length, b.text)] : []), { op: "delete_block", block: b.id }]);
          } else if (theirs.length > 1) page.boxWrites([{ op: "move_block", block: b.id, at: i === 0 ? "end" : "start" }]);
          break;
        }
        case 6:
        case 7:
          await page.show();
          break;
        default:
          await page.send();
      }
      expect(page.selectionIsValid(), "the selection after step " + step).toBe(true);
      if (process.env.NOTES_SEED) trace.push(step + ": page " + JSON.stringify(page.texts()) + " host " + JSON.stringify(host.blocks.map((b) => b.text)) + " calls " + JSON.stringify(page.calls.map((c) => c.edits)) + " coming " + JSON.stringify(page.coming.map((c) => c.changes)));
    }
    if (process.env.NOTES_SEED) console.log(trace.join("\n"));
    await page.settle();
    same();
    expect(page.blocks().map((b) => b.id)).toEqual(host.blocks.map((b) => b.id));
    expect(page.selectionIsValid()).toBe(true);
    page.close();
  }

  async function rounds(count: number, first: number, blocksBy: (i: number) => "person" | "box" | "both"): Promise<void> {
    // NOTES_SEED=<number> runs that one round again, with what each step left.
    const only = Number(process.env.NOTES_SEED || 0);
    const seeds = only ? [only] : Array.from({ length: count }, (_, i) => first + i * 7919);
    for (const seed of seeds) {
      try {
        await round(seed, blocksBy(only ? (only - first) / 7919 : seeds.indexOf(seed)));
      } catch (error) {
        console.log("typing together, from the page: failed with seed " + seed + " (NOTES_SEED=" + seed + " runs it again)");
        throw error;
      }
    }
  }

  it("any order: 1,000 rounds of typing by both, with block moves by one of them, end on one text and a valid selection", async () => {
    // Both write text in every round. Blocks are put in, taken out, split,
    // joined and moved by the box in even rounds and split and joined by the
    // person in odd ones.
    await rounds(1000, 0x9e3779b1, (i) => (i % 2 === 0 ? "box" : "person"));
  }, 300_000);

  // Both writers move blocks in the same round. A place is named by a
  // neighbour ("after b1"); a removal says where the block was and a move
  // where it came from, so both sides read that name the same way. Two
  // smallest cases are the two tests below this one. The first seed is
  // printed, and the seed of a round that fails.
  it("any order: 1,000 rounds with block moves by both writers at once end on one text", async () => {
    console.log("typing together, from the page, blocks moved by both writers: 1000 rounds, first seed " + 0x9e3779b1 + ", step 7919");
    await rounds(1000, 0x9e3779b1, () => "both");
  }, 600_000);

  // Blocks A, B, C. The person presses Enter at the end of C (a new block
  // "after C") while the box moves C to the start. One rule on both ends:
  // the new block stays in the place it was put (where C was), and C goes.
  it("blocks: the box moves a block while the person adds one after it: one order", async () => {
    await open("A", "B", "C");
    page.key("b3", 1, "insertParagraph");
    page.boxWrites([{ op: "move_block", block: "b3", at: "start" }]);
    await page.show();
    await page.settle();
    same();
    expect(page.blocks().map((b) => b.id)).toEqual(host.blocks.map((b) => b.id));
    expect(page.texts()).toEqual(["C", "A", "B", ""]);
  });

  // Blocks A, B. The person presses Enter at the end of A and then
  // Backspace in the new block (it is added and removed again), then Enter
  // again; the box adds a block after A meanwhile. Both ends: A, the
  // person's, the box's.
  it("blocks: the person adds, removes and adds a block where the box adds one: one order", async () => {
    await open("A", "B");
    page.key("b1", 1, "insertParagraph");
    const made = page.blocks()[1].id;
    page.key(made, 0, "deleteContentBackward");
    page.key("b1", 1, "insertParagraph");
    page.boxWrites([blockOf(host.fresh(), "Box", "b1")]);
    await page.show();
    await page.settle();
    same();
    expect(page.blocks().map((b) => b.id)).toEqual(host.blocks.map((b) => b.id));
    expect(page.texts()).toEqual(["A", "", "Box", "B"]);
  });

  it("blocks: both add a block after the same block: the person's comes first, on both sides", async () => {
    await open("A", "B");
    page.key("b1", 1, "insertParagraph");
    page.boxWrites([blockOf(host.fresh(), "Box", "b1")]);
    await page.show();
    await page.settle();
    expect(page.texts()).toEqual(["A", "", "Box", "B"]);
    same();
  });

  it("blocks: the box adds a block after one the person has just joined away: it goes where that block was", async () => {
    await open("A", "B", "C");
    page.key("b2", 0, "deleteContentBackward");
    page.boxWrites([blockOf(host.fresh(), "Box", "b2")]);
    await page.show();
    await page.settle();
    expect(page.texts()).toEqual(["AB", "Box", "C"]);
    same();
  });
});
