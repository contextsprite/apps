/**
 * AutomergeSync — bridges an Automerge CRDT document with a BLX Editor.
 *
 * Maintains a parallel Automerge document that mirrors the editor's block
 * model. Local edits are translated into Automerge mutations (splice for
 * text, mark/unmark for rich-text attributes, object changes for metadata).
 * Remote Automerge changes are applied back to the editor.
 *
 * ## Automerge document schema
 *
 * ```
 * {
 *   blockOrder: string[],              // ordered block IDs
 *   blocks: {
 *     [blockId]: {
 *       type: string,
 *       text: string,                  // Automerge collaborative text
 *       metadata: Record<string, any>,
 *     }
 *   }
 * }
 * ```
 *
 * Rich-text attributes (bold, italic, etc.) are stored as Automerge marks
 * on the `text` field of each block.
 */

import * as Automerge from "@automerge/automerge";
import type { EventBus } from "../event-bus";
import type { EditorEventMap } from "../event-bus";
import type { Block } from "../types";
import { AttributedString } from "../attributed-string";
import type { Attributes, Span } from "../attributed-string";

// ── Automerge document schema ──────────────────────────────────────

export interface AutomergeBlockData {
  type: string;
  text: string;
  metadata: Record<string, unknown>;
}

export interface AutomergeDocSchema {
  /** Ordered list of block IDs (determines document order) */
  blockOrder: string[];
  /** Map of blockId → block data */
  blocks: Record<string, AutomergeBlockData>;
}

// ── Attribute keys we track as Automerge marks ─────────────────────

/**
 * Attribute keys that are stored as Automerge marks on the text.
 * These correspond to inline formatting in AttributedString.
 */
const MARK_ATTRIBUTES = new Set([
  "bold",
  "italic",
  "underline",
  "strikethrough",
  "code",
  "link",
  "backgroundColor",
  "blockRef",
]);

// ── AutomergeSync class ────────────────────────────────────────────

export interface AutomergeSyncOptions {
  /** Optional hex actor ID for this peer (auto-generated if omitted) */
  actorId?: string;
}

export class AutomergeSync {
  private doc: Automerge.Doc<AutomergeDocSchema>;
  /** When true, editor events are ignored (we're applying remote changes) */
  private _applying = false;
  /**
   * Cache of per-block span attribute signatures. Used to detect whether
   * formatting changed on a keystroke so we can skip the expensive
   * unmark-all / re-mark-all cycle when only text was inserted/deleted.
   */
  private _spanSigCache = new Map<string, string>();

  // Editor access
  private _getBlocks: () => ReadonlyArray<Block>;
  private _getBlock: (id: string) => Block | undefined;
  private _addBlock: (block: Block, index?: number) => Block;
  private _removeBlock: (id: string) => boolean;
  private _moveBlock: (id: string, toIndex: number) => boolean;
  private _updateBlockContent: (
    blockId: string,
    content: AttributedString,
    metadata?: Record<string, unknown>,
    blockType?: string,
  ) => void;
  private _replaceAllBlocks: ((blocks: Block[]) => void) | null;
  private _bus: EventBus<EditorEventMap>;

  // Event unsubscribe functions
  private _unsubs: Array<() => void> = [];

  /** Called after remote changes have been applied to the editor */
  onRemoteApplied?: () => void;

  constructor(
    editorApi: {
      getBlocks: () => ReadonlyArray<Block>;
      getBlock: (id: string) => Block | undefined;
      addBlock: (block: Block, index?: number) => Block;
      removeBlock: (id: string) => boolean;
      moveBlock: (id: string, toIndex: number) => boolean;
      updateBlockContent: (
        blockId: string,
        content: AttributedString,
        metadata?: Record<string, unknown>,
        blockType?: string,
      ) => void;
      replaceAllBlocks?: (blocks: Block[]) => void;
      bus: EventBus<EditorEventMap>;
    },
    options?: AutomergeSyncOptions,
  ) {
    this._getBlocks = editorApi.getBlocks;
    this._getBlock = editorApi.getBlock;
    this._addBlock = editorApi.addBlock;
    this._removeBlock = editorApi.removeBlock;
    this._moveBlock = editorApi.moveBlock;
    this._updateBlockContent = editorApi.updateBlockContent;
    this._replaceAllBlocks = editorApi.replaceAllBlocks ?? null;
    this._bus = editorApi.bus;

    // Initialize Automerge document
    this.doc = options?.actorId
      ? Automerge.init<AutomergeDocSchema>(options.actorId)
      : Automerge.init<AutomergeDocSchema>();

    // Populate from current editor state
    this.initFromEditor();

    // Listen for local editor changes
    this.setupListeners();
  }

