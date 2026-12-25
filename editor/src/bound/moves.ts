/**
 * Moving an edit past one made on the same note without seeing it: text,
 * and blocks added, removed, moved and joined. There are two copies of the
 * rule: this one and `shifted` and `crossed` in core/src/note_host.rs. The
 * shared cases in editor/test/notes-moves.json hold the two to each other.
 *
 * The page (desktop/ui/sections/notes.js) uses this copy, as
 * `SpriteEditor.cross`, for batches that arrive while its edits are on
 * their way. The binding uses it for changes held back while the person is
 * composing text. The host believes they were shown, so what the person
 * writes meanwhile is moved past them before it is sent, and they are moved
 * past it before they are drawn.
 */
import type { Edit, Place } from "./types";

type TextEdit = Extract<Edit, { op: "insert_text" | "delete_text" }>;
type Removal = Extract<Edit, { op: "delete_block" }>;

const isText = (edit: Edit): edit is TextEdit => edit.op === "insert_text" || edit.op === "delete_text";
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
const afterOf = (place: Place | undefined): string | null =>
  place !== undefined && typeof place === "object" && "after" in place ? place.after : null;

/** The block `by` takes out of its place, and the place it was in, if `by` says. A move that goes nowhere takes nothing. */
function taken(by: Edit): { id: string; was?: Place } | null {
  if (by.op === "delete_block") return { id: by.block, was: by.was };
  if (by.op === "move_block" && !same(by.from, by.at)) return { id: by.block, was: by.from };
  return null;
}

/** The block `by` puts at a place. */
function placed(by: Edit): { id: string; at: Place } | null {
  if (by.op === "insert_block") return { id: by.id, at: by.at };
  if (by.op === "move_block" && !same(by.from, by.at)) return { id: by.block, at: by.at };
  return null;
}

/**
 * Where a block is to go, after `by`. A place is the gap after a block.
 * "After a block `by` took away" is the gap that block was in. Two blocks
 * put into one gap: the person's comes first, so the other writer's (the
 * one moved with `tie`) goes on the far side of it.
 */
function goes(place: Place, by: Edit, tie: boolean): Place {
  const out = taken(by);
  if (out && out.was !== undefined && afterOf(place) === out.id) place = out.was;
  const put = placed(by);
  if (put && tie && same(place, put.at)) {
    const far = place === "end" || (typeof place === "object" && "before" in place);
    place = far ? { before: put.id } : { after: put.id };
  }
  return place;
}

/** Where a block was (the gap it stood in), after `by`: a block put into that gap stands before it. */
function stood(place: Place | undefined, by: Edit): Place | undefined {
  if (place === undefined) return place;
  const out = taken(by);
  if (out && out.was !== undefined && afterOf(place) === out.id) place = out.was;
  const put = placed(by);
  if (put && same(place, put.at)) place = { after: put.id };
  return place;
}

/** An offset in a block's text after the text edit `by` in that block. */
function along(x: number, by: TextEdit, onTie: boolean): number {
  const at = by.offset;
  if (by.op === "insert_text" && (at < x || (onTie && at === x))) return x + by.text.length;
  if (by.op === "delete_text" && at < x) return x - Math.min(by.len, x - at);
  return x;
}

/**
 * `edit` as it stands after `by`, which was made without seeing it. `tie`
 * says `edit` is the other writer's and gives way: the person's text and the
 * person's block come first where both put one at the same place.
 *
 * Blocks. A removal says where the block was (`was`) and a move where it
 * came from (`from`), so a place named by a block the other writer took
 * away can be read without the note. A block both removed is removed once;
 * a block both moved goes where the person put it; a removal wins over a
 * move. An edit of a block the other writer removed is dropped (the host
 * refuses it first), unless the removal was a join (`into`): then it is an
 * edit of the joined block, where the text went.
 */
