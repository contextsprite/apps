/**
 * The binding between the editor and a NoteHost. It replaces the Automerge
 * binding (lib/crdt/automerge-sync.ts) and names no merge library.
 *
 * It keeps, per block, the text and marks it last sent or was told (so it can
 * say what changed), and nothing else: no versions, no history, no merge.
 */
import { AttributedString } from "../../lib/attributed-string";
import type { Block } from "../../lib/types";
import type { EventBus, EditorEventMap } from "../../lib/event-bus";
import type { BlockKind, Edit, Mark, NoteBlock, NoteHost, Place } from "./types";
import { cross, nonEmpty } from "./moves";
import {
  markSteps,
  marksAfterDelete,
  marksAfterInsert,
  marksCleared,
  marksFromSpans,
  marksSet,
  spansFromMarks,
  textDiff,
  tidy,
} from "./marks";

/** The part of the editor the binding uses. */
export interface EditorPort {
  getBlocks(): ReadonlyArray<Block>;
  getBlock(id: string): Block | undefined;
  addBlock(block: Block, index?: number): unknown;
  removeBlock(id: string): boolean;
  moveBlock(id: string, toIndex: number): boolean;
  updateBlockContent(id: string, content: AttributedString, metadata?: Record<string, unknown>, type?: string): void;
  replaceAllBlocks(blocks: Block[]): void;
  /** The block holding the caret and the caret's offset in it, if the editor has it. */
  getCaret(): { block: string; offset: number } | null;
  setCaret(block: string, offset: number): void;
  /** Both ends of a selection that is not a bare caret, if the editor can say. */
  getSelection?(): { anchor: Point; focus: Point } | null;
  setSelection?(anchor: Point, focus: Point): void;
  bus: EventBus<EditorEventMap>;
}

/** A place in a block's text. */
export interface Point {
  block: string;
  offset: number;
}

interface Kept {
  kind: BlockKind;
  level: number;
  checked: boolean;
  text: string;
  marks: Mark[];
}

/** Text the person put at the end of a block. */
interface Appended {
  block: string;
  offset: number;
  text: string;
}

/** Timings the demo page and the measurements read. */
export interface BindingTimings {
  /** Milliseconds from the editor's change event to the host having the edits. */
  sent: number[];
  /** Milliseconds to draw one batch of host changes, caret included. */
  received: number[];
}

/** The host refused an edit. Nothing is sent until the note has been read again. */
export interface BindingFailure {
  error: unknown;
}

// ── Editor block types <-> note block kinds ────────────────────────

const KIND_OF: Record<string, BlockKind> = {
  paragraph: "paragraph",
  heading: "heading",
  list: "list_item",
  checklist: "task",
  blockquote: "quote",
  code: "code",
};
const TYPE_OF: Record<BlockKind, string> = {
  paragraph: "paragraph",
  heading: "heading",
  list_item: "list",
  task: "checklist",
  quote: "blockquote",
  code: "code",
};

function keptFromBlock(block: Block): Kept {
  const meta = block.metadata as Record<string, unknown>;
  const kind = KIND_OF[block.type] ?? "paragraph";
  return {
    kind,
    level: kind === "heading" ? Number(meta.level ?? 1) : 0,
    checked: kind === "task" && meta.checked === true,
    text: block.content.text,
    marks: marksFromSpans(block.content.toJSON().spans),
  };
}

function metadataFor(kind: BlockKind, level: number, checked: boolean, old?: Record<string, unknown>): Record<string, unknown> {
  const meta: Record<string, unknown> = { ...(old ?? {}) };
  if (kind === "heading") meta.level = level || 1;
  if (kind === "task") meta.checked = checked;
  if (kind === "list_item" && meta.ordered === undefined) meta.ordered = false;
  if (kind === "code" && meta.language === undefined) meta.language = "plain";
  return meta;
}

function contentOf(text: string, marks: Mark[]): AttributedString {
  if (text.length === 0) return AttributedString.empty();
  return AttributedString.fromSpans(spansFromMarks(text, marks));
}

export function blockFromNote(b: NoteBlock): Block {
  return {
    id: b.id,
    type: TYPE_OF[b.kind] ?? "paragraph",
    content: contentOf(b.text, b.marks ?? []),
    metadata: metadataFor(b.kind, b.level, b.checked),
  };
}