  // ── Public API ────────────────────────────────────────────────────

  /** Get the underlying Automerge document (read-only view) */
  getDoc(): Automerge.Doc<AutomergeDocSchema> {
    return this.doc;
  }

  /** Get the actor ID of this Automerge instance */
  getActorId(): string {
    return Automerge.getActorId(this.doc);
  }

  /** Save the document to a binary blob for persistence */
  save(): Uint8Array {
    return Automerge.save(this.doc);
  }

  /** Load a document from a previously saved binary blob */
  load(data: Uint8Array, actorId?: string): void {
    this.doc = actorId
      ? Automerge.load<AutomergeDocSchema>(data, actorId)
      : Automerge.load<AutomergeDocSchema>(data);
    this.applyDocToEditor();
  }

  /**
   * Merge another Automerge document into this one. Useful for
   * initial sync when peers exchange full document state.
   */
  merge(otherDoc: Automerge.Doc<AutomergeDocSchema>): void {
    const oldDoc = this.doc;
    this.doc = Automerge.merge(this.doc, otherDoc);
    this.diffAndApply(oldDoc, this.doc);
  }

  /**
   * Generate a sync message to send to a remote peer.
   * Returns [updatedSyncState, message] where message may be null
   * if there's nothing new to send.
   */
  generateSyncMessage(
    syncState: Automerge.SyncState,
  ): [Automerge.SyncState, Uint8Array | null] {
    const [newState, msg] = Automerge.generateSyncMessage(this.doc, syncState);
    return [newState, msg ?? null];
  }

  /**
   * Receive a sync message from a remote peer.
   * Applies remote changes to both the Automerge doc and the editor.
   * Returns the updated sync state.
   */
  receiveSyncMessage(
    syncState: Automerge.SyncState,
    message: Uint8Array,
  ): Automerge.SyncState {
    const oldDoc = this.doc;
    const [newDoc, newState] = Automerge.receiveSyncMessage(
      this.doc,
      syncState,
      message,
    );

    this.doc = newDoc;
    this.diffAndApply(oldDoc, newDoc);
    return newState;
  }

  /**
   * Apply raw Automerge changes (from `getChanges` / `getAllChanges`).
   * Useful for replaying history or applying batched changes.
   */
  applyChanges(changes: Uint8Array[]): void {
    const oldDoc = this.doc;
    const [newDoc] = Automerge.applyChanges(this.doc, changes);
    this.doc = newDoc;
    this.diffAndApply(oldDoc, newDoc);
  }

  /** Get all changes since the document was created */
  getAllChanges(): Uint8Array[] {
    return Automerge.getAllChanges(this.doc);
  }

  /** Get changes since a set of heads */
  getChanges(heads: Automerge.Heads): Uint8Array[] {
    const sinceDoc = Automerge.view(this.doc, heads);
    return Automerge.getChanges(sinceDoc, this.doc);
  }

  /** Get the current document heads (for change tracking) */
  getHeads(): Automerge.Heads {
    return Automerge.getHeads(this.doc);
  }

  /** Create a new sync state for a peer connection */
  static initSyncState(): Automerge.SyncState {
    return Automerge.initSyncState();
  }

  /** Fork a copy of the document (for testing / branching) */
  fork(): Automerge.Doc<AutomergeDocSchema> {
    return Automerge.clone(this.doc);
  }

  /** Clean up event listeners */
  destroy(): void {
    for (const unsub of this._unsubs) unsub();
    this._unsubs = [];
    this._spanSigCache.clear();
  }

  /** Whether we are currently applying remote changes (suppressing local events) */
  get isApplying(): boolean {
    return this._applying;
  }

  // ── Initialization ────────────────────────────────────────────────

