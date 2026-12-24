import type { AttributedString } from "../attributed-string";

/** Metadata can be any serializable record */
export interface BlockMetadata {
  [key: string]: unknown;
}

/** Describes a block type that this block can be converted to */
export interface ConversionTarget {
  /** Target block type */
  type: string;
  /** Display label (e.g. "Heading 2") */
  label: string;
  /** Description shown in Turn Into menu */
  description?: string;
  /** Metadata for the target block type */
  metadata?: Record<string, unknown>;
  /** Keyboard shortcut hint (e.g. "Ctrl+Shift+2") */
  shortcutHint?: string;
}

/**
 * Plugin that defines how a block type behaves and renders.
 */
export interface BlockTypePlugin<M extends BlockMetadata = BlockMetadata> {
  /** Unique type identifier, e.g. "paragraph", "heading" */
  readonly type: string;

  /** Human-readable label */
  readonly label: string;

  /** Whether this block type has editable text content */
  readonly hasTextContent: boolean;

  /** Create default content for a new block of this type */
  defaultContent(): AttributedString;

  /** Create default metadata for a new block of this type */
  defaultMetadata(): M;

  /**
   * Render the block into the container.
   * Returns the contenteditable element (if hasTextContent), or null.
   */
  render(container: HTMLElement, content: AttributedString, metadata: M): HTMLElement | null;

  /**
   * Update an existing render without full re-render (optional optimization).
   */
  update?(
    container: HTMLElement,
    contentEditable: HTMLElement | null,
    content: AttributedString,
    metadata: M,
  ): void;

  /** Serialize metadata to JSON-safe form */
  serializeMetadata?(metadata: M): Record<string, unknown>;

  /** Deserialize metadata from JSON */
  deserializeMetadata?(raw: Record<string, unknown>): M;

  /** Attribute keys allowed for this block type. null = all allowed. */
  allowedAttributes?: string[] | null;

  /** If true, block cannot be moved, deleted, or reordered. */
  immovable?: boolean;
  /** If true, block cannot be converted to another type. */
  inconvertible?: boolean;
  /** Whether this block type supports nesting via indent/outdent (Tab/Shift+Tab). Defaults to true. */
  indentable?: boolean;
  /** Whether Tab inserts literal spaces instead of indenting (e.g. code blocks). Only applies when indentable is false. */
  tabInsertsSpaces?: boolean;

  /**
   * What block types this block can be converted to.
   * Return an empty array to prevent conversion.
   * If not defined, the schema registry builds a default list from all text-content plugins.
   */
  convertibleTo?(): ConversionTarget[];

  /**
   * Build metadata when converting TO this type from another.
   * Falls back to defaultMetadata() if not defined.
   */
  metadataFromConversion?(fromType: string, fromMetadata: BlockMetadata): M;
}