export function shift(edit: Edit, by: Edit, tie: boolean): Edit[] {
  // A move that goes nowhere is no edit: nothing of it is left to move past `by`.
  if (edit.op === "move_block" && same(edit.from, edit.at)) return [];
  if (by.op === "delete_block" && "block" in edit && edit.block === by.block) {
    if (edit.op === "delete_block" || edit.op === "move_block") return [];
    const into = by.into;
    if (!into) return [];
    if (isText(edit)) return [{ ...edit, block: into.block, offset: edit.offset + into.offset }];
    if (edit.op === "set_mark" || edit.op === "clear_mark") {
      return [{ ...edit, block: into.block, start: edit.start + into.offset, end: edit.end + into.offset }];
    }
    return [];
  }
  if (by.op === "move_block" && !same(by.from, by.at) && "block" in edit && edit.block === by.block) {
    if (edit.op === "move_block") return tie ? [] : [{ ...edit, from: by.at }];
    if (edit.op === "delete_block") return [{ ...edit, was: by.at }];
  }
  if (edit.op === "insert_block") return [{ ...edit, at: goes(edit.at, by, tie) }];
  if (edit.op === "move_block") {
    const from = stood(edit.from, by);
    let at = goes(edit.at, by, tie);
    // "After itself": the block it was to follow left the gap right after it, so it stays.
    if (afterOf(at) === edit.block) at = from ?? at;
    return [{ ...edit, at, ...(from !== undefined ? { from } : {}) }];
  }
  if (edit.op === "delete_block") {
    let moved: Removal = edit;
    const was = stood(edit.was, by);
    if (was !== undefined) moved = { ...moved, was };
    const into = edit.into;
    if (into) {
      // Text the other writer put in (or took out of) the block joined away
      // is put in (or taken out of) the joined block, before the block goes.
      if (isText(by) && by.block === edit.block) {
        return [{ ...by, block: into.block, offset: by.offset + into.offset }, moved];
      }
      if (isText(by) && by.block === into.block) {
        moved = { ...moved, into: { block: into.block, offset: along(into.offset, by, tie) } };
      } else if (by.op === "delete_block" && by.block === into.block) {
        if (by.into) moved = { ...moved, into: { block: by.into.block, offset: by.into.offset + into.offset } };
        else {
          const { into: _, ...plain } = moved;
          moved = plain;
        }
      }
    }
    return [moved];
  }
  if (!isText(edit) || !isText(by) || edit.block !== by.block) return [edit];
  const at = by.offset;
  if (edit.op === "insert_text") return [{ ...edit, offset: along(edit.offset, by, tie) }];
  const from = edit.offset;
  const to = edit.offset + edit.len;
  // Text put inside a delete is kept: the delete is cut in two around it, the later piece first.
  if (by.op === "insert_text" && from < at && at < to) {
    return [
      { ...edit, offset: at + by.text.length, len: to - at },
      { ...edit, len: at - from },
    ];
  }
  const start = along(from, by, true);
  const end = along(to, by, false);
  return [{ ...edit, offset: start, len: Math.max(0, end - start) }];
}

/**
 * Two lists made without seeing each other, each moved past the other: [a after b, b after a].
 *
 * Two joins that go opposite ways (one writer joined a block into the one
 * the other writer joined into it) have no joined block to carry text to:
 * here both count as plain removals, and the host refuses the person's.
 */
export function cross(a: Edit[], b: Edit[], aAfter: boolean): [Edit[], Edit[]] {
  if (a.length === 0 || b.length === 0) return [a, b];
  const plain = (edit: Edit): Edit => {
    if (edit.op !== "delete_block") return edit;
    const { into: _, ...rest } = edit;
    return rest;
  };
  for (let i = 0; i < a.length; i++) {
    for (let j = 0; j < b.length; j++) {
      const [x, y] = [a[i], b[j]];
      if (x.op === "delete_block" && y.op === "delete_block" && x.into && y.into && x.into.block === y.block && y.into.block === x.block) {
        a = a.map((edit, at) => (at === i ? plain(edit) : edit));
        b = b.map((edit, at) => (at === j ? plain(edit) : edit));
      }
    }
  }
  if (a.length === 1 && b.length === 1) return [shift(a[0], b[0], aAfter), shift(b[0], a[0], !aAfter)];
  if (a.length > 1) {
    const [first, b1] = cross([a[0]], b, aAfter);
    const [rest, b2] = cross(a.slice(1), b1, aAfter);
    return [first.concat(rest), b2];
  }
  const [a1, first] = cross(a, [b[0]], aAfter);
  const [a2, rest] = cross(a1, b.slice(1), aAfter);
  return [a2, first.concat(rest)];
}

/** Without the deletes that came out empty. */
export function nonEmpty(edits: Edit[]): Edit[] {
  return edits.filter((edit) => !(edit.op === "delete_text" && edit.len === 0));
}