  /** Populate the Automerge doc from the current editor state */
  private initFromEditor(): void {
    const blocks = this._getBlocks();
    // Skip initialization for empty editors so that applying remote changes
    // doesn't conflict with an independent root-level assignment.
    if (blocks.length === 0) return;

    this.doc = Automerge.change(this.doc, (d) => {
      d.blockOrder = [];
      d.blocks = {};
      for (const block of blocks) {
        d.blockOrder.push(block.id);
        d.blocks[block.id] = {
          type: block.type,
          text: "",
          metadata: stripUndefined(block.metadata),
        };
        // Use splice to insert text as collaborative text
        const text = block.content.text;
        if (text.length > 0) {
          Automerge.splice(d, ["blocks", block.id, "text"], 0, 0, text);
        }
        // Apply marks for rich-text attributes
        this.applyMarksFromSpans(d, block.id, block.content.spans);
        // Cache span signature for formatting-change detection
        this._spanSigCache.set(block.id, spanSignature(block.content.spans));
      }
    });
  }

  // ── Local change listeners ────────────────────────────────────────

  /** Listen to editor events and mirror changes to the Automerge doc */
  private setupListeners(): void {
    const onContentChanged = ({
      blockId,
      content,
      metadata,
    }: {
      blockId: string;
      content: AttributedString;
      metadata?: Record<string, unknown>;
    }) => {
      if (this._applying) return;
      this.handleContentChanged(blockId, content, metadata);
    };

    const onBlockAdded = ({
      blockId,
      index,
    }: {
      blockId: string;
      index: number;
    }) => {
      if (this._applying) return;
      const block = this._getBlock(blockId);
      if (!block) return;
      this.handleBlockAdded(block, index);
    };

    const onBlockRemoved = ({ blockId }: { blockId: string }) => {
      if (this._applying) return;
      this.handleBlockRemoved(blockId);
    };

    const onBlockMoved = ({
      blockId,
      toIndex,
    }: {
      blockId: string;
      fromIndex: number;
      toIndex: number;
    }) => {
      if (this._applying) return;
      this.handleBlockMoved(blockId, toIndex);
    };

    const onBlockTypeChanged = ({
      blockId,
      newType,
    }: {
      blockId: string;
      oldType: string;
      newType: string;
    }) => {
      if (this._applying) return;
      this.handleBlockTypeChanged(blockId, newType);
    };

    this._bus.on("block:contentChanged", onContentChanged);
    this._bus.on("block:added", onBlockAdded);
    this._bus.on("block:removed", onBlockRemoved);
    this._bus.on("block:moved", onBlockMoved);
    this._bus.on("block:typeChanged", onBlockTypeChanged);

    this._unsubs.push(
      () => this._bus.off("block:contentChanged", onContentChanged),
      () => this._bus.off("block:added", onBlockAdded),
      () => this._bus.off("block:removed", onBlockRemoved),
      () => this._bus.off("block:moved", onBlockMoved),
      () => this._bus.off("block:typeChanged", onBlockTypeChanged),
    );
  }

  // ── Local change → Automerge mutation ─────────────────────────────

  private handleContentChanged(
    blockId: string,
    content: AttributedString,
    metadata?: Record<string, unknown>,
  ): void {
    const oldText = this.doc.blocks?.[blockId]?.text ?? "";
    const newText = content.text;

    // Detect whether formatting changed by comparing span attribute
    // signatures. For plain text edits (typing, deleting) within an
    // existing formatting span, Automerge's splice already handles mark
    // expansion/contraction — we can skip the expensive clear-all /
    // re-apply-all mark cycle entirely.
    const newSig = spanSignature(content.spans);
    const oldSig = this._spanSigCache.get(blockId);
    const formattingChanged = newSig !== oldSig;
    this._spanSigCache.set(blockId, newSig);

    this.doc = Automerge.change(this.doc, (d) => {
      if (!d.blocks[blockId]) return;

      // Diff the text and apply minimal splice operations
      const diff = diffText(oldText, newText);
      if (diff.del > 0 || diff.ins.length > 0) {
        Automerge.splice(
          d,
          ["blocks", blockId, "text"],
          diff.pos,
          diff.del,
          diff.ins,
        );
      }

      // Only re-apply marks when formatting actually changed.
      // This eliminates 4-10 WASM boundary crossings per keystroke
      // for the common case of typing within a span.
      if (formattingChanged) {
        const currentMarks = Automerge.marks(this.doc, ["blocks", blockId, "text"]);
        for (const mark of currentMarks) {
          try {
            Automerge.unmark(
              d,
              ["blocks", blockId, "text"],
              { start: mark.start, end: mark.end, expand: "none" },
              mark.name,
            );
          } catch {
            // Ignore errors from unmark on ranges that no longer exist
          }
        }
        this.applyMarksFromSpans(d, blockId, content.spans);
      }

      // Update metadata — incremental key-by-key updates on the existing
      // Automerge map.  Full replacement (`d.blocks[blockId].metadata = x`)
      // creates a NEW map object, which means any concurrent modifications
      // by another peer (e.g. a task status hint) target the OLD map
      // and are silently lost when the sync merges.  Incremental updates
      // keep the same map identity so CRDT merge works correctly.
      if (metadata) {
        const stripped = stripUndefined(metadata);
        const existing = d.blocks[blockId].metadata as Record<string, unknown> | undefined;

        if (!existing) {
          // No metadata map yet — create from scratch
          d.blocks[blockId].metadata = stripped;
        } else {
          // Add / update keys
          for (const key of Object.keys(stripped)) {
            existing[key] = stripped[key];
          }
          // Remove keys no longer present
          for (const key of Object.keys(existing)) {
            if (!(key in stripped)) {
              delete existing[key];
            }
          }
        }
      }
    });
  }

