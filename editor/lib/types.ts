import { AttributedString } from "./attributed-string";
import type { AttributedStringJSON } from "./attributed-string";
import type { BlockMetadata } from "./schema";

/** A block of content in the editor */
export interface Block {
  id: string;
  type: string;
  content: AttributedString;
  metadata: BlockMetadata;
}

/** JSON-serializable representation of a Block */
export interface BlockJSON {
  id: string;
  type: string;
  content: AttributedStringJSON;
  metadata: BlockMetadata;
}

/** Convert a Block to its JSON representation */
export function blockToJSON(block: Block): BlockJSON {
  return {
    id: block.id,
    type: block.type,
    content: block.content.toJSON(),
    metadata: { ...block.metadata },
  };
}

/** Restore a Block from its JSON representation */
export function blockFromJSON(json: BlockJSON): Block {
  return {
    id: json.id,
    type: json.type,
    content: AttributedString.fromJSON(json.content),
    metadata: { ...json.metadata },
  };
}
