import { describe, it, expect } from "vitest";
import { generateId, isUUID } from "@/util/id";

describe("generateId", () => {
  it("returns a valid UUID v4 string", () => {
    const id = generateId();
    expect(isUUID(id)).toBe(true);
  });

  it("generates unique IDs on each call", () => {
    const ids = new Set(Array.from({ length: 1000 }, () => generateId()));
    expect(ids.size).toBe(1000);
  });

  it("always has version 4 in the correct position", () => {
    for (let i = 0; i < 100; i++) {
      const id = generateId();
      // UUID v4 format: xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx
      expect(id[14]).toBe("4");
      // Variant bits: y must be 8, 9, a, or b
      expect("89ab").toContain(id[19].toLowerCase());
    }
  });

  it("has correct length and format", () => {
    const id = generateId();
    expect(id).toHaveLength(36);
    expect(id.split("-").map((p) => p.length)).toEqual([8, 4, 4, 4, 12]);
  });
});

describe("isUUID", () => {
  it("accepts valid UUID v4 strings", () => {
    expect(isUUID("550e8400-e29b-41d4-a716-446655440000")).toBe(true);
    expect(isUUID("6ba7b810-9dad-41d2-80b7-00c04fd430c8")).toBe(true);
  });

  it("accepts output of generateId", () => {
    expect(isUUID(generateId())).toBe(true);
  });

  it("rejects non-UUID strings", () => {
    expect(isUUID("")).toBe(false);
    expect(isUUID("not-a-uuid")).toBe(false);
    expect(isUUID("blk_abc123_0")).toBe(false);
    expect(isUUID("550e8400-e29b-31d4-a716-446655440000")).toBe(false); // version 3
  });

  it("is case-insensitive", () => {
    expect(isUUID("550E8400-E29B-41D4-A716-446655440000")).toBe(true);
  });
});