  private handleBlockAdded(block: Block, index: number): void {
    this.doc = Automerge.change(this.doc, (d) => {
      // Lazily create base structure (may be absent if editor was empty at init)
      if (!d.blockOrder) d.blockOrder = [];
      if (!d.blocks) d.blocks = {};
      // Insert block ID at the correct position (use proxied splice for arrays)
      d.blockOrder.splice(index, 0, block.id);

      // Create block data
      d.blocks[block.id] = {
        type: block.type,
        text: "",
        metadata: stripUndefined(block.metadata),
      };

      // Insert text using Automerge.splice (for collaborative text)
      const text = block.content.text;
      if (text.length > 0) {
        Automerge.splice(d, ["blocks", block.id, "text"], 0, 0, text);
      }

      // Apply marks
      this.applyMarksFromSpans(d, block.id, block.content.spans);
    });
    // Cache span signature for formatting-change detection
    this._spanSigCache.set(block.id, spanSignature(block.content.spans));
  }

  private handleBlockRemoved(blockId: string): void {
    this.doc = Automerge.change(this.doc, (d) => {
      // Remove from blockOrder (use proxied splice for arrays)
      const idx = d.blockOrder.indexOf(blockId);
      if (idx >= 0) {
        d.blockOrder.splice(idx, 1);
      }
      // Remove block data
      delete d.blocks[blockId];
    });
    this._spanSigCache.delete(blockId);
  }

  private handleBlockMoved(blockId: string, toIndex: number): void {
    this.doc = Automerge.change(this.doc, (d) => {
      const fromIdx = d.blockOrder.indexOf(blockId);
      if (fromIdx < 0) return;
      // Use proxied splice for array operations
      d.blockOrder.splice(fromIdx, 1);
      d.blockOrder.splice(toIndex, 0, blockId);
    });
  }

  private handleBlockTypeChanged(blockId: string, newType: string): void {
    this.doc = Automerge.change(this.doc, (d) => {
      if (d.blocks[blockId]) {
        d.blocks[blockId].type = newType;
      }
    });
    // Invalidate cached span signature — the new block type may render
    // the same spans differently, so the next content change must
    // re-evaluate whether marks need updating.
    this._spanSigCache.delete(blockId);
  }

  // ── Remote change → Editor update ─────────────────────────────────

