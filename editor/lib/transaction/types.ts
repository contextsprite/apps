import type { Attributes } from "../attributed-string";
import type { BlockMetadata } from "../schema";
import type { AttributedString } from "../attributed-string";

export interface InsertTextOp {
  type: "insertText";
  offset: number;
  text: string;
  attributes?: Attributes;
}

export interface DeleteRangeOp {
  type: "deleteRange";
  start: number;
  end: number;
}

export interface ApplyAttributesOp {
  type: "applyAttributes";
  start: number;
  end: number;
  attributes: Attributes;
}

export interface RemoveAttributesOp {
  type: "removeAttributes";
  start: number;
  end: number;
  keys: string[];
}

export interface SetMetadataOp {
  type: "setMetadata";
  key: string;
  value: unknown;
}

export interface ReplaceContentOp {
  type: "replaceContent";
  content: AttributedString;
}

export type Operation =
  | InsertTextOp
  | DeleteRangeOp
  | ApplyAttributesOp
  | RemoveAttributesOp
  | SetMetadataOp
  | ReplaceContentOp;

export interface TransactionResult {
  content: AttributedString;
  metadata: BlockMetadata;
}
