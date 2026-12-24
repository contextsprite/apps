/** Attribute values can be strings, numbers, or booleans */
export type AttributeValue = string | number | boolean;

/** A dictionary of formatting attributes */
export type Attributes = Record<string, AttributeValue>;

/** A span of text with uniform attributes */
export interface Span {
  text: string;
  attributes: Attributes;
}

/** JSON-serializable representation of an AttributedString */
export interface AttributedStringJSON {
  spans: ReadonlyArray<Span>;
}
