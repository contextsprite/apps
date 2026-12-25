/**
 * The second entry: the editor on a host that owns the note document.
 *
 *   const note = SpriteEditor.mountBound(element, host, { theme });
 *   await note.ready;   note.focus();   note.destroy();
 *
 * Nothing here loads Automerge or any WebAssembly. See editor/BINDING.md.
 */
import { Editor } from "../../lib/editor";
import type { ThemeMode } from "../../lib/event-bus";
import { NoteBinding } from "./binding";
import type { BindingFailure, BindingTimings, EditorPort } from "./binding";

export type { BindingFailure } from "./binding";
// The page moves batches past its own edits with the same rule the binding uses.
export { cross, nonEmpty } from "./moves";
import type { NoteHost } from "./types";

export type { NoteHost, NoteBlock, Edit, Mark, Place, BlockKind } from "./types";

export interface BoundOptions {
  theme?: ThemeMode;
}

export interface BoundEditor {
  ready: Promise<void>;
  focus(): void;
  destroy(): void;
  /** Both ends of a selection that is not a bare caret. */
  selection(): { anchor: { block: string; offset: number }; focus: { block: string; offset: number } } | null;
  /** Where the caret is, for tests and the demo page. */
  caret(): { block: string; offset: number } | null;
  /** Put the caret in a block at an offset. */
  setCaret(block: string, offset: number): void;
  /** How long passing changes took, in milliseconds. */
  timings: BindingTimings;
  /** The refused edit the editor has not recovered from yet, if any. */
  failure(): BindingFailure | null;
  /**
   * Told when the host refuses an edit (the editor stops sending and reads the
   * note again), and told null once it has. Returns "stop listening".
   */
  onFailure(listener: (failure: BindingFailure | null) => void): () => void;
  /** Read the note from the host again, after a failed attempt to recover. */
  resync(): Promise<void>;
}

/**
 * The editor as the binding sees it. Two things are not public on the Editor
 * class yet (the focused block and its caret offset); they are read here and
 * nowhere else.
 */
export function portFor(editor: Editor): EditorPort {
  const inner = editor as unknown as {
    getFocusedBlockId(): string | null;
    controllerMap: Map<string, { getCursorOffset(): number | null; contentEditable: HTMLElement | null }>;
    _suppressHistory: boolean;
  };
  const quietly = <T>(run: () => T): T => {
    const before = inner._suppressHistory;
    inner._suppressHistory = true;
    try {
      return run();
    } finally {
      inner._suppressHistory = before;
    }
  };
  // Where a place in the page is, in a block's text.
  const pointAt = (node: Node | null, offset: number): { block: string; offset: number } | null => {
    if (!node) return null;
    for (const [block, controller] of inner.controllerMap) {
      const text = controller.contentEditable;
      if (!text || !text.contains(node)) continue;
      const before = document.createRange();
      before.selectNodeContents(text);
      before.setEnd(node, offset);
      return { block, offset: before.toString().length };
    }
    return null;
  };
  // Where a place in a block's text is, in the page.
  const placeOf = (block: string, offset: number): { node: Node; offset: number } | null => {
    const text = inner.controllerMap.get(block)?.contentEditable;
    if (!text) return null;
    const walker = document.createTreeWalker(text, NodeFilter.SHOW_TEXT);
    let left = offset;
    let last: Node | null = null;
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const length = node.textContent?.length ?? 0;
      if (left <= length) return { node, offset: left };
      left -= length;
      last = node;
    }
    return last ? { node: last, offset: last.textContent?.length ?? 0 } : { node: text, offset: 0 };
  };
  return {
    getSelection: () => {
      const selection = window.getSelection();
      if (!selection || selection.rangeCount === 0 || selection.isCollapsed) return null;
      const anchor = pointAt(selection.anchorNode, selection.anchorOffset);
      const focus = pointAt(selection.focusNode, selection.focusOffset);
      return anchor && focus ? { anchor, focus } : null;
    },
    setSelection: (anchor, focus) => {
      const from = placeOf(anchor.block, anchor.offset);
      const to = placeOf(focus.block, focus.offset);
      const selection = window.getSelection();
      if (!from || !to || !selection) return editor.focusBlock(focus.block, focus.offset);
      selection.setBaseAndExtent(from.node, from.offset, to.node, to.offset);
    },
    getBlocks: () => editor.getBlocks(),
    getBlock: (id) => editor.getBlock(id),
    // Another writer's change must not land in the person's undo history.
    addBlock: (block, index) => quietly(() => editor.addBlock(block, index)),
    removeBlock: (id) => quietly(() => editor.removeBlock(id)),
    moveBlock: (id, toIndex) => quietly(() => editor.moveBlock(id, toIndex)),
    updateBlockContent: (id, content, metadata, type) => editor.updateBlockContent(id, content, metadata, type),
    replaceAllBlocks: (blocks) => editor.replaceAllBlocks(blocks),
    getCaret: () => {
      const block = inner.getFocusedBlockId();
      if (!block) return null;
      const offset = inner.controllerMap.get(block)?.getCursorOffset();
      return offset == null ? null : { block, offset };
    },
    setCaret: (block, offset) => editor.focusBlock(block, offset),
    bus: editor.bus,
  };
}

export function mountBound(element: HTMLElement, host: NoteHost, options: BoundOptions = {}): BoundEditor {
  let destroyed = false;
  const editor = new Editor(element, { theme: options.theme ?? "system" });
  const port = portFor(editor);
  const binding = new NoteBinding(port, host);
  binding.watchComposition(element);
  const ready = binding.start();
  ready.catch((error) => {
    console.error("SpriteEditor: could not open the note", error);
    element.textContent = "The note could not be opened.";
  });

  return {
    ready,
    timings: binding.timings,
    failure: () => binding.failure(),
    onFailure: (listener) => binding.onFailure(listener),
    resync: () => binding.resync(),
    selection: () => port.getSelection?.() ?? null,
    caret: () => port.getCaret(),
    setCaret: (block, offset) => port.setCaret(block, offset),
    focus(): void {
      const blocks = editor.getBlocks();
      const last = blocks[blocks.length - 1];
      if (last) editor.focusBlock(last.id, last.content.text.length);
    },
    destroy(): void {
      if (destroyed) return;
      destroyed = true;
      binding.stop();
      editor.destroy();
    },
  };
}
