import { describe, it, expect } from "vitest";
import { Transaction } from "@/transaction";
import { AttributedString } from "@/attributed-string";

describe("Transaction", () => {
  const blockId = "test-block";

  it("applies insertText", () => {
    const tx = new Transaction(blockId).insertText(0, "hello");
    const result = tx.apply(AttributedString.empty(), {});
    expect(result.content.text).toBe("hello");
  });

  it("applies deleteRange", () => {
    const tx = new Transaction(blockId).deleteRange(0, 2);
    const result = tx.apply(AttributedString.fromPlain("hello"), {});
    expect(result.content.text).toBe("llo");
  });

  it("applies applyAttributes", () => {
    const tx = new Transaction(blockId).applyAttributes(0, 5, { bold: true });
    const result = tx.apply(AttributedString.fromPlain("hello"), {});
    expect(result.content.attributesAt(0)).toEqual({ bold: true });
  });

  it("applies removeAttributes", () => {
    const tx = new Transaction(blockId).removeAttributes(0, 5, ["bold"]);
    const result = tx.apply(
      AttributedString.fromPlain("hello", { bold: true }),
      {},
    );
    expect(result.content.attributesAt(0)).toEqual({});
  });

  it("applies setMetadata", () => {
    const tx = new Transaction(blockId).setMetadata("level", 2);
    const result = tx.apply(AttributedString.empty(), { level: 1 });
    expect(result.metadata.level).toBe(2);
  });

  it("applies replaceContent", () => {
    const newContent = AttributedString.fromPlain("replaced");
    const tx = new Transaction(blockId).replaceContent(newContent);
    const result = tx.apply(AttributedString.fromPlain("original"), {});
    expect(result.content.text).toBe("replaced");
  });

  it("chains multiple operations", () => {
    const tx = new Transaction(blockId)
      .insertText(0, "hello world")
      .deleteRange(5, 11)
      .insertText(5, " there");
    const result = tx.apply(AttributedString.empty(), {});
    expect(result.content.text).toBe("hello there");
  });

  it("throws when applied twice", () => {
    const tx = new Transaction(blockId).insertText(0, "hi");
    tx.apply(AttributedString.empty(), {});
    expect(() => tx.apply(AttributedString.empty(), {})).toThrow(
      "Transaction has already been committed",
    );
  });

  it("throws when adding ops after commit", () => {
    const tx = new Transaction(blockId).insertText(0, "hi");
    tx.apply(AttributedString.empty(), {});
    expect(() => tx.insertText(0, "more")).toThrow(
      "Transaction has already been committed",
    );
  });

  it("exposes operations", () => {
    const tx = new Transaction(blockId)
      .insertText(0, "a")
      .deleteRange(0, 1);
    expect(tx.operations).toHaveLength(2);
    expect(tx.operations[0].type).toBe("insertText");
    expect(tx.operations[1].type).toBe("deleteRange");
  });

  it("isEmpty for empty transaction", () => {
    const tx = new Transaction(blockId);
    expect(tx.isEmpty).toBe(true);
    tx.insertText(0, "a");
    expect(tx.isEmpty).toBe(false);
  });

  it("preserves blockId", () => {
    const tx = new Transaction("my-block");
    expect(tx.blockId).toBe("my-block");
  });

  it("does not mutate input metadata", () => {
    const meta = { level: 1 };
    const tx = new Transaction(blockId).setMetadata("level", 2);
    tx.apply(AttributedString.empty(), meta);
    expect(meta.level).toBe(1);
  });

  it("applies empty transaction as identity", () => {
    const content = AttributedString.fromPlain("hello");
    const meta = { level: 1 };
    const tx = new Transaction(blockId);
    const result = tx.apply(content, meta);
    expect(result.content.text).toBe("hello");
    expect(result.metadata).toEqual({ level: 1 });
  });

  it("operations execute in order", () => {
    // Insert "abc" then delete "b" (index 1-2)
    const tx = new Transaction(blockId)
      .insertText(0, "abc")
      .deleteRange(1, 2);
    const result = tx.apply(AttributedString.empty(), {});
    expect(result.content.text).toBe("ac");
  });
});