export class NoteBinding {
  private kept = new Map<string, Kept>();
  private order: string[] = [];
  /**
   * Blocks the person removed, with the block that was before each (null:
   * it was first). A change made without seeing the removal can still say
   * "after that block": it goes where that block was.
   */
  private gone = new Map<string, string | null>();
  private applying = false;
  private off: Array<() => void> = [];
  readonly timings: BindingTimings = { sent: [], received: [] };

  constructor(
    private editor: EditorPort,
    private host: NoteHost,
  ) {}

  /** Show the note and start passing changes both ways. */
  async start(): Promise<void> {
    await this.load();
    const bus = this.editor.bus;
    const on = <K extends keyof EditorEventMap>(name: K, handler: (payload: EditorEventMap[K], joined: Appended | null) => void) => {
      const wrapped = (payload: EditorEventMap[K]) => {
        if (this.applying) return;
        const started = performance.now();
        // After a refused edit the editor and the host no longer agree, so an
        // offset from here would point at the wrong text. Nothing more is sent
        // until the note has been read from the host again.
        if (this.refused) return;
        const joined = this.appended;
        this.appended = null;
        const edits = this.collect(() => handler(payload, joined));
        if (edits.length === 0) return;
        // Changes held back while composing: the host counts them as shown,
        // so these edits are sent as they stand after them, and the held
        // changes are kept as they stand after these edits. The person's
        // text goes first where both put text at one place.
        if (this.held.length > 0) {
          const [past, held] = cross(edits, this.held, false);
          this.held = held;
          edits.splice(0, edits.length, ...nonEmpty(past));
          if (edits.length === 0) return;
        }
        let done: void | Promise<void>;
        try {
          done = this.host.apply(edits);
        } catch (error) {
          this.fail(error);
          return;
        }
        if (done && typeof (done as Promise<void>).then === "function") {
          this.waiting++;
          (done as Promise<void>).then(
            () => {
              this.waiting--;
              this.timings.sent.push(performance.now() - started);
              if (this.refused) this.resyncWhenIdle();
            },
            (error) => {
              this.waiting--;
              this.fail(error);
            },
          );
        } else {
          this.timings.sent.push(performance.now() - started);
        }
      };
      bus.on(name, wrapped);
      this.off.push(() => bus.off(name, wrapped));
    };

    on("block:contentChanged", ({ blockId }) => this.localContent(blockId));
    on("block:typeChanged", ({ blockId }) => this.localContent(blockId));
    on("block:added", ({ blockId, index }) => this.localAdded(blockId, index));
    on("block:removed", ({ blockId }, joined) => this.localRemoved(blockId, joined));
    on("block:moved", ({ blockId, toIndex }) => this.localMoved(blockId, toIndex));

    this.off.push(this.host.subscribe((changes) => this.receive(changes)));
  }

  // ── Composing text ───────────────────────────────────────────────

  private composing = false;
  private held: Edit[] = [];
  private flushing: ReturnType<typeof setTimeout> | null = null;

  /** Whether an input method, a dead key or autocorrect is in the middle of a word. */
  isComposing(): boolean {
    return this.composing;
  }

  /**
   * Listen for compositions under `element` (the editor's element). While one
   * is under way, changes from the host are held back: redrawing the block
   * would end the composition and lose what was being composed. They are
   * drawn when it ends, moved past what the person wrote meanwhile.
   */
  watchComposition(element: HTMLElement): void {
    const start = () => {
      this.composing = true;
      if (this.flushing !== null) clearTimeout(this.flushing);
      this.flushing = null;
    };
    const end = () => {
      this.composing = false;
      // The editor reads the composed text after this event (it watches the
      // page for changes), so the held changes are drawn one turn later.
      if (this.flushing !== null) clearTimeout(this.flushing);
      this.flushing = setTimeout(() => {
        this.flushing = null;
        this.flushHeld();
      }, 0);
    };
    element.addEventListener("compositionstart", start);
    element.addEventListener("compositionend", end);
    this.off.push(() => {
      element.removeEventListener("compositionstart", start);
      element.removeEventListener("compositionend", end);
      if (this.flushing !== null) clearTimeout(this.flushing);
    });
  }

  /** Draw what was held back, unless a composition is under way again. */
  flushHeld(): void {
    if (this.composing || this.stopped || this.held.length === 0) return;
    const held = nonEmpty(this.held);
    this.held = [];
    this.receive(held);
  }

  /** Forget what was held back, and the turn waiting to draw it. */
  private dropHeld(): void {
    this.held = [];
    if (this.flushing !== null) clearTimeout(this.flushing);
    this.flushing = null;
  }

  stop(): void {
    this.stopped = true;
    for (const off of this.off.splice(0)) off();
  }

