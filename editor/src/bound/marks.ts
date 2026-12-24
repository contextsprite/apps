/** Mark arithmetic shared by the binding. Plain data, no editor types. */
import type { Mark, MarkValue } from "./types";

export interface SpanLike {
  text: string;
  attributes: Record<string, MarkValue>;
}

/** Sort, and join marks of one name and value that touch or overlap. */
export function tidy(marks: Mark[]): Mark[] {
  const sorted = marks
    .filter((m) => m.end > m.start)
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : a.start - b.start));
  const out: Mark[] = [];
  for (const m of sorted) {
    const last = out[out.length - 1];
    if (last && last.name === m.name && last.value === m.value && m.start <= last.end) {
      last.end = Math.max(last.end, m.end);
    } else {
      out.push({ ...m });
    }
  }
  return out;
}

/** Text was inserted. A mark grows when the text lands inside it or right after it. */
export function marksAfterInsert(marks: Mark[], offset: number, length: number): Mark[] {
  return marks.map((m) => {
    if (offset <= m.start) return { ...m, start: m.start + length, end: m.end + length };
    if (offset <= m.end) return { ...m, end: m.end + length };
    return m;
  });
}

/** Text was deleted. */
export function marksAfterDelete(marks: Mark[], offset: number, length: number): Mark[] {
  const cut = (at: number) => (at <= offset ? at : Math.max(offset, at - length));
  return tidy(marks.map((m) => ({ ...m, start: cut(m.start), end: cut(m.end) })));
}

/** Take one mark name off [start, end). */
export function marksCleared(marks: Mark[], name: string, start: number, end: number): Mark[] {
  const out: Mark[] = [];
  for (const m of marks) {
    if (m.name !== name || m.end <= start || m.start >= end) {
      out.push(m);
      continue;
    }
    if (m.start < start) out.push({ ...m, end: start });
    if (m.end > end) out.push({ ...m, start: end });
  }
  return tidy(out);
}

export function marksSet(marks: Mark[], name: string, value: MarkValue, start: number, end: number): Mark[] {
  return tidy([...marksCleared(marks, name, start, end), { name, value, start, end }]);
}

export function marksFromSpans(spans: ReadonlyArray<SpanLike>): Mark[] {
  const marks: Mark[] = [];
  let at = 0;
  for (const span of spans) {
    const end = at + span.text.length;
    for (const [name, value] of Object.entries(span.attributes)) {
      marks.push({ name, value, start: at, end });
    }
    at = end;
  }
  return tidy(marks);
}

export function spansFromMarks(text: string, marks: Mark[]): SpanLike[] {
  if (text.length === 0) return [];
  const edges = new Set<number>([0, text.length]);
  for (const m of marks) {
    if (m.start > 0 && m.start < text.length) edges.add(m.start);
    if (m.end > 0 && m.end < text.length) edges.add(m.end);
  }
  const sorted = [...edges].sort((a, b) => a - b);
  const spans: SpanLike[] = [];
  for (let i = 0; i < sorted.length - 1; i++) {
    const attributes: Record<string, MarkValue> = {};
    for (const m of marks) {
      if (m.start <= sorted[i] && m.end >= sorted[i + 1]) attributes[m.name] = m.value;
    }
    spans.push({ text: text.slice(sorted[i], sorted[i + 1]), attributes });
  }
  return spans;
}

/** The set and clear steps that turn `before` into `after`: only what differs. */
export function markSteps(
  before: Mark[],
  after: Mark[],
): Array<{ op: "set_mark" | "clear_mark"; name: string; value?: MarkValue; start: number; end: number }> {
  const steps: Array<{ op: "set_mark" | "clear_mark"; name: string; value?: MarkValue; start: number; end: number }> = [];
  const names = new Set([...before, ...after].map((m) => m.name));
  for (const name of names) {
    const old = before.filter((m) => m.name === name);
    const now = after.filter((m) => m.name === name);
    const edges = [...new Set([...old, ...now].flatMap((m) => [m.start, m.end]))].sort((a, b) => a - b);
    for (let i = 0; i < edges.length - 1; i++) {
      const [start, end] = [edges[i], edges[i + 1]];
      const was = old.find((m) => m.start <= start && m.end >= end);
      const is = now.find((m) => m.start <= start && m.end >= end);
      if (was?.value === is?.value) continue;
      const step = is
        ? { op: "set_mark" as const, name, value: is.value, start, end }
        : { op: "clear_mark" as const, name, start, end };
      const last = steps[steps.length - 1];
      if (last && last.op === step.op && last.name === name && last.value === step.value && last.end === start) {
        last.end = end;
      } else {
        steps.push(step);
      }
    }
  }
  return steps;
}

/**
 * One replaced run between a common start and a common end. Neither end cuts
 * a surrogate pair in two: half a character is not text a host can read.
 */
export function textDiff(before: string, after: string): { offset: number; removed: number; inserted: string } {
  const low = (text: string, at: number) => {
    const unit = text.charCodeAt(at);
    return unit >= 0xdc00 && unit <= 0xdfff;
  };
  const shortest = Math.min(before.length, after.length);
  let start = 0;
  while (start < shortest && before[start] === after[start]) start++;
  // The common start ends on the first half of a pair: give it back.
  if (start > 0 && (low(before, start) || low(after, start))) start--;
  let end = 0;
  while (
    end < shortest - start &&
    before[before.length - 1 - end] === after[after.length - 1 - end]
  ) {
    end++;
  }
  // The common end starts on the second half of a pair: the same.
  if (end > 0 && low(before, before.length - end)) end--;
  return { offset: start, removed: before.length - start - end, inserted: after.slice(start, after.length - end) };
}
