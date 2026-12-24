import type { Attributes } from "../attributed-string";

/** Result of detecting an inline markdown shortcut (bold, italic, code, link) */
export interface InlineShortcutMatch {
  /** The kind of shortcut detected */
  kind: "bold" | "italic" | "code" | "strikethrough" | "link";
  /** The attribute(s) to apply to the matched content */
  attribute: Attributes;
  /** Offset into existingText where the opening marker starts */
  openMarkerStart: number;
  /** Offset into existingText where the opening marker ends (exclusive) */
  openMarkerEnd: number;
  /** Offset into existingText where the content starts */
  contentStart: number;
  /** Offset into existingText where the content ends (exclusive) */
  contentEnd: number;
  /** Offset into existingText where the close marker ends (exclusive, includes the char being typed) */
  closeMarkerEnd: number;
}

/** Result of detecting a block-level markdown shortcut (heading, list) */
export interface BlockShortcutMatch {
  /** The kind of shortcut detected */
  kind: "heading" | "unordered-list" | "ordered-list" | "checklist" | "code-block" | "horizontal-rule" | "blockquote";
  /** The new block type to convert to */
  newType: string;
  /** Metadata for the new block type */
  metadata: Record<string, unknown>;
  /** Length of the prefix (including the space being typed) */
  prefixLength: number;
}