  /** Read the note from the host and show it, replacing what the editor had. */
  private async load(): Promise<void> {
    // The note the host hands over already has every change held back so far:
    // drawing them after it would apply them a second time.
    this.dropHeld();
    const blocks = await this.host.open();
    if (this.stopped) return;
    this.applying = true;
    try {
      this.editor.replaceAllBlocks(blocks.map(blockFromNote));
    } finally {
      this.applying = false;
    }
    // Every block was drawn again, which ends a composition in the page.
    // Changes are not held for one that may never report its end.
    this.composing = false;
    this.order = blocks.map((b) => b.id);
    this.gone.clear();
    this.kept.clear();
    for (const b of blocks) {
      this.kept.set(b.id, { kind: b.kind, level: b.level, checked: b.checked, text: b.text, marks: tidy(b.marks ?? []) });
    }
  }

  // ── A refused edit ───────────────────────────────────────────────

  private refused: BindingFailure | null = null;
  private waiting = 0;
  private resyncing: Promise<void> | null = null;
  private stopped = false;
  private late: Edit[][] | null = null;
  private failureListeners = new Set<(failure: BindingFailure | null) => void>();

  /** The refused edit the binding has not recovered from yet, if any. */
  failure(): BindingFailure | null {
    return this.refused;
  }

  /** Told when the host refuses an edit, and again (with null) once the note has been read again. */
  onFailure(listener: (failure: BindingFailure | null) => void): () => void {
    this.failureListeners.add(listener);
    return () => this.failureListeners.delete(listener);
  }

  private tell(): void {
    for (const listener of this.failureListeners) listener(this.refused);
  }

  private fail(error: unknown): void {
    console.error("SpriteEditor: the host refused an edit", error);
    if (!this.refused) {
      this.refused = { error };
      this.tell();
    }
    this.resyncWhenIdle();
  }

  /** Once no edit is still on its way, show the host's note again. */
  private resyncWhenIdle(): void {
    if (this.waiting > 0 || this.resyncing || this.stopped) return;
    void this.resync().catch(() => {});
  }

  /**
   * Read the note from the host again and resume. What the person typed since
   * the refused edit is not in the host's note and goes from the screen.
   * If reading fails, the binding stays stopped; call this again to retry.
   */
  resync(): Promise<void> {
    if (this.resyncing) return this.resyncing;
    const caret = this.editor.getCaret();
    this.late = [];
    this.resyncing = this.load().then(
      () => {
        this.resyncing = null;
        const late = this.late ?? [];
        this.late = null;
        if (this.stopped) return;
        this.refused = null;
        const block = caret && this.kept.get(caret.block);
        if (caret && block) this.editor.setCaret(caret.block, Math.min(caret.offset, block.text.length));
        for (const changes of late) this.receive(changes);
        this.tell();
      },
      (error) => {
        this.resyncing = null;
        this.late = null;
        console.error("SpriteEditor: could not read the note again", error);
        throw error;
      },
    );
    return this.resyncing;
  }

  // ── Editor -> host ───────────────────────────────────────────────

  private out: Edit[] | null = null;
  /**
   * The last thing the person did, when it put text at the end of a block:
   * if the next thing is the removal of the block after it, with that very
   * text, the two are a join, and the removal says so.
   */
  private appended: Appended | null = null;

  private collect(run: () => void): Edit[] {
    const edits: Edit[] = [];
    this.out = edits;
    try {
      run();
    } finally {
      this.out = null;
    }
    return edits;
  }

  private send(edit: Edit): void {
    this.out?.push(edit);
  }

  private placeAt(index: number): Place {
    return index <= 0 ? "start" : { after: this.order[index - 1] };
  }

