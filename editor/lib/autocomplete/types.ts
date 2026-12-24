import type { Attributes } from "../attributed-string/types";

/** A single entry in the autocomplete results. */
export interface AutoCompleteEntry {
  /** Unique identifier (e.g. block ID, external doc ID). */
  id: string;
  /** Display text shown in the menu. */
  label: string;
  /** Optional secondary description. */
  description?: string;
  /** Optional icon (emoji or HTML string). */
  icon?: string;
  /** Text to insert into the document when selected. Defaults to `label`. */
  insertText?: string;
  /** Attributes to apply on the inserted text (e.g. `{ blockRef: id }`). */
  attributes?: Attributes;
}

/**
 * Provider that supplies autocomplete entries.
 * Multiple providers can be registered; results are merged in registration order.
 */
export interface AutoCompleteProvider {
  /** Unique identifier for this provider. */
  id: string;
  /**
   * Search for entries matching the query.
   * Called on every keystroke while the `[[` menu is open.
   */
  search(query: string): AutoCompleteEntry[] | Promise<AutoCompleteEntry[]>;
}
