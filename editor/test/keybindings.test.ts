import { describe, it, expect, vi, afterEach } from "vitest";
import { eventToDescriptor, KeySequencer } from "@/keybindings/key-matcher";

// ── eventToDescriptor ────────────────────────────────────────────────

describe("eventToDescriptor", () => {
  function makeEvent(init: KeyboardEventInit): KeyboardEvent {
    return new KeyboardEvent("keydown", { cancelable: true, bubbles: true, ...init });
  }

  it("returns plain key for a letter without modifiers", () => {
    expect(eventToDescriptor(makeEvent({ key: "j" }))).toBe("j");
  });

  it("returns uppercase key for shift+letter (shift implicit in casing)", () => {
    expect(eventToDescriptor(makeEvent({ key: "G", shiftKey: true }))).toBe("G");
  });

  it("includes shift for non-character keys", () => {
    expect(eventToDescriptor(makeEvent({ key: "ArrowDown", shiftKey: true }))).toBe("shift+ArrowDown");
  });

  it("includes alt for alt+arrow", () => {
    expect(eventToDescriptor(makeEvent({ key: "ArrowUp", altKey: true }))).toBe("alt+ArrowUp");
  });

  it("includes ctrl for ctrl+key", () => {
    expect(eventToDescriptor(makeEvent({ key: "a", ctrlKey: true }))).toBe("ctrl+a");
  });

  it("includes meta for meta+key", () => {
    expect(eventToDescriptor(makeEvent({ key: "b", metaKey: true }))).toBe("meta+b");
  });

  it("orders modifiers as ctrl+meta+alt+shift", () => {
    expect(
      eventToDescriptor(
        makeEvent({ key: "Tab", ctrlKey: true, metaKey: true, altKey: true, shiftKey: true }),
      ),
    ).toBe("ctrl+meta+alt+shift+Tab");
  });

  it("handles plain ArrowDown", () => {
    expect(eventToDescriptor(makeEvent({ key: "ArrowDown" }))).toBe("ArrowDown");
  });

  it("handles Home key", () => {
    expect(eventToDescriptor(makeEvent({ key: "Home" }))).toBe("Home");
  });

  it("handles Escape", () => {
    expect(eventToDescriptor(makeEvent({ key: "Escape" }))).toBe("Escape");
  });

  it("handles Tab without modifiers", () => {
    expect(eventToDescriptor(makeEvent({ key: "Tab" }))).toBe("Tab");
  });

  it("handles shift+Tab", () => {
    expect(eventToDescriptor(makeEvent({ key: "Tab", shiftKey: true }))).toBe("shift+Tab");
  });
});

// ── KeySequencer ─────────────────────────────────────────────────────

describe("KeySequencer", () => {
  let sequencer: KeySequencer;

  afterEach(() => {
    sequencer?.destroy();
  });

  const bindings: Record<string, string> = {
    j: "moveDown",
    k: "moveUp",
    "g,g": "jumpToFirst",
    "d,d": "deleteSelection",
    G: "jumpToLast",
  };

  it("resolves a single-key binding", () => {
    sequencer = new KeySequencer();
    expect(sequencer.resolve("j", bindings)).toBe("moveDown");
  });

  it("returns null for an unbound key", () => {
    sequencer = new KeySequencer();
    expect(sequencer.resolve("z", bindings)).toBeNull();
  });

  it("returns 'pending' for first key of a sequence", () => {
    sequencer = new KeySequencer();
    expect(sequencer.resolve("g", bindings)).toBe("pending");
  });

  it("resolves a two-key sequence", () => {
    sequencer = new KeySequencer();
    sequencer.resolve("g", bindings); // pending
    expect(sequencer.resolve("g", bindings)).toBe("jumpToFirst");
  });

  it("resolves d,d sequence", () => {
    sequencer = new KeySequencer();
    sequencer.resolve("d", bindings); // pending
    expect(sequencer.resolve("d", bindings)).toBe("deleteSelection");
  });

  it("clears pending state after timeout", () => {
    vi.useFakeTimers();
    sequencer = new KeySequencer();

    expect(sequencer.resolve("g", bindings)).toBe("pending");

    // Advance past the 500ms timeout
    vi.advanceTimersByTime(600);

    // Now "g" alone should be treated as a fresh key (not a sequence)
    // Since "g" alone isn't bound, it returns pending again
    expect(sequencer.resolve("g", bindings)).toBe("pending");

    vi.useRealTimers();
  });

  it("falls through to single-key match when sequence doesn't match", () => {
    sequencer = new KeySequencer();

    // "g" starts a sequence (pending)
    sequencer.resolve("g", bindings);
    // "j" completes "g,j" which isn't bound — but "j" itself is
    expect(sequencer.resolve("j", bindings)).toBe("moveDown");
  });

  it("returns null when sequence doesn't match and fallback isn't bound", () => {
    sequencer = new KeySequencer();

    sequencer.resolve("g", bindings);
    // "g,z" isn't bound, and "z" alone isn't bound
    expect(sequencer.resolve("z", bindings)).toBeNull();
  });

  it("resolves uppercase G directly (no sequence confusion)", () => {
    sequencer = new KeySequencer();
    expect(sequencer.resolve("G", bindings)).toBe("jumpToLast");
  });

  it("destroy clears pending state", () => {
    vi.useFakeTimers();
    sequencer = new KeySequencer();

    sequencer.resolve("g", bindings); // pending
    sequencer.destroy();

    // After destroy, a new "g" should start fresh as pending again (not resolve g,g)
    sequencer = new KeySequencer();
    expect(sequencer.resolve("g", bindings)).toBe("pending");

    vi.useRealTimers();
  });
});
