/**
 * Moving a text edit past one made on the same text without seeing it. The
 * same rule as `shifted` and `crossed` in core/src/note_host.rs and `shift`
 * and `cross` in desktop/ui/sections/notes.js; the shared cases in
 * editor/test/notes-moves.json hold the three to each other.
 *
 * The binding needs it for one thing: changes held back while the person is
 * composing text. The host believes they were shown, so what the person
 * writes meanwhile is moved past them before it is sent, and they are moved
 * past it before they are drawn.
 */
import type { Edit } from "./types";

type TextEdit = Extract<Edit, { op: "insert_text" | "delete_text" }>;

const isText = (edit: Edit): edit is TextEdit => edit.op === "insert_text" || edit.op === "delete_text";

/** `edit` as it stands after `by`. Text put exactly where `edit` inserts goes after it, unless `tie`. */
export function shift(edit: Edit, by: Edit, tie: boolean): Edit[] {
  // Two new blocks at one place: the person's comes first, so the other
  // writer's is put on the far side of it.
  if (tie && edit.op === "insert_block" && by.op === "insert_block" && JSON.stringify(edit.at) === JSON.stringify(by.at)) {
    const far = edit.at === "end" || (typeof edit.at === "object" && "before" in edit.at);
    return [{ ...edit, at: far ? { before: by.id } : { after: by.id } }];
  }
  if (!isText(edit) || !isText(by) || edit.block !== by.block) return [edit];
  const at = by.offset;
  const put = (x: number, onTie: boolean): number => {
    if (by.op === "insert_text" && (at < x || (onTie && at === x))) return x + by.text.length;
    if (by.op === "delete_text" && at < x) return x - Math.min(by.len, x - at);
    return x;
  };
  if (edit.op === "insert_text") return [{ ...edit, offset: put(edit.offset, tie) }];
  const from = edit.offset;
  const to = edit.offset + edit.len;
  // Text put inside a delete is kept: the delete is cut in two around it, the later piece first.
  if (by.op === "insert_text" && from < at && at < to) {
    return [
      { ...edit, offset: at + by.text.length, len: to - at },
      { ...edit, len: at - from },
    ];
  }
  const start = put(from, true);
  const end = put(to, false);
  return [{ ...edit, offset: start, len: Math.max(0, end - start) }];
}

/** Two lists made without seeing each other, each moved past the other: [a after b, b after a]. */
export function cross(a: Edit[], b: Edit[], aAfter: boolean): [Edit[], Edit[]] {
  if (a.length === 0 || b.length === 0) return [a, b];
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