  private localContent(id: string): void {
    const block = this.editor.getBlock(id);
    const old = this.kept.get(id);
    if (!block || !old) return;
    const now = keptFromBlock(block);

    if (now.kind !== old.kind || now.level !== old.level) {
      this.send({ op: "set_kind", block: id, kind: now.kind, level: now.level });
    }
    if (now.checked !== old.checked) {
      this.send({ op: "set_checked", block: id, checked: now.checked });
    }

    let marks = old.marks;
    if (now.text !== old.text) {
      const diff = textDiff(old.text, now.text);
      if (diff.removed > 0) {
        this.send({ op: "delete_text", block: id, offset: diff.offset, len: diff.removed });
        marks = marksAfterDelete(marks, diff.offset, diff.removed);
      }
      if (diff.inserted.length > 0) {
        this.send({ op: "insert_text", block: id, offset: diff.offset, text: diff.inserted });
        marks = marksAfterInsert(marks, diff.offset, diff.inserted.length);
      }
    }
    // Only the marks that differ from what the host now has by its own rule.
    for (const step of markSteps(tidy(marks), now.marks)) {
      this.send(
        step.op === "set_mark"
          ? { op: "set_mark", block: id, start: step.start, end: step.end, name: step.name, value: step.value! }
          : { op: "clear_mark", block: id, start: step.start, end: step.end, name: step.name },
      );
    }
    this.kept.set(id, now);
    if (now.text.length > old.text.length && now.text.startsWith(old.text)) {
      this.appended = { block: id, offset: old.text.length, text: now.text.slice(old.text.length) };
    }
  }

  private localAdded(id: string, index: number): void {
    const block = this.editor.getBlock(id);
    if (!block || this.kept.has(id)) return;
    const now = keptFromBlock(block);
    const at = Math.max(0, Math.min(index, this.order.length));
    this.send({
      op: "insert_block",
      at: this.placeAt(at),
      id,
      kind: now.kind,
      level: now.level,
      checked: now.checked,
      text: now.text,
      ...(now.marks.length > 0 ? { marks: now.marks } : {}),
    });
    this.order.splice(at, 0, id);
    this.kept.set(id, now);
  }

  private localRemoved(id: string, joined: Appended | null): void {
    const old = this.kept.get(id);
    if (!old) return;
    this.kept.delete(id);
    const was = this.order.indexOf(id);
    this.gone.set(id, was > 0 ? this.order[was - 1] : null);
    if (this.gone.size > 256) this.gone.delete(this.gone.keys().next().value as string);
    // A join: this block's text was just put at the end of the block before
    // it. The removal says where the text went, so what another writer typed
    // in this block meanwhile can follow it.
    const into = joined && was > 0 && joined.block === this.order[was - 1] && joined.text === old.text && old.text.length > 0;
    this.send({
      op: "delete_block",
      block: id,
      was: this.placeAt(was),
      ...(into ? { into: { block: joined.block, offset: joined.offset } } : {}),
    });
    this.order = this.order.filter((other) => other !== id);
  }

  private localMoved(id: string, toIndex: number): void {
    if (!this.kept.has(id)) return;
    const from = this.placeAt(this.order.indexOf(id));
    this.order = this.order.filter((other) => other !== id);
    const at = Math.max(0, Math.min(toIndex, this.order.length));
    this.send({ op: "move_block", block: id, at: this.placeAt(at), from });
    this.order.splice(at, 0, id);
  }

  // ── Host -> editor ───────────────────────────────────────────────

  private indexFor(place: Place): number {
    if (place === "start") return 0;
    if (place === "end") return this.order.length;
    if ("after" in place) {
      let after: string | null = place.after;
      while (after !== null && this.gone.has(after)) after = this.gone.get(after) ?? null;
      if (after === null) return 0;
      const i = this.order.indexOf(after);
      return i < 0 ? this.order.length : i + 1;
    }
    const i = this.order.indexOf(place.before);
    return i < 0 ? this.order.length : i;
  }

