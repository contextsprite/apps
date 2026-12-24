import type { Attributes, AttributedStringJSON, Span } from "./types";

/**
 * Immutable attributed string — every mutation returns a new instance.
 * Internally stores an array of non-overlapping, ordered Spans that cover
 * the full string. Adjacent spans with identical attributes are always merged.
 */
export class AttributedString {
  readonly spans: ReadonlyArray<Span>;

  private constructor(spans: ReadonlyArray<Span>) {
    this.spans = spans;
  }

  // ── Constructors ──────────────────────────────────────────────────

  static empty(): AttributedString {
    return new AttributedString([]);
  }

  static fromPlain(text: string, attrs: Attributes = {}): AttributedString {
    if (text.length === 0) return AttributedString.empty();
    return new AttributedString(normalize([{ text, attributes: { ...attrs } }]));
  }

  static fromSpans(spans: ReadonlyArray<Span>): AttributedString {
    const copied = spans.map((s) => ({
      text: s.text,
      attributes: { ...s.attributes },
    }));
    return new AttributedString(normalize(copied));
  }

  static fromJSON(json: AttributedStringJSON): AttributedString {
    return AttributedString.fromSpans(json.spans);
  }

  // ── Accessors ─────────────────────────────────────────────────────

  get length(): number {
    let len = 0;
    for (const s of this.spans) len += s.text.length;
    return len;
  }

  get text(): string {
    return this.spans.map((s) => s.text).join("");
  }

  isEmpty(): boolean {
    return this.spans.length === 0;
  }

  /**
   * Get attributes at a character offset.
   *
   * @param side - Which side's attributes to prefer at a boundary:
   *   - `'right'` (default): return the attributes of the span that starts at
   *     or contains the offset — this is the classic behavior.
   *   - `'left'`: return the attributes of the span to the *left* of the
   *     cursor.  At position 0 this means "nothing to the left" → `{}`.
   *     Use `'left'` for text insertion so that typing before a formatted
   *     span does not inherit its formatting.
   */
  attributesAt(offset: number, side: "left" | "right" = "right"): Attributes {
    if (offset < 0 || this.isEmpty()) return {};

    if (side === "left") {
      // At position 0 there is nothing to the left — return no attributes
      if (offset === 0) return {};

      // Walk spans and return the attributes of the span whose *end*
      // boundary is at or just past the offset (i.e. the span the cursor
      // sits at the end of).
      let pos = 0;
      let prev: Attributes = {};
      for (const span of this.spans) {
        const spanEnd = pos + span.text.length;
        if (offset <= pos) {
          // offset is exactly at this span's start — return previous span's attrs
          return { ...prev };
        }
        if (offset < spanEnd) {
          // offset is inside this span — return this span's attrs
          return { ...span.attributes };
        }
        prev = span.attributes;
        pos = spanEnd;
      }
      // offset at or past end — return attributes of last span
      if (this.spans.length > 0) {
        return { ...this.spans[this.spans.length - 1].attributes };
      }
      return {};
    }

    // side === 'right' (original behavior)
    let pos = 0;
    for (const span of this.spans) {
      if (offset < pos + span.text.length) {
        return { ...span.attributes };
      }
      pos += span.text.length;
    }
    // offset at or past end — return attributes of last span
    if (this.spans.length > 0) {
      return { ...this.spans[this.spans.length - 1].attributes };
    }
    return {};
  }

  // ── Operations (all return new instances) ─────────────────────────

  insertAt(offset: number, text: string, attrs?: Attributes): AttributedString {
    if (text.length === 0) return this;
    const clamped = clamp(offset, 0, this.length);

    // Determine attributes for inserted text.
    // Use 'left' affinity so that inserting at a span boundary (including
    // position 0) inherits from the span to the left rather than the right.
    // This prevents typed text from picking up formatting of the following span.
    const insertAttrs = attrs ?? this.attributesAt(clamped, "left");

    const { before, after } = splitSpans(this.spans, clamped);
    const inserted: Span = { text, attributes: { ...insertAttrs } };
    return new AttributedString(normalize([...before, inserted, ...after]));
  }

  deleteRange(start: number, end: number): AttributedString {
    const s = clamp(start, 0, this.length);
    const e = clamp(end, 0, this.length);
    if (s >= e) return this;

    const { before } = splitSpans(this.spans, s);
    const { after } = splitSpans(this.spans, e);
    return new AttributedString(normalize([...before, ...after]));
  }