  /**
   * Diff two Automerge document versions and apply the differences
   * to the editor. This is called after receiving remote changes.
   */
  private diffAndApply(
    oldDoc: Automerge.Doc<AutomergeDocSchema>,
    newDoc: Automerge.Doc<AutomergeDocSchema>,
  ): void {
    this._applying = true;
    try {
      // Coerce blockOrder entries to plain strings — Automerge Rust writes
      // Scalar strings that JS 3.x surfaces as ImmutableString proxy objects
      // which fail === comparison and Map key lookups.
      const oldOrder = (oldDoc.blockOrder ?? []).map(String);
      const newOrder = (newDoc.blockOrder ?? []).map(String);
      const oldBlocks = oldDoc.blocks ?? {};
      const newBlocks = newDoc.blocks ?? {};

      // Find removed blocks
      const newOrderSet = new Set(newOrder);
      for (const id of oldOrder) {
        if (!newOrderSet.has(id)) {
          this._removeBlock(id);
        }
      }

      // Find added blocks and update existing ones
      const oldOrderSet = new Set(oldOrder);
      for (let i = 0; i < newOrder.length; i++) {
        const blockId = newOrder[i];
        const newData = newBlocks[blockId];
        if (!newData) continue;

        // Coerce type to plain string (see blockOrder comment above)
        const blockType = String(newData.type);

        if (!oldOrderSet.has(blockId)) {
          // New block — add it
          const content = this.blockDataToAttributedString(newDoc, blockId);
          this._addBlock(
            {
              id: blockId,
              type: blockType,
              content,
              metadata: { ...(newData.metadata as Record<string, unknown>) },
            },
            i,
          );
        } else {
          // Existing block — check for content/metadata/type changes
          const oldData = oldBlocks[blockId];
          if (!oldData) continue;

          const textChanged = oldData.text !== newData.text;
          const typeChanged = String(oldData.type) !== blockType;
          const oldMeta = oldData.metadata as Record<string, unknown>;
          const newMeta = newData.metadata as Record<string, unknown>;
          const metadataChanged = !metadataEqual(oldMeta, newMeta);

          // Check if marks changed (only when text didn't change,
          // since text changes already require a content rebuild).
          // Fetch marks once and reuse for blockDataToAttributedString.
          let marksChanged = false;
          let newMarks: Array<{ name: string; value: unknown; start: number; end: number }> | undefined;
          if (!textChanged) {
            const oldMarks = Automerge.marks(oldDoc, ["blocks", blockId, "text"]);
            newMarks = Automerge.marks(newDoc, ["blocks", blockId, "text"]);
            marksChanged = oldMarks.length !== newMarks.length ||
              oldMarks.some((m, i) =>
                m.name !== newMarks![i].name ||
                m.start !== newMarks![i].start ||
                m.end !== newMarks![i].end ||
                m.value !== newMarks![i].value,
              );
          }

          if (textChanged || marksChanged || metadataChanged || typeChanged) {
            // Fetch new marks once (reuse if already fetched above)
            if (!newMarks) {
              try {
                newMarks = Automerge.marks(newDoc, ["blocks", blockId, "text"]);
              } catch {
                newMarks = [];
              }
            }
            // Pass cached marks to avoid a redundant WASM call
            const content = this.blockDataToAttributedString(newDoc, blockId, newMarks);
            this._updateBlockContent(
              blockId,
              content,
              { ...(newData.metadata as Record<string, unknown>) },
              typeChanged ? blockType : undefined,
            );
            // Update span signature cache
            this._spanSigCache.set(blockId, spanSignature(content.spans));
          }
        }
      }

      // Handle block reordering
      // Check if block order changed (after adds/removes).
      // IMPORTANT: refresh the current order after each move because
      // _moveBlock() mutates the editor's block list in place.
      for (let i = 0; i < newOrder.length; i++) {
        const currentOrder = this._getBlocks().map((b) => b.id);
        if (currentOrder[i] !== newOrder[i]) {
          this._moveBlock(newOrder[i], i);
        }
      }
    } finally {
      this._applying = false;
    }
    this.onRemoteApplied?.();
  }

  /**
   * Full replace: apply the entire Automerge doc to the editor.
   * Used after `load()`.
   */
  private applyDocToEditor(): void {
    this._applying = true;
    try {
      // Build block array from Automerge doc
      // Coerce IDs and types to plain strings (Rust Scalar → JS ImmutableString)
      const order = this.doc.blockOrder ?? [];
      const blocks: Block[] = [];
      for (const rawId of order) {
        const blockId = String(rawId);
        const data = this.doc.blocks?.[blockId];
        if (!data) continue;
        const content = this.blockDataToAttributedString(this.doc, blockId);
        blocks.push({
          id: blockId,
          type: String(data.type),
          content,
          metadata: { ...(data.metadata as Record<string, unknown>) },
        });
      }

      if (this._replaceAllBlocks) {
        // Fast path: bulk replace avoids per-block event/DOM overhead
        this._replaceAllBlocks(blocks);
      } else {
        // Fallback: remove-then-add one by one
        const existing = this._getBlocks();
        for (const block of existing) {
          this._removeBlock(block.id);
        }
        for (let i = 0; i < blocks.length; i++) {
          this._addBlock(blocks[i], i);
        }
      }
    } finally {
      this._applying = false;
    }
  }

