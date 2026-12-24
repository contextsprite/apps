import type { AttributedString, Attributes } from "../attributed-string";
import type { BlockMetadata } from "../schema";
import type { Operation, TransactionResult } from "./types";

/**
 * Transaction builder — accumulates operations via a builder pattern,
 * then applies them all in order to produce new content and metadata.
 *
 * A transaction can only be applied once.
 */
export class Transaction {
  readonly blockId: string;
  private ops: Operation[] = [];
  private committed = false;

  constructor(blockId: string) {
    this.blockId = blockId;
  }

  get operations(): ReadonlyArray<Operation> {
    return this.ops;
  }

  get isEmpty(): boolean {
    return this.ops.length === 0;
  }

  insertText(offset: number, text: string, attributes?: Attributes): this {
    this.guardCommitted();
    this.ops.push({ type: "insertText", offset, text, attributes });
    return this;
  }

  deleteRange(start: number, end: number): this {
    this.guardCommitted();
    this.ops.push({ type: "deleteRange", start, end });
    return this;
  }

  applyAttributes(start: number, end: number, attributes: Attributes): this {
    this.guardCommitted();
    this.ops.push({ type: "applyAttributes", start, end, attributes });
    return this;
  }

  removeAttributes(start: number, end: number, keys: string[]): this {
    this.guardCommitted();
    this.ops.push({ type: "removeAttributes", start, end, keys });
    return this;
  }

  setMetadata(key: string, value: unknown): this {
    this.guardCommitted();
    this.ops.push({ type: "setMetadata", key, value });
    return this;
  }

  replaceContent(content: AttributedString): this {
    this.guardCommitted();
    this.ops.push({ type: "replaceContent", content });
    return this;
  }

  /**
   * Apply all operations in order. Returns new content and metadata.
   * Marks the transaction as committed — cannot be applied again.
   */
  apply(content: AttributedString, metadata: BlockMetadata): TransactionResult {
    this.guardCommitted();
    this.committed = true;

    let currentContent = content;
    let currentMetadata = { ...metadata };

    for (const op of this.ops) {
      switch (op.type) {
        case "insertText":
          currentContent = currentContent.insertAt(op.offset, op.text, op.attributes);
          break;
        case "deleteRange":
          currentContent = currentContent.deleteRange(op.start, op.end);
          break;
        case "applyAttributes":
          currentContent = currentContent.applyAttributes(op.start, op.end, op.attributes);
          break;
        case "removeAttributes":
          currentContent = currentContent.removeAttributes(op.start, op.end, op.keys);
          break;
        case "setMetadata":
          currentMetadata = { ...currentMetadata, [op.key]: op.value };
          break;
        case "replaceContent":
          currentContent = op.content;
          break;
      }
    }

    return { content: currentContent, metadata: currentMetadata };
  }

  private guardCommitted(): void {
    if (this.committed) {
      throw new Error("Transaction has already been committed");
    }
  }
}
