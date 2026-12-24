/** A position in the editor (block + cursor offset) */
export interface JumpEntry {
  blockId: string;
  offset: number;
}

export interface JumpListOptions {
  /** Maximum number of entries (default 100) */
  maxSize?: number;
}

/**
 * Vim-style navigation history (jumplist).
 *
 * Records cursor positions before "jumps" — significant position changes
 * such as search navigation, internal link clicks, or scrollToBlock calls.
 * Navigate with Ctrl-O (back) and Ctrl-I (forward).
 */
export class JumpList {
  private entries: JumpEntry[] = [];
  private index: number = -1;
  private readonly maxSize: number;

  constructor(options?: JumpListOptions) {
    this.maxSize = options?.maxSize ?? 100;
  }

  /**
   * Record the current position before jumping away.
   * Discards forward history (like vim's jumplist).
   */
  push(entry: JumpEntry): void {
    // Don't push duplicate of current position
    if (this.index >= 0) {
      const current = this.entries[this.index];
      if (current.blockId === entry.blockId) return;
    }

    // Discard entries after current index (forward history)
    this.entries = this.entries.slice(0, this.index + 1);
    this.entries.push(entry);
    if (this.entries.length > this.maxSize) {
      this.entries.shift();
    }
    this.index = this.entries.length - 1;
  }

  /** Go back (Ctrl-O). Returns the position to jump to, or null. */
  back(): JumpEntry | null {
    if (this.index <= 0) return null;
    this.index--;
    return { ...this.entries[this.index] };
  }

  /** Go forward (Ctrl-I). Returns the position to jump to, or null. */
  forward(): JumpEntry | null {
    if (this.index >= this.entries.length - 1) return null;
    this.index++;
    return { ...this.entries[this.index] };
  }

  /** Current position in the jump list */
  current(): JumpEntry | null {
    if (this.index < 0 || this.index >= this.entries.length) return null;
    return { ...this.entries[this.index] };
  }

  canGoBack(): boolean {
    return this.index > 0;
  }

  canGoForward(): boolean {
    return this.index < this.entries.length - 1;
  }

  clear(): void {
    this.entries = [];
    this.index = -1;
  }

  get size(): number {
    return this.entries.length;
  }
}