  // ── AttributedString ↔ Automerge marks conversion ────────────────

  /**
   * Apply Automerge marks from AttributedString spans.
   * Must be called inside an `Automerge.change()` callback.
   */
  private applyMarksFromSpans(
    d: Automerge.Doc<AutomergeDocSchema>,
    blockId: string,
    spans: ReadonlyArray<Span>,
  ): void {
    let offset = 0;
    for (const span of spans) {
      const end = offset + span.text.length;
      for (const [key, value] of Object.entries(span.attributes)) {
        if (MARK_ATTRIBUTES.has(key)) {
          try {
            Automerge.mark(
              d,
              ["blocks", blockId, "text"],
              { start: offset, end, expand: "after" },
              key,
              value,
            );
          } catch {
            // Ignore mark errors on empty/invalid ranges
          }
        }
      }
      offset = end;
    }
  }

  /**
   * Convert an Automerge block's text + marks back to an AttributedString.
   *
   * Uses an efficient O(M log M) interval sweep (M = mark count) rather
   * than the previous O(M × N) per-character approach (N = text length).
   */
  private blockDataToAttributedString(
    doc: Automerge.Doc<AutomergeDocSchema>,
    blockId: string,
    cachedMarks?: ReadonlyArray<{ name: string; value: unknown; start: number; end: number }>,
  ): AttributedString {
    const data = doc.blocks?.[blockId];
    if (!data) return AttributedString.empty();

    const text = data.text ?? "";
    if (text.length === 0) return AttributedString.empty();

    // Reuse cached marks if provided (avoids redundant WASM call)
    let marks: ReadonlyArray<{
      name: string;
      value: unknown;
      start: number;
      end: number;
    }>;
    if (cachedMarks) {
      marks = cachedMarks;
    } else {
      try {
        marks = Automerge.marks(doc, ["blocks", blockId, "text"]);
      } catch {
        marks = [];
      }
    }

    if (marks.length === 0) {
      return AttributedString.fromPlain(text);
    }

    // Collect all unique boundary positions from marks, then sweep
    // through them to build spans. This is O(M log M) instead of O(M × N).
    const boundarySet = new Set<number>();
    boundarySet.add(0);
    boundarySet.add(text.length);
    for (const mark of marks) {
      if (mark.start > 0 && mark.start < text.length) boundarySet.add(mark.start);
      if (mark.end > 0 && mark.end < text.length) boundarySet.add(mark.end);
    }
    const boundaries = Array.from(boundarySet).sort((a, b) => a - b);

    // For each interval between boundaries, collect active marks
    const spans: Span[] = [];
    for (let i = 0; i < boundaries.length - 1; i++) {
      const start = boundaries[i];
      const end = boundaries[i + 1];
      const attrs: Attributes = {};
      for (const mark of marks) {
        if (mark.start <= start && mark.end >= end) {
          attrs[mark.name] = mark.value as string | number | boolean;
        }
      }
      spans.push({ text: text.slice(start, end), attributes: attrs });
    }

    // Merge adjacent spans with identical attributes
    const merged: Span[] = [];
    for (const span of spans) {
      const last = merged[merged.length - 1];
      if (last && attrsEqual(last.attributes, span.attributes)) {
        merged[merged.length - 1] = {
          text: last.text + span.text,
          attributes: last.attributes,
        };
      } else {
        merged.push(span);
      }
    }

    return AttributedString.fromSpans(merged);
  }
}

// ── Helpers ─────────────────────────────────────────────────────────

