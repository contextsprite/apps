import type { Block } from "../types";

export interface FoldState {
  foldedIds: string[];
}

export interface FoldCallbacks {
  onFoldChanged?: (state: FoldState) => void;
}

export class FoldManager {
  private foldedHeadingIds = new Set<string>();
  private hiddenBlockIds = new Set<string>();
  private callbacks: FoldCallbacks = {};

  setCallbacks(cb: FoldCallbacks): void {
    this.callbacks = cb;
  }

  loadState(state: FoldState | null): void {
    this.foldedHeadingIds.clear();
    if (state) {
      for (const id of state.foldedIds) this.foldedHeadingIds.add(id);
    }
  }

  getState(): FoldState {
    return { foldedIds: [...this.foldedHeadingIds] };
  }

  toggle(headingBlockId: string, allBlocks: ReadonlyArray<Block>): Set<string> {
    if (this.foldedHeadingIds.has(headingBlockId)) {
      this.foldedHeadingIds.delete(headingBlockId);
    } else {
      this.foldedHeadingIds.add(headingBlockId);
    }
    return this.recompute(allBlocks);
  }

  fold(headingBlockId: string, allBlocks: ReadonlyArray<Block>): Set<string> {
    if (this.foldedHeadingIds.has(headingBlockId)) return this.hiddenBlockIds;
    this.foldedHeadingIds.add(headingBlockId);
    return this.recompute(allBlocks);
  }

  unfold(headingBlockId: string, allBlocks: ReadonlyArray<Block>): Set<string> {
    if (!this.foldedHeadingIds.has(headingBlockId)) return this.hiddenBlockIds;
    this.foldedHeadingIds.delete(headingBlockId);
    return this.recompute(allBlocks);
  }

  foldAll(allBlocks: ReadonlyArray<Block>): Set<string> {
    for (const block of allBlocks) {
      if (block.type === "heading") this.foldedHeadingIds.add(block.id);
    }
    return this.recompute(allBlocks);
  }

  unfoldAll(allBlocks: ReadonlyArray<Block>): Set<string> {
    this.foldedHeadingIds.clear();
    return this.recompute(allBlocks);
  }

  isFolded(headingBlockId: string): boolean {
    return this.foldedHeadingIds.has(headingBlockId);
  }

  isHidden(blockId: string): boolean {
    return this.hiddenBlockIds.has(blockId);
  }

  recompute(allBlocks: ReadonlyArray<Block>): Set<string> {
    this.hiddenBlockIds = computeHiddenBlocks(this.foldedHeadingIds, allBlocks);
    for (const id of this.foldedHeadingIds) {
      if (!allBlocks.some((b) => b.id === id && b.type === "heading")) {
        this.foldedHeadingIds.delete(id);
      }
    }
    this.callbacks.onFoldChanged?.(this.getState());
    return this.hiddenBlockIds;
  }

  getHiddenBlockIds(): ReadonlySet<string> {
    return this.hiddenBlockIds;
  }

  findOwningHeading(
    blockId: string,
    allBlocks: ReadonlyArray<Block>,
  ): string | null {
    const idx = allBlocks.findIndex((b) => b.id === blockId);
    if (idx < 0) return null;
    if (allBlocks[idx].type === "heading") return blockId;
    for (let i = idx - 1; i >= 0; i--) {
      if (allBlocks[i].type === "heading") return allBlocks[i].id;
    }
    return null;
  }
}

export function getHeadingScope(
  headingBlock: Block,
  allBlocks: ReadonlyArray<Block>,
): string[] {
  const idx = allBlocks.findIndex((b) => b.id === headingBlock.id);
  if (idx < 0) return [];
  const level = (headingBlock.metadata?.level as number) ?? 1;
  const scope: string[] = [];
  for (let i = idx + 1; i < allBlocks.length; i++) {
    const block = allBlocks[i];
    if (block.type === "heading") {
      const blockLevel = (block.metadata?.level as number) ?? 1;
      if (blockLevel <= level) break;
    }
    scope.push(block.id);
  }
  return scope;
}

export function computeHiddenBlocks(
  foldedHeadingIds: Set<string>,
  allBlocks: ReadonlyArray<Block>,
): Set<string> {
  const hidden = new Set<string>();
  for (const block of allBlocks) {
    if (block.type !== "heading") continue;
    if (!foldedHeadingIds.has(block.id)) continue;
    if (hidden.has(block.id)) continue;
    const scope = getHeadingScope(block, allBlocks);
    for (const id of scope) hidden.add(id);
  }
  return hidden;
}