  applyAttributes(start: number, end: number, attrs: Attributes): AttributedString {
    const s = clamp(start, 0, this.length);
    const e = clamp(end, 0, this.length);
    if (s >= e || Object.keys(attrs).length === 0) return this;

    const result: Span[] = [];
    let pos = 0;

    for (const span of this.spans) {
      const spanEnd = pos + span.text.length;

      if (spanEnd <= s || pos >= e) {
        // Entirely outside range
        result.push({ text: span.text, attributes: { ...span.attributes } });
      } else {
        // Some overlap
        if (pos < s) {
          // Part before range
          result.push({
            text: span.text.slice(0, s - pos),
            attributes: { ...span.attributes },
          });
        }

        const overlapStart = Math.max(s, pos);
        const overlapEnd = Math.min(e, spanEnd);
        result.push({
          text: span.text.slice(overlapStart - pos, overlapEnd - pos),
          attributes: { ...span.attributes, ...attrs },
        });

        if (spanEnd > e) {
          // Part after range
          result.push({
            text: span.text.slice(e - pos),
            attributes: { ...span.attributes },
          });
        }
      }

      pos = spanEnd;
    }

    return new AttributedString(normalize(result));
  }

  removeAttributes(start: number, end: number, keys: string[]): AttributedString {
    const s = clamp(start, 0, this.length);
    const e = clamp(end, 0, this.length);
    if (s >= e || keys.length === 0) return this;

    const result: Span[] = [];
    let pos = 0;

    for (const span of this.spans) {
      const spanEnd = pos + span.text.length;

      if (spanEnd <= s || pos >= e) {
        result.push({ text: span.text, attributes: { ...span.attributes } });
      } else {
        if (pos < s) {
          result.push({
            text: span.text.slice(0, s - pos),
            attributes: { ...span.attributes },
          });
        }

        const overlapStart = Math.max(s, pos);
        const overlapEnd = Math.min(e, spanEnd);
        const newAttrs = { ...span.attributes };
        for (const key of keys) delete newAttrs[key];
        result.push({
          text: span.text.slice(overlapStart - pos, overlapEnd - pos),
          attributes: newAttrs,
        });

        if (spanEnd > e) {
          result.push({
            text: span.text.slice(e - pos),
            attributes: { ...span.attributes },
          });
        }
      }

      pos = spanEnd;
    }

    return new AttributedString(normalize(result));
  }

  slice(start: number, end: number): AttributedString {
    const s = clamp(start, 0, this.length);
    const e = clamp(end, 0, this.length);
    if (s >= e) return AttributedString.empty();

    const { after: afterStart } = splitSpans(this.spans, s);
    // afterStart covers from s to end-of-string, so we need to take (e - s) chars
    const { before } = splitSpans(afterStart, e - s);
    return new AttributedString(normalize(before));
  }

  concat(other: AttributedString): AttributedString {
    const combined = [
      ...this.spans.map((s) => ({ text: s.text, attributes: { ...s.attributes } })),
      ...other.spans.map((s) => ({ text: s.text, attributes: { ...s.attributes } })),
    ];
    return new AttributedString(normalize(combined));
  }

  // ── Serialization ─────────────────────────────────────────────────

  toJSON(): AttributedStringJSON {
    return {
      spans: this.spans.map((s) => ({
        text: s.text,
        attributes: { ...s.attributes },
      })),
    };
  }

  equals(other: AttributedString): boolean {
    if (this.spans.length !== other.spans.length) return false;
    for (let i = 0; i < this.spans.length; i++) {
      const a = this.spans[i];
      const b = other.spans[i];
      if (a.text !== b.text) return false;
      if (!attrsEqual(a.attributes, b.attributes)) return false;
    }
    return true;
  }
}

// ── Helpers ───────────────────────────────────────────────────────────

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

function attrsEqual(a: Attributes, b: Attributes): boolean {
  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  if (keysA.length !== keysB.length) return false;
  for (const k of keysA) {
    if (a[k] !== b[k]) return false;
  }
  return true;
}

/**
 * Merge adjacent spans with identical attributes and remove empty spans.
 */
function normalize(spans: Span[]): Span[] {
  const result: Span[] = [];
  for (const span of spans) {
    if (span.text.length === 0) continue;
    const last = result[result.length - 1];
    if (last && attrsEqual(last.attributes, span.attributes)) {
      // Merge into previous
      result[result.length - 1] = {
        text: last.text + span.text,
        attributes: last.attributes,
      };
    } else {
      result.push(span);
    }
  }
  return result;
}

/**
 * Split spans at a character offset, returning { before, after }.
 */
function splitSpans(
  spans: ReadonlyArray<Span>,
  offset: number,
): { before: Span[]; after: Span[] } {
  const before: Span[] = [];
  const after: Span[] = [];
  let pos = 0;

  for (const span of spans) {
    const spanEnd = pos + span.text.length;

    if (spanEnd <= offset) {
      before.push({ text: span.text, attributes: { ...span.attributes } });
    } else if (pos >= offset) {
      after.push({ text: span.text, attributes: { ...span.attributes } });
    } else {
      // Split within this span
      before.push({
        text: span.text.slice(0, offset - pos),
        attributes: { ...span.attributes },
      });
      after.push({
        text: span.text.slice(offset - pos),
        attributes: { ...span.attributes },
      });
    }

    pos = spanEnd;
  }

  return { before, after };
}