/** Simple text diff: find minimal insert/delete to go from `before` to `after` */
export function diffText(
  before: string,
  after: string,
): { pos: number; del: number; ins: string } {
  // Find common prefix
  let prefixLen = 0;
  const minLen = Math.min(before.length, after.length);
  while (prefixLen < minLen && before[prefixLen] === after[prefixLen]) {
    prefixLen++;
  }

  // Find common suffix (from the remaining parts)
  let suffixLen = 0;
  const maxSuffix = Math.min(
    before.length - prefixLen,
    after.length - prefixLen,
  );
  while (
    suffixLen < maxSuffix &&
    before[before.length - 1 - suffixLen] === after[after.length - 1 - suffixLen]
  ) {
    suffixLen++;
  }

  return {
    pos: prefixLen,
    del: before.length - prefixLen - suffixLen,
    ins: after.slice(prefixLen, after.length - suffixLen),
  };
}

function attrsEqual(a: Attributes, b: Attributes): boolean {
  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  if (keysA.length !== keysB.length) return false;
  for (const k of keysA) {
    if (a[k] !== b[k]) return false;
  }
  return true;
}

/**
 * Compute a signature string that represents the *formatting structure* of
 * the spans (the attribute keys/values per span, in order) but NOT the text.
 * Two spans lists with the same formatting structure but different text
 * produce the same signature, which lets us detect formatting-only changes.
 */
function spanSignature(spans: ReadonlyArray<Span>): string {
  // Fast path: no formatting at all
  if (spans.length <= 1 && (spans.length === 0 || Object.keys(spans[0].attributes).length === 0)) {
    return "";
  }
  let sig = "";
  for (const span of spans) {
    const keys = Object.keys(span.attributes);
    if (keys.length === 0) {
      sig += `${span.text.length};`;
    } else {
      keys.sort();
      sig += `${span.text.length}:`;
      for (const k of keys) {
        sig += `${k}=${span.attributes[k]},`;
      }
      sig += ";";
    }
  }
  return sig;
}

/**
 * Strip `undefined` values from a metadata object. Automerge rejects
 * `undefined` — editors signal property removal by setting the value to
 * `undefined`, but we must omit those keys entirely when writing to the CRDT.
 *
 * Also flattens `AttributedString` instances to plain `Span[]` arrays,
 * since Automerge can only store plain data (not class instances).
 */
function stripUndefined(obj: Record<string, unknown>): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const key in obj) {
    const val = obj[key];
    if (val !== undefined) {
      result[key] = flattenValue(val);
    }
  }
  return result;
}

/**
 * Recursively deep-clone metadata values for Automerge storage.
 * - Converts AttributedString instances to plain Span[] arrays
 * - Deep-clones objects to break Automerge proxy references
 *   (proxies from previous reads can't be assigned back)
 */
function flattenValue(val: unknown): unknown {
  if (val == null || typeof val === "string" || typeof val === "number" || typeof val === "boolean") {
    return val;
  }
  // Automerge ImmutableString — extract the plain string before the generic object handler.
  // ImmutableString has a .val string property; treating it as a plain object would serialize it
  // as { val: "..." } which creates a nested map in Automerge instead of a scalar string.
  if (Automerge.isImmutableString(val as object)) {
    return String(val);
  }
  if (val instanceof AttributedString) {
    return val.isEmpty() ? [] : val.spans.map(s => ({
      text: s.text,
      attributes: { ...s.attributes },
    }));
  }
  if (Array.isArray(val)) {
    return val.map(flattenValue);
  }
  if (typeof val === "object") {
    const result: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      result[k] = flattenValue(v);
    }
    return result;
  }
  return val;
}

/**
 * Deep equality check for metadata objects. Handles nested objects and arrays
 * (e.g., table `cells` metadata) that shallow `!==` would always flag as changed.
 */
function metadataEqual(
  a: Record<string, unknown> | null | undefined,
  b: Record<string, unknown> | null | undefined,
): boolean {
  if (!a && !b) return true;
  if (!a || !b) return false;
  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  if (keysA.length !== keysB.length) return false;
  for (const k of keysA) {
    if (!deepEqual(a[k], b[k])) return false;
  }
  return true;
}

function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) {
    const arrB = b as unknown[];
    if (a.length !== arrB.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (!deepEqual(a[i], arrB[i])) return false;
    }
    return true;
  }
  const objA = a as Record<string, unknown>;
  const objB = b as Record<string, unknown>;
  const keysA = Object.keys(objA);
  const keysB = Object.keys(objB);
  if (keysA.length !== keysB.length) return false;
  for (const k of keysA) {
    if (!deepEqual(objA[k], objB[k])) return false;
  }
  return true;
}
