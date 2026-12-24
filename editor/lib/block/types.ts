/** Interface for interacting with a mounted block */
export interface BlockView {
  /** The block's unique ID */
  readonly blockId: string;
  /** The outer container element */
  readonly container: HTMLElement;
  /** The contenteditable element (null for non-text blocks) */
  readonly contentEditable: HTMLElement | null;
  /** Whether the block is currently mounted in the DOM */
  readonly mounted: boolean;
  /** Focus this block, optionally at a specific offset */
  focus(offset?: number): void;
  /** Unmount and clean up */
  destroy(): void;
}
