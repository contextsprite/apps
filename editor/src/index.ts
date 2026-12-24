/**
 * The one global entry the desktop app loads:
 *
 *   const note = SpriteEditor.mount(element, { onSyncMessage(bytes) {…}, theme });
 *   note.receiveSyncMessage(bytes);   note.focus();   note.destroy();
 *
 * It wraps the package's Editor and AutomergeSync. Sync is bytes in and bytes
 * out: this file knows nothing about how they travel.
 */
import * as Automerge from "@automerge/automerge";
import { Editor } from "../lib/editor";
import type { AutomergeSync, AutomergeDocSchema } from "../lib/crdt";
import type { ThemeMode } from "../lib/event-bus";

export interface MountOptions {
  /** Called with every sync message this editor wants to send to its peer. */
  onSyncMessage?: (bytes: Uint8Array) => void;
  /** "light", "dark" or "system" (default). Colours come from --sprite- variables. */
  theme?: ThemeMode;
  /** A document saved earlier with save(). Without it a new empty note starts. */
  document?: Uint8Array;
}

export interface MountedEditor {
  receiveSyncMessage(bytes: Uint8Array): void;
  focus(): void;
  destroy(): void;
  /** The whole note as bytes, to store and pass back as `document`. */
  save(): Uint8Array | null;
  /** Resolves when the editor is on screen and syncing. */
  ready: Promise<void>;
}

// The script's own address, read while the script is still running.
const scriptUrl =
  (document.currentScript as HTMLScriptElement | null)?.src || document.baseURI;

let wasmReady: Promise<void> | null = null;

/** Load Automerge's WebAssembly from the file next to this script. */
function loadWasm(): Promise<void> {
  if (!wasmReady) {
    const url = new URL("automerge.wasm", scriptUrl).href;
    wasmReady = fetch(url)
      .then((response) => {
        if (!response.ok) throw new Error(`could not load ${url}`);
        return response.arrayBuffer();
      })
      .then((buffer) => Automerge.initializeWasm(new Uint8Array(buffer)));
  }
  return wasmReady;
}

/**
 * Every new note starts from the same first change (fixed author, fixed
 * time, one empty paragraph), so two devices that both start empty share a
 * root instead of each inventing one and conflicting.
 */
function seedDocument(): Uint8Array {
  const firstBlock = "00000000-0000-4000-8000-000000000001";
  let doc = Automerge.init<AutomergeDocSchema>({ actor: "00".repeat(16) });
  doc = Automerge.change(doc, { time: 0 }, (d) => {
    d.blockOrder = [firstBlock];
    d.blocks = { [firstBlock]: { type: "paragraph", text: "", metadata: {} } };
  });
  return Automerge.save(doc);
}

export function mount(element: HTMLElement, options: MountOptions = {}): MountedEditor {
  let editor: Editor | null = null;
  let sync: AutomergeSync | null = null;
  let syncState: Automerge.SyncState | null = null;
  let destroyed = false;
  let wantFocus = false;
  let sendQueued = false;
  const waiting: Uint8Array[] = [];
  const unsubscribe: Array<() => void> = [];

  /** Send whatever the peer has not seen yet. */
  function send(): void {
    if (!sync || !syncState || destroyed) return;
    // A handful of rounds is enough; the loop only guards against a runaway.
    for (let i = 0; i < 20; i++) {
      const [next, message] = sync.generateSyncMessage(syncState);
      syncState = next;
      if (!message) return;
      options.onSyncMessage?.(message);
    }
  }

  function queueSend(): void {
    if (sendQueued) return;
    sendQueued = true;
    queueMicrotask(() => {
      sendQueued = false;
      send();
    });
  }

  function receive(bytes: Uint8Array): void {
    if (!sync || !syncState || destroyed) return;
    syncState = sync.receiveSyncMessage(syncState, bytes);
    queueSend();
  }

  const ready = loadWasm().then(() => {
    if (destroyed) return;
    editor = new Editor(element, { theme: options.theme ?? "system" });
    sync = editor.enableAutomerge();
    sync.load(options.document ?? seedDocument());
    syncState = Automerge.initSyncState();

    // These run after AutomergeSync's own listeners, so the change is
    // already in the document by the time we send.
    const events = [
      "block:contentChanged",
      "block:added",
      "block:removed",
      "block:moved",
      "block:typeChanged",
    ] as const;
    for (const name of events) {
      const handler = () => {
        if (!sync?.isApplying) queueSend();
      };
      editor.bus.on(name, handler);
      unsubscribe.push(() => editor?.bus.off(name, handler));
    }

    for (const bytes of waiting.splice(0)) receive(bytes);
    queueSend();
    if (wantFocus) focus();
  });
  ready.catch((error) => {
    console.error("SpriteEditor: could not start", error);
    element.textContent = "The editor could not start.";
  });

  function focus(): void {
    if (!editor) {
      wantFocus = true;
      return;
    }
    const blocks = editor.getBlocks();
    const last = blocks[blocks.length - 1];
    if (last) editor.focusBlock(last.id, last.content.text.length);
  }

  return {
    ready,
    receiveSyncMessage(bytes: Uint8Array): void {
      if (destroyed) return;
      if (!sync) waiting.push(bytes);
      else receive(bytes);
    },
    focus,
    save: () => (sync ? sync.save() : null),
    destroy(): void {
      destroyed = true;
      for (const off of unsubscribe.splice(0)) off();
      editor?.destroy();
      editor = null;
      sync = null;
    },
  };
}
