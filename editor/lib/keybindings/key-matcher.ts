/**
 * Convert a KeyboardEvent into a canonical descriptor string.
 *
 * Modifiers are prepended in order: ctrl+meta+alt+shift+key
 *
 * For single-char keys (e.key.length === 1): shift is implicit in the
 * character casing ("G" not "shift+G"), so shift is not prepended.
 *
 * For non-char keys (ArrowDown, Home, Tab, etc.): shift is included
 * when held.
 */
export function eventToDescriptor(e: KeyboardEvent): string {
  const parts: string[] = [];
  const isSingleChar = e.key.length === 1;

  if (e.ctrlKey) parts.push("ctrl");
  if (e.metaKey) parts.push("meta");
  if (e.altKey) parts.push("alt");
  // Only include shift for non-character keys
  if (e.shiftKey && !isSingleChar) parts.push("shift");

  parts.push(e.key);
  return parts.join("+");
}

/**
 * Handles multi-key sequences of arbitrary length (e.g. "g,g", "d,d",
 * " ,g,a") and single-key lookups against a keybinding map.
 *
 * `resolve()` returns:
 * - An action name string when matched
 * - `"pending"` when waiting for the next key in a sequence
 * - `null` when no match is found
 *
 * When an accumulated buffer has both an exact match AND is the prefix of
 * a longer sequence, the sequencer returns "pending" and waits. If the
 * timeout fires before the next key, the `onFallback` callback is invoked
 * with the shorter match's action name.
 */
export class KeySequencer {
  private buffer: string | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private sequenceTimeout = 500; // ms

  /**
   * Resolve a key descriptor against a binding map.
   *
   * @param onFallback — called when a pending sequence times out and had
   *   a shorter exact action. The caller should execute the action.
   */
  resolve(
    descriptor: string,
    bindings: Record<string, string>,
    onFallback?: (action: string) => void,
  ): string | "pending" | null {
    this.clearTimer();

    // Build the candidate sequence
    const candidate = this.buffer !== null
      ? `${this.buffer},${descriptor}`
      : descriptor;

    // Check for exact match
    const exactAction = bindings[candidate];

    // Check if candidate is the prefix of any longer sequence
    const isPrefix = Object.keys(bindings).some(
      (key) => key.startsWith(candidate + ","),
    );

    if (exactAction && !isPrefix) {
      // Exact match, no longer sequences possible — execute immediately
      this.buffer = null;
      return exactAction;
    }

    if (isPrefix) {
      // Could be the start of a longer sequence — go pending
      this.buffer = candidate;
      const fallbackAction = exactAction; // may be undefined
      this.timer = setTimeout(() => {
        this.buffer = null;
        this.timer = null;
        if (fallbackAction && onFallback) {
          onFallback(fallbackAction);
        }
      }, this.sequenceTimeout);
      return "pending";
    }

    if (exactAction) {
      // Exact match (isPrefix was false)
      this.buffer = null;
      return exactAction;
    }

    // No match for the accumulated sequence.
    // If we had a buffer, the sequence is broken — reset and try
    // the current descriptor alone as a fresh start.
    if (this.buffer !== null) {
      this.buffer = null;
      return this.resolve(descriptor, bindings, onFallback);
    }

    return null;
  }

  private clearTimer(): void {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  private clearPending(): void {
    this.buffer = null;
    this.clearTimer();
  }

  destroy(): void {
    this.clearPending();
  }
}