  /** Apply changes another writer made, and keep the caret on its character. */
  receive(changes: Edit[]): void {
    // What the editor shows is not what the host has: these offsets would
    // land in the wrong place. The note is read whole when the binding recovers.
    if (this.refused) {
      // Changes that arrive after the note was asked for again come after it.
      this.late?.push(changes);
      return;
    }
    // Composing, or a composition just ended and the editor has not read its
    // text from the page yet (drawing now would put the block back without
    // it), or changes from an earlier composition not drawn yet: these wait their turn.
    if (this.composing || this.flushing !== null || this.held.length > 0) {
      this.held.push(...changes);
      return;
    }
    const started = performance.now();
    // The ends of the selection: two for a range, one for a bare caret.
    // Each stays on its character, by the caret's rule.
    const range = this.editor.getSelection?.() ?? null;
    const caret = range ? null : this.editor.getCaret();
    let ends: Point[] = range ? [{ ...range.anchor }, { ...range.focus }] : caret ? [{ ...caret }] : [];
    let lostEnd = false;
    const redraw = new Set<string>();
    let touchedCaretBlock = false;

    this.applying = true;
    try {
      for (const change of changes) {
        switch (change.op) {
          case "insert_text": {
            const k = this.kept.get(change.block);
            if (!k) break;
            k.text = k.text.slice(0, change.offset) + change.text + k.text.slice(change.offset);
            k.marks = marksAfterInsert(k.marks, change.offset, change.text.length);
            redraw.add(change.block);
            // Text put exactly at the caret goes after it: the caret stays
            // on the character it follows.
            for (const end of ends) {
              if (end.block === change.block && change.offset < end.offset) end.offset += change.text.length;
            }
            break;
          }
          case "delete_text": {
            const k = this.kept.get(change.block);
            if (!k) break;
            k.text = k.text.slice(0, change.offset) + k.text.slice(change.offset + change.len);
            k.marks = marksAfterDelete(k.marks, change.offset, change.len);
            redraw.add(change.block);
            for (const end of ends) {
              if (end.block === change.block && change.offset < end.offset) {
                end.offset -= Math.min(change.len, end.offset - change.offset);
              }
            }
            break;
          }
          case "set_mark":
          case "clear_mark": {
            const k = this.kept.get(change.block);
            if (!k) break;
            k.marks =
              change.op === "set_mark"
                ? marksSet(k.marks, change.name, change.value, change.start, change.end)
                : marksCleared(k.marks, change.name, change.start, change.end);
            redraw.add(change.block);
            break;
          }
          case "set_kind": {
            const k = this.kept.get(change.block);
            if (!k) break;
            k.kind = change.kind;
            k.level = change.level;
            redraw.add(change.block);
            break;
          }
          case "set_checked": {
            const k = this.kept.get(change.block);
            if (!k) break;
            k.checked = change.checked;
            redraw.add(change.block);
            break;
          }
          case "insert_block": {
            if (this.kept.has(change.id)) break;
            const index = this.indexFor(change.at);
            const marks = tidy(change.marks ?? []);
            this.editor.addBlock(blockFromNote({ ...change, marks }), index);
            this.order.splice(index, 0, change.id);
            // A block the person removed and a merge brought back (another writer had moved it) is not gone.
            this.gone.delete(change.id);
            this.kept.set(change.id, { kind: change.kind, level: change.level, checked: change.checked, text: change.text, marks });
            touchedCaretBlock = true;
            break;
          }
          case "delete_block": {
            if (!this.kept.delete(change.block)) break;
            this.order = this.order.filter((id) => id !== change.block);
            redraw.delete(change.block);
            this.editor.removeBlock(change.block);
            // A join: an end that was in the block goes with its text.
            const into = change.into;
            if (into && this.kept.has(into.block)) {
              for (const end of ends) {
                if (end.block !== change.block) continue;
                end.block = into.block;
                end.offset += into.offset;
                touchedCaretBlock = true;
              }
            }
            // A removed block lets go of the end that was in it; a range
            // with one end left becomes a caret there.
            if (ends.some((end) => end.block === change.block)) {
              ends = ends.filter((end) => end.block !== change.block);
              lostEnd = true;
            }
            break;
          }
          case "move_block": {
            if (!this.kept.has(change.block)) break;
            this.order = this.order.filter((id) => id !== change.block);
            const index = this.indexFor(change.at);
            this.order.splice(index, 0, change.block);
            this.editor.moveBlock(change.block, index);
            touchedCaretBlock = true;
            break;
          }
        }
      }

      for (const id of redraw) {
        const k = this.kept.get(id);
        const block = this.editor.getBlock(id);
        if (!k || !block) continue;
        const type = TYPE_OF[k.kind] ?? "paragraph";
        this.editor.updateBlockContent(
          id,
          contentOf(k.text, k.marks),
          metadataFor(k.kind, k.level, k.checked, block.metadata as Record<string, unknown>),
          type !== block.type ? type : undefined,
        );
        if (ends.some((end) => end.block === id)) touchedCaretBlock = true;
      }
    } finally {
      this.applying = false;
    }

    // Blocks the caret is not in are redrawn without touching the selection.
    if (ends.length > 0 && (touchedCaretBlock || lostEnd)) {
      // Never outside the text, whatever was sent.
      for (const end of ends) end.offset = Math.max(0, Math.min(end.offset, this.kept.get(end.block)?.text.length ?? 0));
      const [anchor, focus] = [ends[0], ends[ends.length - 1]];
      const collapsed = anchor.block === focus.block && anchor.offset === focus.offset;
      if (!collapsed && this.editor.setSelection) this.editor.setSelection(anchor, focus);
      else this.editor.setCaret(focus.block, focus.offset);
    }
    this.timings.received.push(performance.now() - started);
  }
}
