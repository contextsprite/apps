import type { Block, BlockJSON } from "./types";
import { blockToJSON, blockFromJSON } from "./types";
import { AttributedString } from "./attributed-string";
import type { Attributes, Span } from "./attributed-string";
import { EventBus } from "./event-bus";
import type { EditorEventMap, ThemeMode } from "./event-bus";
import { SchemaRegistry } from "./schema";
import type { BlockTypePlugin, BlockMetadata } from "./schema";
import { BlockController } from "./block";
import { Transaction } from "./transaction";
import type { TransactionResult } from "./transaction";
import { registerDefaultPlugins, setUrlResolver, setBlockRefRenderCallback, resolveUrl } from "./plugins";
import { blocksToMarkdown } from "./markdown";
import { generateId } from "./util/id";
import type { MultiBlockSelection } from "./selection/types";
import { SlashMenu, SLASH_MENU_ITEMS } from "./slash-menu";
import type { SlashMenuItem } from "./slash-menu";
import { AutoCompleteMenu } from "./autocomplete";
import type { AutoCompleteEntry, AutoCompleteProvider } from "./autocomplete";
import { EmojiPicker, searchEmoji } from "./emoji-picker";
import { DatePicker } from "./date-picker";
import type { DateSuggestion, DateRole, Recurrence } from "./date-picker";
import { DragHandle } from "./drag-handle";
import { InlineToolbar } from "./inline-toolbar";
import { LinkPopover } from "./inline-toolbar/link-popover";
import { HighlightPicker } from "./inline-toolbar/highlight-picker";
import type { ToolbarButton, ToolbarActionContext } from "./inline-toolbar";
import { BlockActionMenu } from "./block-action-menu";
import type { BlockActionMenuEntry } from "./block-action-menu";
import { DEFAULT_KEYBINDINGS, eventToDescriptor, KeySequencer } from "./keybindings";
import type { KeybindingMap } from "./keybindings";
import { SearchEngine } from "./search/search-engine";
import { SearchUI } from "./search/search-ui";
import type { SearchMatch, SearchOptions } from "./search/search-engine";
import { parseYouTubeUrl } from "./plugins/youtube";
import { openExcalidrawModal } from "./plugins/excalidraw";
import { storeFileAsBlob } from "./blob-store";
import { UndoManager } from "./undo/undo-manager";
import { JumpList } from "./undo/jump-list";
import type { CursorState, UndoAction, BlockSnapshot } from "./undo/types";
import { BlockViewport } from "./viewport";
import type { BlockViewportOptions } from "./viewport";
import { CrdtLog } from "./crdt/crdt-log";
import { ReplayUI } from "./crdt/replay-ui";
import { renderRemoteCursors, clearRemoteCursors, clearRemoteCursorsFromContainer, renderBlockSelectionBorder } from "./crdt/remote-cursor-renderer";
import { AutomergeSync } from "./crdt/automerge-sync";
import type { AutomergeSyncOptions } from "./crdt/automerge-sync";
import type { CrdtPeer, RemoteCursor, CrdtOperation } from "./crdt/types";
import { PEER_COLORS } from "./crdt/types";
import { TableOfContents } from "./table-of-contents";
import { FoldManager } from "./fold";
import type { FoldState } from "./fold";
import { CommandRegistry, type ExternalCommandEntry } from "./commands/command-registry";
import { FloatingScrollManager } from "./ui/floating-scroll-manager";
import { BlockContextMenu } from "./block-context-menu";
import { CustomCaret } from "./caret/custom-caret";
import type { BlockContextMenuEntry } from "./block-context-menu";
import { copyBlocksToClipboard, readBlocksFromClipboard, extractBlocksFromHtml, htmlToBlocks, markdownToBlocks, plainTextToBlocks } from "./clipboard";
import { Toast } from "./ui/toast";
import {
  iconHtml,
  Clipboard as ClipboardIcon,
  ClipboardPaste as ClipboardPasteIcon,
  Code as CodeIcon,
  CircleCheckBig,
  Copy as CopyIcon,
  Heading1,
  Heading2,
  Heading3,
  Heading4,
  Image as ImageIcon,
  Link as LinkIcon,
  List as ListIcon,
  ListChecks,
  ListOrdered,
  Pencil,
  Pilcrow,
  Play,
  Scissors,
  Sparkles,
  Trash2,
  TextQuote,
  ClockPlus,
  History,
  ClockFading,
  ChevronsLeft,
} from "./util/icons";

/**
 * Resolve the most relevant date from a block's metadata for display.
 * Priority: dueDate > scheduledDate > eventDate > (legacy) agendaDate.
 */
function resolveBlockDisplayDate(block: Block): { date: string; role: "due" | "scheduled" | "event" } | null {
  const m = block.metadata;
  if (typeof m.dueDate === "string") return { date: m.dueDate, role: "due" };
  if (typeof m.scheduledDate === "string") return { date: m.scheduledDate, role: "scheduled" };
  if (typeof m.eventDate === "string") return { date: m.eventDate, role: "event" };
  if (typeof m.agendaDate === "string") return { date: m.agendaDate, role: "due" };
  return null;
}

/**
 * Provider that supplies date suggestions for the @ agenda trigger.
 * Register via `editor.setDateSuggestionProvider()`.
 */
export interface DateSuggestionProvider {
  /** Parse a natural language query and return date suggestions. */
  suggest(query: string): DateSuggestion[];
}

export interface ExternalKeybinding {
  /** Key sequence descriptor, e.g. `" ,a"` for leader+a. */
  keys: string;
  /** Unique command ID for the action. */
  commandId: string;
  /** Handler invoked when the key sequence is matched. */
  handler: () => void;
}

export interface EditorOptions {
  schema?: SchemaRegistry;
  eventBus?: EventBus<EditorEventMap>;
  defaultPlugins?: boolean;
  initialBlocks?: Block[];
  /**
   * Custom URL resolver for link hrefs. Receives the raw URL from the
   * content model and should return a fully-qualified URL.
   *
   * Default: prepends `https://` to URLs that lack a protocol and don't
   * look like internal references (`#`, `/`, `mailto:`, `tel:`).
   */
  resolveUrl?: (url: string) => string;
  /**
   * Auto-focus the last block when typing occurs while no block is focused.
   * The `editor:unfocusedInput` event is emitted regardless of this setting.
   */
  autoFocusOnInput?: boolean;
  /**
   * Custom keybinding map. Partial overrides are merged with the defaults.
   */
  keybindings?: Partial<KeybindingMap>;
  /**
   * Color theme. `"system"` (default) follows `prefers-color-scheme`,
   * `"light"` / `"dark"` forces a specific theme.
   */
  theme?: ThemeMode;
  /**
   * Handler for inline link clicks. Called when a user activates a link
   * (Cmd/Ctrl+Click on desktop, double-tap on mobile). If not provided,
   * links open in a new tab via `window.open()`.
   *
   * Return `true` to indicate the click was handled; the default
   * `window.open` will be suppressed.
   */
  onLinkClick?: (href: string, resolvedHref: string, event: MouseEvent) => boolean | void;
  /**
   * Called after a blockRef span is rendered. Use to add CSS classes or
   * data attributes for app-specific styling (e.g. broken-link indicators).
   */
  onBlockRefRender?: (element: HTMLElement, refId: string) => void;
  /**
   * Transform pasted plain text before BLX processes it.
   * Return an object to replace the paste with marked text, or null/undefined
   * for default handling.
   */
  transformPastedText?: (text: string) => { text: string; attributes: Attributes } | null;
  /**
   * Options for the virtual rendering viewport. When enabled, only blocks
   * visible in the viewport (plus a buffer zone) have their content rendered
   * in the DOM. Off-screen blocks keep lightweight placeholder containers
   * for scroll stability.
   *
   * Set to `false` to disable virtual rendering entirely (all blocks are
   * always rendered). Enabled by default.
   */
  viewport?: BlockViewportOptions | false;
  /** Callback when fold state changes. Host should persist this. */
  onFoldChanged?: (state: FoldState) => void;
  /** Initial fold state to restore. */
  initialFoldState?: FoldState;
  /**
   * An outer container element (e.g. the scroll host) that should also
   * respond to clicks by focusing the nearest block. Clicks inside the
   * editor root are ignored (handled by the editor's own mousedown).
   */
  clickContainer?: HTMLElement;
}

export interface EditorJSON {
  blocks: BlockJSON[];
}

export class Editor {
  readonly root: HTMLElement;
  readonly content: HTMLElement;
  readonly gutter: HTMLElement;
  readonly blocksContainer: HTMLElement;
  readonly schema: SchemaRegistry;
  readonly bus: EventBus<EditorEventMap>;
  readonly commands: CommandRegistry;

  private controllers: BlockController[] = [];
  private controllerMap = new Map<string, BlockController>();
  private listIndexRecomputeScheduled = false;
  /** Sticky X position for consecutive ArrowUp/ArrowDown navigation */
  private goalX: number | null = null;

  /** Block selection state */
  private blockSelectAnchor: string | null = null;
  private blockSelectFocus: string | null = null;
  private editorMode: "insert" | "normal" | "visualBlock" = "insert";
  /** Whether visual block mode persists without Shift (true = vim V, false = shift-arrow transient) */
  private visualBlockSticky = false;

  /** Last action that mutated blocks — replayed by the dot (.) command */
  private lastRepeatableAction: string | null = null;
  /** Actions that count as repeatable mutations (navigation, mode changes, etc. are excluded) */
  private static readonly REPEATABLE_ACTIONS = new Set([
    "deleteBlock", "deleteSelection", "newBlockBelow", "newBlockAbove",
    "joinWithNext", "pasteAfter", "pasteBefore", "indentSelection",
    "outdentSelection", "toggleChecklist", "moveBlockUp", "moveBlockDown",
    "changeBlock", "changeSelection",
  ]);

  /** Slash command menu */
  private slashMenu: SlashMenu | null = null;
  private slashMenuBlockId: string | null = null;
  private slashCommandOffset: number | null = null;
  private slashMenuKeyHandler: ((e: KeyboardEvent) => void) | null = null;
  private customSlashHandlers = new Map<string, (blockId: string) => void>();
  private customSlashItems: SlashMenuItem[] = [];

  /** Emoji picker */
  private emojiPicker: EmojiPicker | null = null;
  private emojiBlockId: string | null = null;
  private emojiColonOffset: number | null = null;
  private emojiKeyHandler: ((e: KeyboardEvent) => void) | null = null;

  /** Agenda date picker (@) */
  private agendaPicker: DatePicker | null = null;
  private agendaBlockId: string | null = null;
  private agendaAtOffset: number | null = null;
  private agendaKeyHandler: ((e: KeyboardEvent) => void) | null = null;
  private dateSuggestionProvider: DateSuggestionProvider | null = null;

  /** Autocomplete menu ([[) */
  private autoCompleteMenu: AutoCompleteMenu | null = null;
  private autoCompleteBlockId: string | null = null;
  private autoCompleteBracketOffset: number | null = null;
  private autoCompleteKeyHandler: ((e: KeyboardEvent) => void) | null = null;
  private autoCompleteProviders: AutoCompleteProvider[] = [];

  /** Drag handle */
  private dragHandle: DragHandle | null = null;

  /** Inline formatting toolbar */
  private inlineToolbar: InlineToolbar | null = null;
  private selectionChangeHandler: (() => void) | null = null;
  private _toolbarDebounceTimer: ReturnType<typeof setTimeout> | null = null;
  private _mouseDown = false;
  private _onMouseDown: (() => void) | null = null;
  private _onMouseUp: (() => void) | null = null;
  private formatKeyHandler: ((e: KeyboardEvent) => void) | null = null;
  private floatingScroll = new FloatingScrollManager();
  /** Controller with active pending marks (for clearing when focus moves) */
  private _pendingMarksCtrl: BlockController | null = null;
  /** Block ID force-mounted because it has an active text selection */
  private selectionForceMountedId: string | null = null;

  /** Mouse drag → block selection */
  private mouseDragAnchorBlockId: string | null = null;
  private mouseDragActive = false;
  /** Saved text cursor offset within the anchor block when entering block selection */
  private mouseDragAnchorOffset: number | null = null;
  /** Auto-scroll during drag */
  private dragScrollRAF: number | null = null;
  private _lastDragMouseX = 0;
  private _lastDragMouseY = 0;

  /** Block action menu */
  private blockActionMenu: BlockActionMenu | null = null;
  private customCaret: CustomCaret | null = null;
  private customActionItems: BlockActionMenuEntry[] = [];

  /** Right-click context menu */
  private blockContextMenu: BlockContextMenu | null = null;
  private customContextItems: BlockContextMenuEntry[] = [];

  /** Link popover */
  private linkPopover: LinkPopover | null = null;

  /** Highlight picker */
  private highlightPicker: HighlightPicker | null = null;

  /** URL hash navigation handler (bound for cleanup) */
  private hashChangeHandler: (() => void) | null = null;

  /** Mobile double-tap tracking for link activation */
  private lastTapTarget: HTMLElement | null = null;
  private lastTapTime = 0;

  /** Search panel */
  private searchEngine = new SearchEngine();
  private searchUI: SearchUI | null = null;
  private searchKeyHandler: ((e: KeyboardEvent) => void) | null = null;
  /** All current search matches (for dim highlighting) */
  private searchMatches: SearchMatch[] = [];
  /** Index of the currently focused search match (for bright highlighting) */
  private searchCurrentMatch: SearchMatch | null = null;

  /** Drop zone indicator for external image drag-drop */
  private imageDropZone: HTMLElement | null = null;

  /** Full-editor overlay shown when dragging unsupported files */
  private dropRejectOverlay: HTMLElement | null = null;

  /** Focused non-text block (image, youtube, etc.) */
  private focusedNonTextBlockId: string | null = null;
  private nonTextKeyHandler: ((e: KeyboardEvent) => void) | null = null;

  /** Editor options (stored for runtime checks) */
  private options: EditorOptions | undefined;

  /** Outer click container for focus-on-click outside the editor root */
  private clickContainer: HTMLElement | null = null;

  /** Current theme mode */
  private themeMode: ThemeMode = "system";

  /** Keybinding map and sequencer for block selection mode */
  private keybindings: KeybindingMap;
  private keySequencer = new KeySequencer();
  /** Handlers registered by the host app via registerKeybindings(). */
  private externalActions = new Map<string, () => void>();

  /** Undo/redo history */
  private undoManager = new UndoManager();
  /** When true, mutations are not recorded in undo history (used during undo/redo) */
  private _suppressHistory = false;

  /** Navigation jumplist (Ctrl-O / Ctrl-I) */
  private jumpList = new JumpList();
  /** Last block that had focus (for jumplist tracking) */
  private _lastFocusedBlockId: string | null = null;
  /** Last edit position for g,. navigation */
  private _lastEditPosition: CursorState | null = null;
  /** Cursor position saved before an overlay (search, link popover, etc.) steals focus */
  private _preOverlayCursor: CursorState | null = null;

  /** Keyboard handler for undo/redo and jump shortcuts */
  private undoKeyHandler: ((e: KeyboardEvent) => void) | null = null;

  /** CRDT operation log (null until enabled) */
  private crdtLog: CrdtLog | null = null;

  /** Replay state */
  private _replayActive = false;
  private _replayPosition = 0;
  private _replaySavedState: BlockJSON[] | null = null;
  private _replayUI: ReplayUI | null = null;
  private _replayTimer: ReturnType<typeof setInterval> | null = null;
  private _replaySpeed = 150; // ms per operation

  /** Multiplayer peer tracking */
  private _localPeer: CrdtPeer | null = null;
  private _peers = new Map<string, CrdtPeer>();
  private _remoteCursors = new Map<string, RemoteCursor>();
  private _remoteCursorRenderScheduled = false;
  private _cursorScrollCleanup: (() => void) | null = null;
  private _cursorIdleTimers = new Map<string, ReturnType<typeof setTimeout>>();

  /** Automerge CRDT sync adapter (null until enabled) */
  private _automergeSync: AutomergeSync | null = null;

  /** Heading fold manager */
  private foldManager = new FoldManager();

  /** Table of contents navigation widget */
  private toc: TableOfContents | null = null;

  /** Virtual rendering viewport manager */
  private viewport: BlockViewport;

  constructor(root: HTMLElement, options?: EditorOptions) {
    this.root = root;
    this.root.classList.add("blx-editor");
    (this.root as any).__blxEditor = this;

    this.content = document.createElement("div");
    this.content.classList.add("blx-content");
    this.root.appendChild(this.content);

    this.gutter = document.createElement("div");
    this.gutter.classList.add("blx-gutter");
    this.content.appendChild(this.gutter);

    this.blocksContainer = document.createElement("div");
    this.blocksContainer.classList.add("blx-blocks");
    this.content.appendChild(this.blocksContainer);

    this.options = options;

    this.schema = options?.schema ?? new SchemaRegistry();
    this.bus = options?.eventBus ?? new EventBus<EditorEventMap>();
    this.keybindings = {
      normal: {
        ...DEFAULT_KEYBINDINGS.normal,
        ...options?.keybindings?.normal,
      },
      visualBlock: {
        ...DEFAULT_KEYBINDINGS.visualBlock,
        ...options?.keybindings?.visualBlock,
      },
    };

    this.commands = new CommandRegistry();

    if (options?.defaultPlugins !== false) {
      registerDefaultPlugins(this.schema);
    }

    // Configure URL resolver for link rendering
    setUrlResolver(options?.resolveUrl);

    // Configure blockRef render decorator
    setBlockRefRenderCallback(options?.onBlockRefRender);

    // Initialize viewport manager for virtual rendering
    this.viewport = new BlockViewport(
      this.blocksContainer,
      options?.viewport === false ? { bufferPx: 0 } : options?.viewport,
    );
    // When viewport mounts a block's content, recompute list indices so
    // ordered lists get correct `start` attributes.
    this.viewport.onContentMounted = () => {
      this.scheduleListIndexRecompute();
    };

    this.setupEventHandlers();
    this.dragHandle = new DragHandle(this.root, this.gutter, this.moveBlock.bind(this), {
      getSelectedBlockIds: () => this.getSelectedBlockIds(),
      onMoveBlocks: (ids, toIndex) => this.moveBlocks(ids, toIndex),
      onDragStart: () => this.blockActionMenu?.notifyDragStart(),
      onDragEnd: () => this.blockActionMenu?.notifyDragEnd(),
      onDoubleTap: (blockId) => {
        const headingId = this.foldManager.findOwningHeading(blockId, this.getBlocks());
        if (headingId) this.toggleFold(headingId);
      },
      isBlockDraggable: (blockId) => {
        const ctrl = this.controllerMap.get(blockId);
        if (!ctrl) return true;
        return !this.getPlugin(ctrl.getBlock().type).immovable;
      },
    });
    this.blockActionMenu = new BlockActionMenu(
      this.root,
      this.gutter,
      () => this.getActionTargetBlockIds(),
      () => this.buildActionMenuItems(),
      {
        shouldShowForBlock: (blockId) => {
          const ctrl = this.controllerMap.get(blockId);
          if (!ctrl) return true;
          const plugin = this.getPlugin(ctrl.getBlock().type);
          return !(plugin.immovable && plugin.inconvertible);
        },
      },
    );
    this.blockActionMenu.onOpen = () => this.dragHandle?.notifyMenuOpen();
    this.blockActionMenu.onClose = () => this.dragHandle?.notifyMenuClosed();
    this.customCaret = new CustomCaret(this.root);
    this.blockContextMenu = new BlockContextMenu(
      this.root,
      (e) => this.resolveContextMenuBlockIds(e),
      (blockIds) => this.buildContextMenuItems(blockIds),
    );
    this.setupClipboardShortcuts();
    this.setupLinkClickHandler();
    this.setupInlineToolbar();
    this.setupMediaBlockHandlers();
    this.setupSearchShortcut();
    this.setupUndoShortcuts();
    this.setupUndoContentListener();
    this.setupJumpListTracking();
    this.setupRemoteCursorRefresh();
    if (options?.initialBlocks && options.initialBlocks.length > 0) {
      this.loadInitialBlocks(options.initialBlocks);
    }

    // Initialize theme
    this.setTheme(options?.theme ?? "system");

    this.bus.emit("editor:ready", {});

    // Initial list index computation
    this.recomputeListIndices();

    // URL hash → block navigation
    this.setupHashNavigation();

    // Table of contents widget
    this.setupTableOfContents();

    // Register built-in commands for : command mode
    this.registerBuiltInCommands();

    // ── Fold management ──
    if (options?.onFoldChanged) {
      this.foldManager.setCallbacks({ onFoldChanged: options.onFoldChanged });
    }
    if (options?.initialFoldState) {
      this.foldManager.loadState(options.initialFoldState);
      this.foldManager.recompute(this.getBlocks());
      this.applyFoldVisibility();
    }
    const recomputeFolds = () => {
      this.foldManager.recompute(this.getBlocks());
      this.applyFoldVisibility();
    };
    this.bus.on("block:added", recomputeFolds);
    this.bus.on("block:removed", recomputeFolds);
    this.bus.on("block:moved", recomputeFolds);
    this.bus.on("block:typeChanged", recomputeFolds);

    this.root.addEventListener("blx:headingFoldToggle", ((e: CustomEvent) => {
      const blockId = e.detail?.blockId as string;
      if (blockId) this.toggleFold(blockId);
    }) as EventListener);
  }

  // ── Bulk initial load ───────────────────────────────────────────

  /**
   * Fast path for loading the initial set of blocks. Bypasses the per-block
   * overhead of addBlock() — no events emitted, no undo history, no
   * individual DOM insertions. All containers are appended via a single
   * DocumentFragment and viewport registration is batched.
   */
  private loadInitialBlocks(blocks: Block[]): void {
    const fragment = document.createDocumentFragment();
    const newControllers: BlockController[] = [];

    for (const block of blocks) {
      // Migrate aliased block types (e.g. "task-list" → "checklist")
      block.type = this.schema.resolveType(block.type);
      const plugin = this.getPlugin(block.type);
      const controller = new BlockController(block, plugin, this.bus);
      // Append to fragment — no reflow until fragment is committed to DOM
      controller.mountContainer(fragment);
      newControllers.push(controller);
      this.controllers.push(controller);
      this.controllerMap.set(block.id, controller);
    }

    // Single DOM insertion for all block containers
    this.blocksContainer.appendChild(fragment);

    // Batch-register all controllers with the viewport
    this.viewport.registerBatch(newControllers);

    // Synchronously mount blocks visible in the initial viewport
    this.viewport.mountInitialViewport();
  }

  /**
   * Replace all blocks in a single batch operation. Destroys existing
   * controllers and bulk-loads the new set via DocumentFragment.
   * Used by AutomergeSync.applyDocToEditor() to avoid per-block overhead
   * on full document reload.
   * @internal
   */
  replaceAllBlocks(blocks: Block[]): void {
    // Destroy existing controllers
    for (const ctrl of this.controllers) {
      this.viewport.unregister(ctrl.blockId);
      ctrl.destroy();
    }
    this.controllers.length = 0;
    this.controllerMap.clear();

    // Bulk load new blocks
    if (blocks.length > 0) {
      this.loadInitialBlocks(blocks);
    }

    this.recomputeListIndices();
  }

  // ── Block CRUD ────────────────────────────────────────────────────

  addBlock(
    blockOrType: Block | string = "paragraph",
    index?: number,
  ): Block {
    let block: Block;
    if (typeof blockOrType === "string") {
      const plugin = this.getPlugin(blockOrType);
      block = {
        id: generateId(),
        type: blockOrType,
        content: plugin.defaultContent(),
        metadata: plugin.defaultMetadata(),
      };
    } else {
      block = blockOrType;
    }

    const plugin = this.getPlugin(block.type);
    const controller = new BlockController(block, plugin, this.bus);

    const insertIndex =
      index !== undefined
        ? Math.max(0, Math.min(index, this.controllers.length))
        : this.controllers.length;

    const beforeCtrl = this.controllers[insertIndex];
    // Insert container into the DOM; content rendering is managed by the
    // viewport (IntersectionObserver mounts content when in view).
    controller.mountContainer(this.blocksContainer, beforeCtrl?.container ?? null);
    this.viewport.register(controller);

    this.controllers.splice(insertIndex, 0, controller);
    this.controllerMap.set(block.id, controller);

    if (!this._suppressHistory) {
      const snap = this.snapshotBlock(block);
      this.recordUndoAction(
        { type: "addBlock", block: snap, index: insertIndex },
        null,
        { blockId: block.id, offset: 0 },
      );
    }

    this.bus.emit("block:added", { blockId: block.id, index: insertIndex });
    return controller.getBlock();
  }

  removeBlock(id: string): boolean {
    const ctrl = this.controllerMap.get(id);
    if (!ctrl) return false;

    const plugin = this.getPlugin(ctrl.getBlock().type);
    if (plugin.immovable) return false;

    const index = this.controllers.indexOf(ctrl);
    if (!this._suppressHistory) {
      const snap = this.snapshotBlock(ctrl.getBlock());
      this.recordUndoAction(
        { type: "removeBlock", block: snap, index },
        null,
        null,
      );
    }
    this.viewport.unregister(id);
    ctrl.destroy();
    this.controllers.splice(index, 1);
    this.controllerMap.delete(id);

    this.bus.emit("block:removed", { blockId: id });
    return true;
  }

  moveBlock(id: string, toIndex: number): boolean {
    const ctrl = this.controllerMap.get(id);
    if (!ctrl) return false;

    // Immovable blocks can't be moved
    const movePlugin = this.getPlugin(ctrl.getBlock().type);
    if (movePlugin.immovable) return false;

    const fromIndex = this.controllers.indexOf(ctrl);
    // Clamp to ≥1 if block[0] is immovable (can't displace it)
    const minIndex = this.controllers.length > 0 && this.getPlugin(this.controllers[0].getBlock().type).immovable ? 1 : 0;
    const clampedTo = Math.max(minIndex, Math.min(toIndex, this.controllers.length - 1));
    if (fromIndex === clampedTo) return true;

    if (!this._suppressHistory) {
      this.recordUndoAction(
        { type: "moveBlock", blockId: id, fromIndex, toIndex: clampedTo },
        null,
        null,
      );
    }

    // Remove from current position
    this.controllers.splice(fromIndex, 1);

    // Insert at new position
    this.controllers.splice(clampedTo, 0, ctrl);

    // Re-order DOM
    const beforeCtrl = this.controllers[clampedTo + 1];
    this.blocksContainer.insertBefore(ctrl.container, beforeCtrl?.container ?? null);

    this.bus.emit("block:moved", {
      blockId: id,
      fromIndex,
      toIndex: clampedTo,
    });
    return true;
  }

  /**
   * Import an array of blocks into the editor, appending after existing content.
   * The entire import is treated as a single compound undo entry so the user
   * can undo the import in one step.
   *
   * @param blocks - Serialized blocks to import
   * @returns The created Block instances
   */
  importBlocks(blocks: ReadonlyArray<BlockJSON>): Block[] {
    if (blocks.length === 0) return [];
    const cursor = this.getCursorState();
    this.undoManager.beginGroup(cursor);
    const created: Block[] = [];
    try {
      for (const json of blocks) {
        created.push(this.addBlock(blockFromJSON(json)));
      }
    } finally {
      const endCursor = created.length > 0
        ? { blockId: created[0].id, offset: 0 }
        : cursor;
      this.undoManager.endGroup(endCursor);
    }
    this.recomputeListIndices();
    return created;
  }

  /**
   * Paste blocks at the current cursor position.
   * Splits the focused block at the cursor and inserts the given blocks
   * between the two halves. The entire operation is a single undo entry.
   *
   * If the first pasted block is a paragraph, its content merges into the
   * end of the "before" half (avoids an awkward empty line). Similarly,
   * if the last pasted block is a paragraph, its content merges into the
   * start of the "after" half.
   *
   * Falls back to importBlocks() when no block is focused.
   */
  pasteBlocks(blocks: ReadonlyArray<BlockJSON>): Block[] {
    if (blocks.length === 0) return [];

    // If no block is focused, delegate to importBlocks
    const focusedId = this.getFocusedBlockId();
    if (!focusedId) return this.importBlocks(blocks);

    const ctrl = this.controllerMap.get(focusedId);
    if (!ctrl) return this.importBlocks(blocks);

    const block = ctrl.getBlock();
    const offset = ctrl.getCursorOffset() ?? block.content.length;

    // Split content at cursor
    const beforeContent = block.content.slice(0, offset);
    const afterContent = block.content.slice(offset, block.content.length);

    // Begin compound undo group
    const cursor: CursorState = { blockId: focusedId, offset };
    this.undoManager.beginGroup(cursor);
    this.crdtLog?.beginGroup(cursor);

    const created: Block[] = [];
    try {
      // Remaining blocks to insert (we may consume first/last for merging)
      const remaining = [...blocks];

      // ── Merge first pasted block into current block's tail ──────
      if (remaining.length > 0 && remaining[0].type === "paragraph") {
        const first = remaining.shift()!;
        const firstContent = AttributedString.fromJSON(first.content);
        const mergedContent = beforeContent.concat(firstContent);

        // Record undo for content change
        if (!this._suppressHistory) {
          this.recordUndoAction(
            {
              type: "contentChange",
              blockId: focusedId,
              before: { content: block.content, metadata: { ...block.metadata }, blockType: block.type },
              after: { content: mergedContent, metadata: { ...block.metadata }, blockType: block.type },
            },
            null,
            null,
          );
        }
        ctrl.updateBlock({ content: mergedContent });
        ctrl.setPlugin(this.getPlugin(block.type));

        // Emit contentChanged so AutomergeSync propagates the merged content
        this.bus.emit("block:contentChanged", {
          blockId: focusedId,
          content: mergedContent,
          metadata: block.metadata,
        });
      } else {
        // Non-paragraph first block: keep current block with just beforeContent
        if (!this._suppressHistory) {
          this.recordUndoAction(
            {
              type: "contentChange",
              blockId: focusedId,
              before: { content: block.content, metadata: { ...block.metadata }, blockType: block.type },
              after: { content: beforeContent, metadata: { ...block.metadata }, blockType: block.type },
            },
            null,
            null,
          );
        }
        ctrl.updateBlock({ content: beforeContent });
        ctrl.setPlugin(this.getPlugin(block.type));

        // Emit contentChanged so AutomergeSync propagates the truncated content
        this.bus.emit("block:contentChanged", {
          blockId: focusedId,
          content: beforeContent,
          metadata: block.metadata,
        });
      }

      // ── Insert index: right after the current block ────────────
      let insertIndex = this.controllers.indexOf(ctrl) + 1;

      // ── Insert remaining blocks (possibly all, or middle portion) ──
      for (const json of remaining) {
        created.push(this.addBlock(blockFromJSON(json), insertIndex++));
      }

      // ── Handle afterContent ────────────────────────────────────
      if (afterContent.length > 0) {
        // Try to merge into the last created block if it's a paragraph
        if (created.length > 0 && created[created.length - 1].type === "paragraph") {
          const lastBlock = created[created.length - 1];
          const lastCtrl = this.controllerMap.get(lastBlock.id);
          if (lastCtrl) {
            const mergedContent = lastBlock.content.concat(afterContent);
            if (!this._suppressHistory) {
              this.recordUndoAction(
                {
                  type: "contentChange",
                  blockId: lastBlock.id,
                  before: { content: lastBlock.content, metadata: { ...lastBlock.metadata }, blockType: lastBlock.type },
                  after: { content: mergedContent, metadata: { ...lastBlock.metadata }, blockType: lastBlock.type },
                },
                null,
                null,
              );
            }
            lastCtrl.updateBlock({ content: mergedContent });
            lastCtrl.setPlugin(this.getPlugin(lastBlock.type));

            // Emit contentChanged so AutomergeSync propagates the merged content
            this.bus.emit("block:contentChanged", {
              blockId: lastBlock.id,
              content: mergedContent,
              metadata: lastBlock.metadata,
            });
          }
        } else {
          // Create a new paragraph for afterContent
          const afterBlock: Block = {
            id: generateId(),
            type: "paragraph",
            content: afterContent,
            metadata: this.getPlugin("paragraph").defaultMetadata(),
          };
          created.push(this.addBlock(afterBlock, insertIndex));
        }
      }
    } finally {
      // Determine end cursor: last created/modified block
      let endCursor: CursorState;
      if (created.length > 0) {
        const lastCreated = created[created.length - 1];
        endCursor = { blockId: lastCreated.id, offset: lastCreated.content.length };
      } else {
        // All merged into the current block
        endCursor = { blockId: focusedId, offset: ctrl.getBlock().content.length };
      }
      this.undoManager.endGroup(endCursor);
      this.crdtLog?.endGroup(endCursor);
    }

    this.recomputeListIndices();

    // Focus the last created/modified block at appropriate offset
    if (created.length > 0) {
      const lastCreated = created[created.length - 1];
      this.focusBlock(lastCreated.id, lastCreated.content.length);
    } else {
      this.focusBlock(focusedId, ctrl.getBlock().content.length);
    }

    return created;
  }

  /**
   * Move multiple blocks as a group to a new position, preserving their
   * internal order. `toIndex` is the target position in the array after
   * all the blocks have been removed.
   */
  moveBlocks(blockIds: string[], toIndex: number): boolean {
    // Collect controllers, sorted by their current document position
    const ctrlsUnsorted = blockIds
      .map((id) => this.controllerMap.get(id))
      .filter((ctrl): ctrl is BlockController => {
        if (!ctrl) return false;
        return !this.getPlugin(ctrl.getBlock().type).immovable;
      });
    if (ctrlsUnsorted.length === 0) return false;

    const ctrls = ctrlsUnsorted.sort(
      (a, b) => this.controllers.indexOf(a) - this.controllers.indexOf(b),
    );

    // Remove all from controllers array (iterate in reverse to keep indices stable)
    for (let i = ctrls.length - 1; i >= 0; i--) {
      const idx = this.controllers.indexOf(ctrls[i]);
      if (idx >= 0) this.controllers.splice(idx, 1);
    }

    // Clamp to ≥1 if block[0] is immovable
    const minIndex = this.controllers.length > 0 && this.getPlugin(this.controllers[0].getBlock().type).immovable ? 1 : 0;
    const clampedTo = Math.max(minIndex, Math.min(toIndex, this.controllers.length));

    // Insert at new position in document order
    this.controllers.splice(clampedTo, 0, ...ctrls);

    // Re-order DOM: insert each block before the element after the group
    const afterCtrl = this.controllers[clampedTo + ctrls.length];
    const beforeNode = afterCtrl?.container ?? null;
    for (const ctrl of ctrls) {
      this.blocksContainer.insertBefore(ctrl.container, beforeNode);
    }

    // Emit move events for each block
    for (const ctrl of ctrls) {
      this.bus.emit("block:moved", {
        blockId: ctrl.getBlock().id,
        fromIndex: -1, // multi-block move, original indices not tracked
        toIndex: this.controllers.indexOf(ctrl),
      });
    }
    return true;
  }

  /** Get currently selected block IDs, or null if no selection */
  private getSelectedBlockIds(): string[] | null {
    if (this.editorMode === "insert" || !this.blockSelectAnchor || !this.blockSelectFocus) {
      return null;
    }
    const anchorIdx = this.getBlockIndex(this.blockSelectAnchor);
    const focusIdx = this.getBlockIndex(this.blockSelectFocus);
    const first = Math.min(anchorIdx, focusIdx);
    const last = Math.max(anchorIdx, focusIdx);
    return this.controllers.slice(first, last + 1).map((c) => c.getBlock().id);
  }

  /** Move a completed task to the bottom of consecutive checklist blocks */
  private moveCompletedChecklistToBottom(blockId: string): void {
    const ctrl = this.controllerMap.get(blockId);
    if (!ctrl) return;

    const block = ctrl.getBlock();
    if (block.type !== "checklist") return;

    const currentIndex = this.controllers.indexOf(ctrl);
    const level = (block.metadata.indentLevel as number) ?? 0;

    // Collect the subtree: this block + nested children
    const subtreeIds = [blockId];
    for (let i = currentIndex + 1; i < this.controllers.length; i++) {
      const b = this.controllers[i].getBlock();
      if (((b.metadata.indentLevel as number) ?? 0) <= level) break;
      subtreeIds.push(b.id);
    }

    // Find the end of the sibling scope: walk forward from end of subtree,
    // stop at a block with indentLevel < ours (parent boundary) or non-checklist
    let lastPos = currentIndex + subtreeIds.length - 1;
    for (let i = currentIndex + subtreeIds.length; i < this.controllers.length; i++) {
      const b = this.controllers[i].getBlock();
      if (b.type !== "checklist" || ((b.metadata.indentLevel as number) ?? 0) < level) break;
      lastPos = i;
    }

    // Only move if there are sibling blocks after the subtree
    if (lastPos > currentIndex + subtreeIds.length - 1) {
      for (const id of subtreeIds) {
        this.moveBlock(id, lastPos);
      }
    }
  }

  /** Move an unchecked task (and its nested children) above the first checked sibling */
  private moveUncheckedTaskToTop(blockId: string): void {
    const ctrl = this.controllerMap.get(blockId);
    if (!ctrl) return;

    const block = ctrl.getBlock();
    if (block.type !== "checklist") return;

    const currentIndex = this.controllers.indexOf(ctrl);
    const level = (block.metadata.indentLevel as number) ?? 0;

    // Collect the subtree: this block + nested children
    const subtreeIds = [blockId];
    for (let i = currentIndex + 1; i < this.controllers.length; i++) {
      const b = this.controllers[i].getBlock();
      if (((b.metadata.indentLevel as number) ?? 0) <= level) break;
      subtreeIds.push(b.id);
    }

    // Find the start of the sibling scope: walk backward,
    // stop at a block with indentLevel < ours (parent boundary) or non-checklist
    let scopeStart = currentIndex;
    for (let i = currentIndex - 1; i >= 0; i--) {
      const b = this.controllers[i].getBlock();
      if (b.type !== "checklist" || ((b.metadata.indentLevel as number) ?? 0) < level) break;
      scopeStart = i;
    }

    // Find the first checked sibling (same level) in the scope, skipping our subtree
    const subtreeSet = new Set(subtreeIds);
    let firstCheckedSibling = -1;
    for (let i = scopeStart; i < this.controllers.length; i++) {
      const b = this.controllers[i].getBlock();
      const bLevel = (b.metadata.indentLevel as number) ?? 0;
      if (b.type !== "checklist" || bLevel < level) break;
      if (subtreeSet.has(b.id)) continue;
      if (bLevel === level && b.metadata.checked) {
        firstCheckedSibling = i;
        break;
      }
    }

    // Move the subtree just before the first checked sibling
    if (firstCheckedSibling >= 0 && firstCheckedSibling < currentIndex) {
      for (let i = 0; i < subtreeIds.length; i++) {
        this.moveBlock(subtreeIds[i], firstCheckedSibling + i);
      }
    }
  }

  /** Set checked state on all nested checklist children of a toggled task */
  private cascadeChecklistToggle(blockId: string, checked: boolean): void {
    const ctrl = this.controllerMap.get(blockId);
    if (!ctrl) return;

    const idx = this.controllers.indexOf(ctrl);
    const parentLevel = (ctrl.getBlock().metadata.indentLevel as number) ?? 0;

    // Walk subsequent blocks that are nested under this one
    for (let i = idx + 1; i < this.controllers.length; i++) {
      const childCtrl = this.controllers[i];
      const childBlock = childCtrl.getBlock();
      const childLevel = (childBlock.metadata.indentLevel as number) ?? 0;

      // Stop when we reach a block at the same or lower indent level
      if (childLevel <= parentLevel) break;

      // Only toggle checklist blocks that differ from the target state
      if (childBlock.type === "checklist" && childBlock.metadata.checked !== checked) {
        const tx = new Transaction(childBlock.id).setMetadata("checked", checked);
        childCtrl.applyTransaction(tx);
        // Don't emit block:checklistToggled for children — avoids recursive moves
      }
    }
  }

  private toggleChecklist(blockId: string): void {
    const ctrl = this.controllerMap.get(blockId);
    if (!ctrl) return;
    const block = ctrl.getBlock();
    if (block.type !== "checklist") return;
    const checked = !block.metadata.checked;
    const tx = new Transaction(blockId).setMetadata("checked", checked);
    ctrl.applyTransaction(tx);
    this.bus.emit("block:checklistToggled", { blockId, checked });
  }

  private cycleTaskStatus(blockId: string): void {
    const ctrl = this.controllerMap.get(blockId);
    if (!ctrl) return;
    const block = ctrl.getBlock();
    if (block.type !== "heading") return;
    const CYCLE: Record<string, string> = {
      "todo": "in-progress", "in-progress": "done", "done": "todo",
    };
    const current = block.metadata.taskStatus as string | undefined;
    const next = current ? CYCLE[current] : "todo";
    const tx = new Transaction(blockId).setMetadata("taskStatus", next);
    ctrl.applyTransaction(tx);
  }

  private setTaskStatusExplicit(blockId: string, status: string): void {
    const ctrl = this.controllerMap.get(blockId);
    if (!ctrl) return;
    if (ctrl.getBlock().type !== "heading") return;
    const tx = new Transaction(blockId).setMetadata("taskStatus", status);
    ctrl.applyTransaction(tx);
  }

  private removeTaskStatus(blockId: string): void {
    const ctrl = this.controllerMap.get(blockId);
    if (!ctrl) return;
    if (ctrl.getBlock().type !== "heading") return;
    const tx = new Transaction(blockId)
      .setMetadata("taskStatus", undefined)
      .setMetadata("dueDate", undefined)
      .setMetadata("scheduledDate", undefined)
      .setMetadata("eventDate", undefined)
      .setMetadata("recurrence", undefined)
      .setMetadata("agendaDate", undefined);
    ctrl.applyTransaction(tx);
  }

  /** Block types that support agenda dates (have badge rendering). */
  static readonly AGENDA_BLOCK_TYPES = new Set(["heading", "checklist", "paragraph", "list"]);

  private openAgendaPickerForBlock(blockId: string): void {
    const ctrl = this.controllerMap.get(blockId);
    if (!ctrl) return;
    const block = ctrl.getBlock();
    if (!Editor.AGENDA_BLOCK_TYPES.has(block.type)) return;
    const dateInfo = resolveBlockDisplayDate(block);
    const recurrence = block.metadata.recurrence as { interval: number; unit: "day" | "week" | "month" | "year"; anchor?: string; fromCompletion?: boolean } | undefined;
    this.ensureAgendaPicker();
    this.agendaBlockId = blockId;
    this.agendaAtOffset = null;
    const rect = ctrl.container.getBoundingClientRect();
    this.agendaPicker!.show(rect, {
      initialDate: dateInfo?.date,
      initialRole: dateInfo?.role,
      initialRecurrence: recurrence,
      blockType: block.type,
    });
    this.registerAgendaScrollAndKeys(ctrl);
  }

  getBlock(id: string): Block | undefined {
    return this.controllerMap.get(id)?.getBlock();
  }

  getBlocks(): ReadonlyArray<Block> {
    return this.controllers.map((c) => c.getBlock());
  }

  getBlockAt(index: number): Block | undefined {
    return this.controllers[index]?.getBlock();
  }

  getBlockIndex(id: string): number {
    const ctrl = this.controllerMap.get(id);
    if (!ctrl) return -1;
    return this.controllers.indexOf(ctrl);
  }

  getBlockCount(): number {
    return this.controllers.length;
  }

  // ── Block type change ─────────────────────────────────────────────

  changeBlockType(
    id: string,
    newType: string,
    metadata?: Record<string, unknown>,
  ): boolean {
    const ctrl = this.controllerMap.get(id);
    if (!ctrl) return false;

    const oldBlock = ctrl.getBlock();
    // Block with inconvertible plugin can't change type
    const oldPlugin = this.getPlugin(oldBlock.type);
    if (oldPlugin.inconvertible) return false;

    if (oldBlock.type === newType && !metadata) return true;

    const plugin = this.getPlugin(newType);

    // Metadata priority: explicit arg > plugin.metadataFromConversion() > plugin.defaultMetadata()
    let newMetadata: Record<string, unknown>;
    if (metadata) {
      newMetadata = { ...metadata };
    } else if (plugin.metadataFromConversion) {
      newMetadata = plugin.metadataFromConversion(oldBlock.type, oldBlock.metadata);
    } else {
      newMetadata = plugin.defaultMetadata();
    }

    // Preserve indent level across type conversions
    if (typeof oldBlock.metadata.indentLevel === "number" && oldBlock.metadata.indentLevel > 0) {
      newMetadata.indentLevel = oldBlock.metadata.indentLevel;
    }

    // Preserve date role fields across type conversions
    if (typeof oldBlock.metadata.dueDate === "string" && !("dueDate" in newMetadata)) {
      newMetadata.dueDate = oldBlock.metadata.dueDate;
    }
    if (typeof oldBlock.metadata.scheduledDate === "string" && !("scheduledDate" in newMetadata)) {
      newMetadata.scheduledDate = oldBlock.metadata.scheduledDate;
    }
    if (typeof oldBlock.metadata.eventDate === "string" && !("eventDate" in newMetadata)) {
      newMetadata.eventDate = oldBlock.metadata.eventDate;
    }
    if (oldBlock.metadata.recurrence && !("recurrence" in newMetadata)) {
      newMetadata.recurrence = oldBlock.metadata.recurrence;
    }
    // Legacy agendaDate fallback
    if (typeof oldBlock.metadata.agendaDate === "string" && !("agendaDate" in newMetadata)) {
      newMetadata.agendaDate = oldBlock.metadata.agendaDate;
    }

    if (!this._suppressHistory) {
      this.recordUndoAction(
        {
          type: "contentChange",
          blockId: id,
          before: { content: oldBlock.content, metadata: { ...oldBlock.metadata }, blockType: oldBlock.type },
          after: { content: oldBlock.content, metadata: { ...newMetadata }, blockType: newType },
        },
        null,
        null,
      );
    }

    ctrl.updateBlock({ type: newType, metadata: newMetadata });
    ctrl.setPlugin(plugin);

    this.bus.emit("block:typeChanged", {
      blockId: id,
      oldType: oldBlock.type,
      newType,
    });

    // Emit contentChanged so AutomergeSync propagates the new metadata
    // (block:typeChanged only updates the type field, not metadata)
    this.bus.emit("block:contentChanged", {
      blockId: id,
      content: oldBlock.content,
      metadata: newMetadata,
    });

    return true;
  }

  // ── Focus ─────────────────────────────────────────────────────────

  /**
   * Focus the block nearest to the given viewport coordinates.
   * If the point is below the last block, focuses or creates an empty
   * paragraph at the end.
   */
  focusAtPoint(clientX: number, clientY: number): void {
    const lastCtrl = this.controllers[this.controllers.length - 1];
    if (!lastCtrl) return;

    const rootRect = this.root.getBoundingClientRect();
    const insideEditor =
      clientX >= rootRect.left && clientX <= rootRect.right &&
      clientY >= rootRect.top && clientY <= rootRect.bottom;

    // When inside the editor bounds, use precise caret positioning
    if (insideEditor) {
      const lastRect = lastCtrl.mounted
        ? lastCtrl.container.getBoundingClientRect()
        : null;
      if (lastRect && clientY > lastRect.bottom) {
        this.focusOrCreateAtEnd(lastCtrl);
      } else {
        this.focusNearestBlock(clientX, clientY);
      }
      return;
    }

    // Outside the editor bounds — find nearest block by Y and focus it
    // with a simple offset (caretRangeFromPoint won't work out here).
    const cy = Math.max(rootRect.top, Math.min(clientY, rootRect.bottom));

    const lastRect = lastCtrl.mounted
      ? lastCtrl.container.getBoundingClientRect()
      : null;
    if (lastRect && cy > lastRect.bottom) {
      this.focusOrCreateAtEnd(lastCtrl);
      return;
    }

    let bestCtrl: BlockController | null = null;
    let bestDist = Infinity;
    for (const ctrl of this.controllers) {
      if (!ctrl.mounted) continue;
      const rect = ctrl.container.getBoundingClientRect();
      const dist = cy < rect.top ? rect.top - cy
        : cy > rect.bottom ? cy - rect.bottom
        : 0;
      if (dist < bestDist) {
        bestDist = dist;
        bestCtrl = ctrl;
      }
    }
    if (!bestCtrl) return;
    const block = bestCtrl.getBlock();
    const plugin = this.getPlugin(block.type);
    if (plugin.hasTextContent) {
      const offset = clientX >= rootRect.right ? block.content.length : 0;
      this.focusBlock(block.id, offset);
    } else {
      this.focusNonTextBlock(block.id);
    }
  }

  private focusOrCreateAtEnd(lastCtrl: BlockController): void {
    const lastBlock = lastCtrl.getBlock();
    const plugin = this.getPlugin(lastBlock.type);
    if (plugin.hasTextContent && lastBlock.content.length === 0) {
      this.focusBlock(lastBlock.id, 0);
    } else {
      const newBlock = this.addBlock("paragraph");
      this.focusBlock(newBlock.id, 0);
    }
  }

  focusBlock(id: string, offset?: number): void {
    // Clear non-text block focus when any text block gains focus
    this.blurNonTextBlock();
    const ctrl = this.controllerMap.get(id);
    if (ctrl) {
      // Ensure block content is rendered before focusing
      this.viewport.ensureMounted(id);
      ctrl.focus(offset);
    }
  }

  /** Focus a block and select the text range [start, end). */
  private selectBlockRange(blockId: string, start: number, end: number): void {
    this.blurNonTextBlock();
    const ctrl = this.controllerMap.get(blockId);
    if (!ctrl) return;
    this.viewport.ensureMounted(blockId);
    const ce = ctrl.contentEditable;
    if (!ce) { ctrl.focus(start); return; }
    if (document.activeElement !== ce) ce.focus();
    const anchorPos = this.findTextPosition(ce, start);
    const focusPos = this.findTextPosition(ce, end);
    if (!anchorPos.node || !focusPos.node) { ctrl.focus(start); return; }
    const sel = window.getSelection();
    if (!sel) return;
    sel.setBaseAndExtent(anchorPos.node, anchorPos.offset, focusPos.node, focusPos.offset);
  }

  /**
   * Scroll a block into view and optionally focus it.
   * Returns `true` if the block was found.
   */
  scrollToBlock(id: string, focus?: boolean): boolean {
    const ctrl = this.controllerMap.get(id);
    if (!ctrl) return false;
    // Record current position in jumplist before scrolling
    this.recordJump();
    // Ensure block content is rendered before scrolling to it
    this.viewport.ensureMounted(id);
    ctrl.container.scrollIntoView({ behavior: "smooth", block: "center" });
    if (focus) ctrl.focus(0);
    return true;
  }

  /**
   * Focus the block whose container is closest to the given click point.
   * Used when a click lands in the editor but outside any block element.
   */
  private focusNearestBlock(clientX: number, clientY: number): void {
    let bestCtrl: BlockController | null = null;
    let bestDist = Infinity;
    for (const ctrl of this.controllers) {
      if (!ctrl.mounted) continue;
      const rect = ctrl.container.getBoundingClientRect();
      // Distance from click to closest vertical edge of block
      const dist = clientY < rect.top ? rect.top - clientY
        : clientY > rect.bottom ? clientY - rect.bottom
        : 0;
      if (dist < bestDist) {
        bestDist = dist;
        bestCtrl = ctrl;
      }
    }
    if (!bestCtrl) return;
    const block = bestCtrl.getBlock();
    const plugin = this.getPlugin(block.type);
    if (plugin.hasTextContent) {
      this.viewport.ensureMounted(block.id);
      bestCtrl.focusAtPoint(clientX, clientY);
    } else {
      this.focusNonTextBlock(block.id);
    }
  }

  /**
   * Handle a click that landed outside any block element.
   * If the click is below the last block, create a new empty paragraph
   * (or focus the existing empty last block). Otherwise focus the nearest block.
   */
  private handleEmptyAreaClick(e: MouseEvent): void {
    if (!this.controllers.length) return;
    e.preventDefault();
    this.focusAtPoint(e.clientX, e.clientY);
  }

  // ── Plugin registration ───────────────────────────────────────────

  registerBlockType(plugin: BlockTypePlugin): void {
    this.schema.register(plugin);
  }

  // ── Custom slash commands ────────────────────────────────────────

  /** Register a custom slash menu item with a handler. */
  addSlashMenuItem(
    item: SlashMenuItem,
    handler: (blockId: string) => void,
  ): void {
    this.customSlashItems.push(item);
    this.customSlashHandlers.set(item.type, handler);
    // If the menu was already created, recreate it with the new items
    if (this.slashMenu) {
      this.slashMenu.destroy();
      this.slashMenu = null;
    }
  }

  // ── Toolbar extension ───────────────────────────────────────────

  /**
   * Add a custom button to the inline formatting toolbar.
   *
   * Buttons with an `attribute` field act as simple toggles (the editor
   * applies/removes the attribute via transactions automatically).
   *
   * Buttons with an `onAction` callback receive a `ToolbarActionContext`
   * and can implement arbitrary behavior (open a popover, apply complex
   * formatting, etc.).
   *
   * Plugin buttons appear after a separator, to the right of the
   * built-in formatting buttons.
   *
   * @example
   * // Simple attribute toggle
   * editor.addToolbarButton({
   *   key: "highlight",
   *   label: "Highlight",
   *   icon: "H",
   *   attribute: "highlight",
   * });
   *
   * @example
   * // Custom action with render function
   * editor.addToolbarButton({
   *   key: "link",
   *   label: "Link",
   *   icon: (container) => { container.textContent = "🔗"; },
   *   onAction: (ctx) => showLinkDialog(ctx),
   *   isActive: (ctx) => !!ctx.activeAttributes.href,
   * });
   */
  addToolbarButton(button: ToolbarButton): void {
    this.inlineToolbar?.addButton(button);
  }

  /**
   * Remove a previously-added custom toolbar button by key.
   * Returns `true` if the button was found and removed.
   */
  removeToolbarButton(key: string): boolean {
    return this.inlineToolbar?.removeButton(key) ?? false;
  }

  // ── Block action menu extension ─────────────────────────────────

  /** Add a custom item to the block action context menu. */
  addBlockActionItem(entry: BlockActionMenuEntry): void {
    this.customActionItems.push(entry);
  }

  /** Remove a custom block action item by key. Returns true if found. */
  removeBlockActionItem(key: string): boolean {
    const idx = this.customActionItems.findIndex((e) => e.key === key);
    if (idx < 0) return false;
    this.customActionItems.splice(idx, 1);
    return true;
  }

  // ── Serialization ─────────────────────────────────────────────────

  /** Return all registered commands with execute handlers for external integration. */
  getCommands(): ExternalCommandEntry[] {
    return this.commands.listFull();
  }

  toJSON(): EditorJSON {
    return {
      blocks: this.controllers.map((c) => blockToJSON(c.getBlock())),
    };
  }

  static fromJSON(
    root: HTMLElement,
    json: EditorJSON,
    options?: EditorOptions,
  ): Editor {
    const blocks = json.blocks.map(blockFromJSON);
    return new Editor(root, { ...options, initialBlocks: blocks });
  }

  // ── Theme ─────────────────────────────────────────────────────────

  /**
   * Set the color theme. `"system"` follows `prefers-color-scheme`,
   * `"light"` / `"dark"` forces a specific theme.
   */
  setTheme(mode: ThemeMode): void {
    this.themeMode = mode;
    if (mode === "system") {
      this.root.removeAttribute("data-blx-theme");
    } else {
      this.root.setAttribute("data-blx-theme", mode);
    }
    this.bus.emit("editor:themeChanged", { theme: mode });
  }

  /** Return the current theme mode. */
  getTheme(): ThemeMode {
    return this.themeMode;
  }

  // ── Undo / Redo ───────────────────────────────────────────────────

  /** Undo the last action. Returns true if an entry was undone. */
  undo(): boolean {
    const entry = this.undoManager.popUndo();
    if (!entry) return false;

    this._suppressHistory = true;
    try {
      // Process actions in reverse order
      for (let i = entry.actions.length - 1; i >= 0; i--) {
        this.applyUndoAction(entry.actions[i], "undo");
      }

      // Restore cursor position
      if (entry.beforeCursor) {
        const ctrl = this.controllerMap.get(entry.beforeCursor.blockId);
        if (ctrl) {
          this.focusBlock(entry.beforeCursor.blockId, entry.beforeCursor.offset);
        }
      }
    } finally {
      this._suppressHistory = false;
    }

    this.recomputeListIndices();
    this.bus.emit("editor:undo", {});
    this.emitHistoryChanged();
    return true;
  }

  /** Redo the last undone action. Returns true if an entry was redone. */
  redo(): boolean {
    const entry = this.undoManager.popRedo();
    if (!entry) return false;

    this._suppressHistory = true;
    try {
      // Process actions in forward order
      for (const action of entry.actions) {
        this.applyUndoAction(action, "redo");
      }

      // Restore cursor position
      if (entry.afterCursor) {
        const ctrl = this.controllerMap.get(entry.afterCursor.blockId);
        if (ctrl) {
          this.focusBlock(entry.afterCursor.blockId, entry.afterCursor.offset);
        }
      }
    } finally {
      this._suppressHistory = false;
    }

    this.recomputeListIndices();
    this.bus.emit("editor:redo", {});
    this.emitHistoryChanged();
    return true;
  }

  /** Whether there are entries to undo */
  canUndo(): boolean {
    return this.undoManager.canUndo();
  }

  /** Whether there are entries to redo */
  canRedo(): boolean {
    return this.undoManager.canRedo();
  }

  /** Execute a function with history recording suppressed. */
  withSuppressedHistory(fn: () => void): void {
    const prev = this._suppressHistory;
    this._suppressHistory = true;
    try { fn(); } finally { this._suppressHistory = prev; }
  }

  /** Clear all undo/redo history */
  clearHistory(): void {
    this.undoManager.clear();
    this.emitHistoryChanged();
  }

  // ── Fold API ──────────────────────────────────────────────────

  /** Toggle fold on a heading block */
  toggleFold(headingBlockId: string): void {
    const block = this.getBlock(headingBlockId);
    if (!block || block.type !== "heading") return;
    this.foldManager.toggle(headingBlockId, this.getBlocks());
    this.applyFoldVisibility();
    this.bus.emit("editor:foldChanged", {
      blockId: headingBlockId,
      folded: this.foldManager.isFolded(headingBlockId),
    });
  }

  /** Fold a heading section */
  foldBlock(headingBlockId: string): void {
    this.foldManager.fold(headingBlockId, this.getBlocks());
    this.applyFoldVisibility();
    this.bus.emit("editor:foldChanged", {
      blockId: headingBlockId, folded: true,
    });
  }

  /** Unfold a heading section */
  unfoldBlock(headingBlockId: string): void {
    this.foldManager.unfold(headingBlockId, this.getBlocks());
    this.applyFoldVisibility();
    this.bus.emit("editor:foldChanged", {
      blockId: headingBlockId, folded: false,
    });
  }

  /** Fold all headings */
  foldAll(): void {
    this.foldManager.foldAll(this.getBlocks());
    this.applyFoldVisibility();
    this.bus.emit("editor:foldChanged", { blockId: null, folded: true });
  }

  /** Unfold all headings */
  unfoldAll(): void {
    this.foldManager.unfoldAll(this.getBlocks());
    this.applyFoldVisibility();
    this.bus.emit("editor:foldChanged", { blockId: null, folded: false });
  }

  /** Check if a heading is folded */
  isFolded(headingBlockId: string): boolean {
    return this.foldManager.isFolded(headingBlockId);
  }

  /** Check if a block is hidden by a fold */
  isBlockHidden(blockId: string): boolean {
    return this.foldManager.isHidden(blockId);
  }

  /** Load fold state (e.g. from localStorage on document open) */
  loadFoldState(state: FoldState): void {
    this.foldManager.loadState(state);
    this.foldManager.recompute(this.getBlocks());
    this.applyFoldVisibility();
  }

  /** Get current fold state for persistence */
  getFoldState(): FoldState {
    return this.foldManager.getState();
  }

  private applyFoldVisibility(): void {
    const hidden = this.foldManager.getHiddenBlockIds();
    for (const ctrl of this.controllers) {
      const container = ctrl.container;
      const wasHidden = container.classList.contains("blx-fold-hidden");
      if (hidden.has(ctrl.blockId)) {
        container.classList.add("blx-fold-hidden");
        container.classList.remove("blx-fold-revealed");
      } else {
        if (wasHidden) {
          // Block was hidden and is now revealed — animate in
          container.classList.add("blx-fold-revealed");
          container.addEventListener("animationend", () => {
            container.classList.remove("blx-fold-revealed");
          }, { once: true });
        }
        container.classList.remove("blx-fold-hidden");
      }
      if (this.foldManager.isFolded(ctrl.blockId)) {
        container.classList.add("blx-heading-folded");
      } else {
        container.classList.remove("blx-heading-folded");
      }
    }
  }

  // ── Navigation History (Jumplist) ────────────────────────────────

  /**
   * Navigate backwards in the jumplist (Ctrl-O).
   * Returns true if a jump was performed.
   */
  jumpBack(): boolean {
    // Push current position so forward() can return here.
    // This mirrors vim behavior: Ctrl-O records where you are before jumping.
    let cursor = this.getCursorState();
    if (!cursor && this.blockSelectFocus) {
      cursor = { blockId: this.blockSelectFocus, offset: 0 };
    }
    // Fallback: use last focused block (covers table cells, etc.)
    if (!cursor && this._lastFocusedBlockId) {
      cursor = { blockId: this._lastFocusedBlockId, offset: 0 };
    }
    if (cursor) {
      this.jumpList.push(cursor);
    }
    const target = this.jumpList.back();
    if (!target) return false;
    const ctrl = this.controllerMap.get(target.blockId);
    if (!ctrl) return false;
    // Exit normal/visualBlock mode before focusing
    if (this.editorMode !== "insert") {
      this.exitToInsertModeSilent();
    }
    if (ctrl.getBlock().type === "table") {
      this.focusTableCell(target.blockId, "down");
    } else {
      this.focusBlock(target.blockId, target.offset);
    }
    this.bus.emit("editor:jumpBack", target);
    return true;
  }

  /**
   * Navigate forwards in the jumplist (Ctrl-I).
   * Returns true if a jump was performed.
   */
  jumpForward(): boolean {
    const target = this.jumpList.forward();
    if (!target) return false;
    const ctrl = this.controllerMap.get(target.blockId);
    if (!ctrl) return false;
    if (ctrl.getBlock().type === "table") {
      this.focusTableCell(target.blockId, "down");
    } else {
      this.focusBlock(target.blockId, target.offset);
    }
    this.bus.emit("editor:jumpForward", target);
    return true;
  }

  /**
   * Jump to the last edit position.
   * Records current position in jumplist, then focuses the last edit.
   * Returns true if a jump was performed.
   */
  jumpToLastEdit(): boolean {
    if (!this._lastEditPosition) return false;
    const ctrl = this.controllerMap.get(this._lastEditPosition.blockId);
    if (!ctrl) return false;
    this.recordJump();
    this.focusBlock(this._lastEditPosition.blockId, this._lastEditPosition.offset);
    return true;
  }

  /** Record the current cursor position in the jumplist before a jump */
  recordJump(): void {
    let cursor = this.getCursorState();
    // In normal/visualBlock mode, no contenteditable is focused so
    // getCursorState() returns null.  Fall back to block selection state.
    if (!cursor && this.blockSelectFocus) {
      cursor = { blockId: this.blockSelectFocus, offset: 0 };
    }
    // Fallback: use last focused block (covers table cells, etc.)
    if (!cursor && this._lastFocusedBlockId) {
      cursor = { blockId: this._lastFocusedBlockId, offset: 0 };
    }
    if (cursor) {
      this.jumpList.push(cursor);
    }
  }

  /** Whether there are entries to jump back to */
  canJumpBack(): boolean {
    return this.jumpList.canGoBack();
  }

  /** Whether there are entries to jump forward to */
  canJumpForward(): boolean {
    return this.jumpList.canGoForward();
  }

  // ── CRDT Log & Replay ─────────────────────────────────────────

  /**
   * Enable CRDT operation logging. Captures the current editor state as
   * the initial snapshot and begins recording every subsequent edit.
   * Returns the log instance.
   */
  enableCrdtLog(): CrdtLog {
    if (!this.crdtLog) {
      this.crdtLog = new CrdtLog();
    }
    this.crdtLog.setInitialState(this.toJSON().blocks);
    return this.crdtLog;
  }

  /** Get the CRDT log, or null if not enabled */
  getCrdtLog(): CrdtLog | null {
    return this.crdtLog;
  }

  /** Whether replay mode is currently active */
  get isReplayActive(): boolean {
    return this._replayActive;
  }

  /**
   * Show the replay bar UI at the bottom of the editor.
   * Automatically enables the CRDT log if not already enabled.
   */
  showReplayUI(): void {
    if (!this.crdtLog) this.enableCrdtLog();
    if (this._replayUI) return;

    this._replayUI = new ReplayUI(this.root, {
      onSeek: (pos) => this.replaySeekTo(pos),
      onPlay: () => this.replayPlay(),
      onPause: () => this.replayPause(),
      onStepForward: () => this.replayStepForward(),
      onStepBackward: () => this.replayStepBackward(),
      onExit: () => this.exitReplayMode(),
      getIsPlaying: () => this._replayTimer !== null,
      getCurrentPosition: () => this._replayPosition,
      getTotalOperations: () => this.crdtLog?.getOperationCount() ?? 0,
    });

    this.enterReplayMode();
  }

  /** Hide the replay bar UI */
  hideReplayUI(): void {
    this.exitReplayMode();
  }

  /** Enter replay mode: save state, disable editing */
  private enterReplayMode(): void {
    if (this._replayActive) return;
    if (!this.crdtLog) return;

    // Save current state so we can restore on exit
    this._replaySavedState = this.toJSON().blocks;
    this._replayActive = true;
    this._replayPosition = this.crdtLog.getOperationCount();

    // Disable editing
    this.root.classList.add("blx-replay-mode");
    for (const ctrl of this.controllers) {
      const el = ctrl.container.querySelector("[contenteditable]");
      if (el) (el as HTMLElement).contentEditable = "false";
    }
  }

  /** Exit replay mode: restore saved state, re-enable editing */
  private exitReplayMode(): void {
    this.replayPause();

    if (this._replaySavedState && this._replayActive) {
      // Restore editor to the state it was in when replay began
      this.loadBlockState(this._replaySavedState);
    }

    this._replayActive = false;
    this._replaySavedState = null;
    this._replayPosition = 0;
    this.root.classList.remove("blx-replay-mode");

    // Re-enable editing
    for (const ctrl of this.controllers) {
      const el = ctrl.container.querySelector("[contenteditable]");
      if (el) (el as HTMLElement).contentEditable = "true";
    }

    if (this._replayUI) {
      this._replayUI.destroy();
      this._replayUI = null;
    }
  }

  /** Seek to a specific position in the CRDT log */
  private replaySeekTo(position: number): void {
    if (!this.crdtLog || !this._replayActive) return;

    const total = this.crdtLog.getOperationCount();
    const target = Math.max(0, Math.min(position, total));

    if (target === this._replayPosition) return;

    if (target > this._replayPosition) {
      // Apply operations forward
      for (let i = this._replayPosition; i < target; i++) {
        const op = this.crdtLog.getOperation(i);
        if (op) this.applyCrdtOperation(op, "forward");
      }
    } else {
      // Revert operations backward
      for (let i = this._replayPosition - 1; i >= target; i--) {
        const op = this.crdtLog.getOperation(i);
        if (op) this.applyCrdtOperation(op, "backward");
      }
    }

    this._replayPosition = target;

    // Disable contentEditable on any newly created blocks
    for (const ctrl of this.controllers) {
      const el = ctrl.container.querySelector("[contenteditable]");
      if (el) (el as HTMLElement).contentEditable = "false";
    }

    // Render remote cursors for all peers at this replay position
    this.renderReplayCursors();
  }

  /** Render peer cursors based on the current replay position */
  private renderReplayCursors(): void {
    const cursors = this.computeReplayCursors(this._replayPosition);

    // Group by blockId
    const byBlock = new Map<string, RemoteCursor[]>();
    for (const c of cursors) {
      let list = byBlock.get(c.blockId);
      if (!list) {
        list = [];
        byBlock.set(c.blockId, list);
      }
      list.push(c);
    }

    for (const ctrl of this.controllers) {
      const ce = ctrl.contentEditable;
      if (!ce) continue;
      const blockCursors = byBlock.get(ctrl.getBlock().id);
      if (blockCursors && blockCursors.length > 0) {
        renderRemoteCursors(ce, blockCursors);
      } else {
        clearRemoteCursors(ce);
      }
    }
  }

  /** Step one operation forward in replay */
  private replayStepForward(): void {
    if (!this.crdtLog) return;
    if (this._replayPosition < this.crdtLog.getOperationCount()) {
      this.replaySeekTo(this._replayPosition + 1);
      this._replayUI?.update();
    }
  }

  /** Step one operation backward in replay */
  private replayStepBackward(): void {
    if (this._replayPosition > 0) {
      this.replaySeekTo(this._replayPosition - 1);
      this._replayUI?.update();
    }
  }

  /** Start auto-playing operations */
  private replayPlay(): void {
    if (this._replayTimer !== null) return;
    this._replayTimer = setInterval(() => {
      if (!this.crdtLog || this._replayPosition >= this.crdtLog.getOperationCount()) {
        this.replayPause();
        this._replayUI?.update();
        return;
      }
      this.replayStepForward();
    }, this._replaySpeed);
  }

  /** Pause auto-play */
  private replayPause(): void {
    if (this._replayTimer !== null) {
      clearInterval(this._replayTimer);
      this._replayTimer = null;
    }
  }

  /** Apply a single CRDT operation in the given direction */
  private applyCrdtOperation(
    op: { actions: UndoAction[] },
    direction: "forward" | "backward",
  ): void {
    this._suppressHistory = true;
    try {
      if (direction === "forward") {
        for (const action of op.actions) {
          this.applyUndoAction(action, "redo");
        }
      } else {
        for (let i = op.actions.length - 1; i >= 0; i--) {
          this.applyUndoAction(op.actions[i], "undo");
        }
      }
    } finally {
      this._suppressHistory = false;
    }
    this.recomputeListIndices();
  }

  /**
   * Replace all blocks in the editor with the given block state.
   * Used by replay to restore state on exit.
   */
  private loadBlockState(blocks: BlockJSON[]): void {
    this._suppressHistory = true;
    try {
      // Remove all existing blocks
      const ids = this.controllers.map((c) => c.getBlock().id);
      for (const id of ids) {
        this.removeBlock(id);
      }
      // Add blocks from state
      for (const blockJson of blocks) {
        this.addBlock(blockFromJSON(blockJson));
      }
    } finally {
      this._suppressHistory = false;
    }
    this.recomputeListIndices();
  }

  // ── Multiplayer / Remote Cursors ─────────────────────────────────

  /**
   * Set the local peer identity. All subsequent CRDT operations will be
   * tagged with this peer ID. Call this before users start editing.
   */
  setLocalPeer(peer: CrdtPeer): void {
    this._localPeer = peer;
    this._peers.set(peer.id, peer);
    this.crdtLog?.setLocalPeerId(peer.id);
  }

  /** Get the local peer, or null if not set */
  getLocalPeer(): CrdtPeer | null {
    return this._localPeer;
  }

  /**
   * Register a remote peer. Their cursor will be rendered when
   * `setRemoteCursor()` is called.
   */
  addPeer(peer: CrdtPeer): void {
    this._peers.set(peer.id, peer);
  }

  /** Remove a remote peer and their cursor */
  removePeer(peerId: string): void {
    this._peers.delete(peerId);
    this._remoteCursors.delete(peerId);
    const timer = this._cursorIdleTimers.get(peerId);
    if (timer) {
      clearTimeout(timer);
      this._cursorIdleTimers.delete(peerId);
    }
    this.scheduleRemoteCursorRender();
  }

  /** Get all registered peers (including local) */
  getPeers(): CrdtPeer[] {
    return Array.from(this._peers.values());
  }

  /**
   * Update a remote peer's cursor position. Pass null blockId to hide the cursor.
   * When endOffset is provided and differs from offset, a selection highlight is rendered.
   */
  setRemoteCursor(
    peerId: string,
    blockId: string | null,
    offset?: number,
    endOffset?: number,
    endBlockId?: string,
  ): void {
    if (!blockId) {
      this._remoteCursors.delete(peerId);
      const existingTimer = this._cursorIdleTimers.get(peerId);
      if (existingTimer) {
        clearTimeout(existingTimer);
        this._cursorIdleTimers.delete(peerId);
      }
    } else {
      const peer = this._peers.get(peerId);
      if (!peer) return;
      this._remoteCursors.set(peerId, {
        peerId,
        displayName: peer.displayName,
        color: peer.color,
        blockId,
        offset: offset ?? 0,
        endOffset,
        endBlockId,
        lastUpdated: Date.now(),
      });

      // Set up idle timer: after 3s, re-render to transition active→idle
      const existingTimer = this._cursorIdleTimers.get(peerId);
      if (existingTimer) clearTimeout(existingTimer);
      this._cursorIdleTimers.set(
        peerId,
        setTimeout(() => {
          this._cursorIdleTimers.delete(peerId);
          this.scheduleRemoteCursorRender();
        }, 3000),
      );
    }
    this.scheduleRemoteCursorRender();
  }

  /** Get all current remote cursor positions */
  getRemoteCursors(): RemoteCursor[] {
    return Array.from(this._remoteCursors.values());
  }

  /**
   * Apply a remote peer's operation to the editor.
   * This applies the operation, records it in the CRDT log, and updates
   * the remote peer's cursor to the operation's afterCursor.
   */
  applyRemoteOperation(op: CrdtOperation): void {
    // Apply the actions to the editor (suppressing local history)
    this.applyCrdtOperation(op, "forward");

    // Record in the CRDT log
    this.crdtLog?.appendRemote(op);

    // Update the remote peer's cursor
    if (op.peerId && op.afterCursor) {
      this.setRemoteCursor(op.peerId, op.afterCursor.blockId, op.afterCursor.offset);
    }
  }

  /** Schedule a microtask to render remote cursors (batches rapid updates) */
  private scheduleRemoteCursorRender(): void {
    if (this._remoteCursorRenderScheduled) return;
    this._remoteCursorRenderScheduled = true;
    queueMicrotask(() => {
      this._remoteCursorRenderScheduled = false;
      this.renderAllRemoteCursors();
    });
  }

  /** Render remote cursors into all blocks that have them */
  private renderAllRemoteCursors(): void {
    // Build block order index for multi-block range computation
    const blockOrder: string[] = [];
    const ctrlMap = new Map<string, (typeof this.controllers)[number]>();
    for (const ctrl of this.controllers) {
      const id = ctrl.getBlock().id;
      blockOrder.push(id);
      ctrlMap.set(id, ctrl);
    }

    // For each cursor, compute the set of blocks it touches and how
    type BlockHit = {
      cursor: RemoteCursor;
      /** "border" = left-border indicator (multi-block), "single" = inline text cursor/selection */
      mode: "border" | "single";
    };
    const byBlock = new Map<string, BlockHit[]>();

    const addHit = (blockId: string, hit: BlockHit) => {
      let list = byBlock.get(blockId);
      if (!list) { list = []; byBlock.set(blockId, list); }
      list.push(hit);
    };

    for (const cursor of this._remoteCursors.values()) {
      if (cursor.endBlockId) {
        // Block selection — endBlockId being set means block-level selection.
        // When endBlockId === blockId, it's a single-block block selection.
        // When different, it's a multi-block selection spanning a range.
        const startIdx = blockOrder.indexOf(cursor.blockId);
        const endIdx = blockOrder.indexOf(cursor.endBlockId);
        if (startIdx === -1 || endIdx === -1) {
          addHit(cursor.blockId, { cursor, mode: "border" });
          continue;
        }
        const first = Math.min(startIdx, endIdx);
        const last = Math.max(startIdx, endIdx);
        for (let i = first; i <= last; i++) {
          addHit(blockOrder[i], { cursor, mode: "border" });
        }
      } else {
        addHit(cursor.blockId, { cursor, mode: "single" });
      }
    }

    // Render into each block
    for (const ctrl of this.controllers) {
      const block = ctrl.getBlock();
      const ce = ctrl.contentEditable;
      const hits = byBlock.get(block.id);

      if (!hits || hits.length === 0) {
        if (ce) clearRemoteCursors(ce);
        else clearRemoteCursorsFromContainer(ctrl.container);
        continue;
      }

      // Separate border hits (multi-block) from single hits (inline cursor/selection)
      const borderHits = hits.filter((h) => h.mode === "border");
      const singleHits = hits.filter((h) => h.mode === "single");

      // Clear first, then render both types — both render functions clear
      // the block's overlay elements, so we render borders first (they go
      // into the overlay), then inline cursors (which clear+re-add for this block).
      // To avoid conflicts, borders use the block container and inline uses CE.
      if (borderHits.length > 0) {
        renderBlockSelectionBorder(ctrl.container, borderHits.map((h) => h.cursor));
      }
      if (singleHits.length > 0 && ce) {
        renderRemoteCursors(ce, singleHits.map((h) => h.cursor));
      } else if (singleHits.length > 0) {
        // Non-text block with a single-block cursor — show border
        renderBlockSelectionBorder(ctrl.container, singleHits.map((h) => h.cursor));
      }
      if (borderHits.length === 0 && singleHits.length === 0) {
        if (ce) clearRemoteCursors(ce);
        else clearRemoteCursorsFromContainer(ctrl.container);
      }
    }
  }

  /**
   * Compute all peer cursor positions at a given replay position by
   * replaying the operation log. Returns the last known cursor for
   * each peer up to that point.
   */
  private computeReplayCursors(position: number): RemoteCursor[] {
    if (!this.crdtLog) return [];

    const peerCursors = new Map<string, { blockId: string; offset: number }>();

    for (let i = 0; i < position; i++) {
      const op = this.crdtLog.getOperation(i);
      if (!op || !op.peerId || !op.afterCursor) continue;
      peerCursors.set(op.peerId, {
        blockId: op.afterCursor.blockId,
        offset: op.afterCursor.offset,
      });
    }

    const result: RemoteCursor[] = [];
    for (const [peerId, cursor] of peerCursors) {
      const peer = this._peers.get(peerId);
      if (!peer) continue;
      // Verify the block still exists at this replay position
      if (!this.controllerMap.has(cursor.blockId)) continue;
      result.push({
        peerId,
        displayName: peer.displayName,
        color: peer.color,
        blockId: cursor.blockId,
        offset: cursor.offset,
      });
    }

    return result;
  }

  // ── Automerge CRDT ──────────────────────────────────────────────

  /**
   * Enable Automerge CRDT sync. Returns the AutomergeSync instance
   * which provides the sync protocol API (generateSyncMessage,
   * receiveSyncMessage, merge, save/load, etc.).
   *
   * Calling this multiple times returns the same instance.
   */
  enableAutomerge(options?: AutomergeSyncOptions): AutomergeSync {
    if (this._automergeSync) return this._automergeSync;

    this._automergeSync = new AutomergeSync(
      {
        getBlocks: () => this.getBlocks(),
        getBlock: (id) => this.getBlock(id),
        addBlock: (block, index) => {
          this._suppressHistory = true;
          try {
            return this.addBlock(block, index);
          } finally {
            this._suppressHistory = false;
          }
        },
        removeBlock: (id) => {
          this._suppressHistory = true;
          try {
            return this.removeBlock(id);
          } finally {
            this._suppressHistory = false;
          }
        },
        moveBlock: (id, toIndex) => {
          this._suppressHistory = true;
          try {
            return this.moveBlock(id, toIndex);
          } finally {
            this._suppressHistory = false;
          }
        },
        updateBlockContent: (blockId, content, metadata, blockType) => {
          this.updateBlockContent(blockId, content, metadata, blockType);
        },
        replaceAllBlocks: (blocks) => {
          this.replaceAllBlocks(blocks);
        },
        bus: this.bus,
      },
      options,
    );

    this._automergeSync.onRemoteApplied = () => {
      this.customCaret?.recalculate();
    };

    return this._automergeSync;
  }

  /** Get the AutomergeSync instance, or null if not enabled */
  getAutomergeSync(): AutomergeSync | null {
    return this._automergeSync;
  }

  /**
   * Update a block's content, metadata, and optionally type.
   * Suppresses undo history and re-renders with cursor preservation.
   * Used by AutomergeSync for remote changes and by consumers for
   * streaming / progressive content updates.
   */
  updateBlockContent(
    blockId: string,
    content: AttributedString,
    metadata?: Record<string, unknown>,
    blockType?: string,
  ): void {
    const ctrl = this.controllerMap.get(blockId);
    if (!ctrl) return;

    const oldBlock = ctrl.getBlock();
    const effectiveType = blockType ?? oldBlock.type;
    const effectiveMetadata = metadata ?? oldBlock.metadata;

    this._suppressHistory = true;
    try {
      ctrl.updateBlock({
        content,
        metadata: effectiveMetadata,
        type: effectiveType,
      });

      if (effectiveType !== oldBlock.type) {
        // Type changed — full plugin swap required
        ctrl.setPlugin(this.getPlugin(effectiveType));
      } else {
        // Same type — re-render with cursor preservation so remote sync
        // doesn't destroy the user's editing position
        ctrl.rerender();
      }
    } finally {
      this._suppressHistory = false;
    }

    // Emit events so CRDT sync and persistence pipelines pick up the change
    this.bus.emit("block:contentChanged", {
      blockId,
      content,
      metadata: effectiveMetadata,
    });
    if (effectiveType !== oldBlock.type) {
      this.bus.emit("block:typeChanged", {
        blockId,
        oldType: oldBlock.type,
        newType: effectiveType,
      });
    }
  }

  // ── Undo internals ──────────────────────────────────────────────

  /**
   * Apply a single undo action in the given direction.
   * Called with _suppressHistory = true.
   */
  private applyUndoAction(
    action: UndoAction,
    direction: "undo" | "redo",
  ): void {
    switch (action.type) {
      case "contentChange": {
        const state = direction === "undo" ? action.before : action.after;
        const ctrl = this.controllerMap.get(action.blockId);
        if (!ctrl) break;
        // Ensure block is mounted so setPlugin() can re-render
        this.viewport.ensureMounted(action.blockId);
        const oldBlock = ctrl.getBlock();
        ctrl.updateBlock({
          content: state.content,
          metadata: state.metadata,
          type: state.blockType,
        });
        ctrl.setPlugin(this.getPlugin(state.blockType));
        this.bus.emit("block:contentChanged", {
          blockId: action.blockId,
          content: state.content,
          metadata: state.metadata,
        });
        if (state.blockType !== oldBlock.type) {
          this.bus.emit("block:typeChanged", {
            blockId: action.blockId,
            oldType: oldBlock.type,
            newType: state.blockType,
          });
        }
        break;
      }
      case "addBlock": {
        if (direction === "undo") {
          // Undo add = remove
          this.removeBlock(action.block.id);
        } else {
          // Redo add = re-insert
          this.addBlock(
            {
              id: action.block.id,
              type: action.block.type,
              content: action.block.content,
              metadata: action.block.metadata,
            },
            action.index,
          );
        }
        break;
      }
      case "removeBlock": {
        if (direction === "undo") {
          // Undo remove = re-insert
          this.addBlock(
            {
              id: action.block.id,
              type: action.block.type,
              content: action.block.content,
              metadata: action.block.metadata,
            },
            action.index,
          );
        } else {
          // Redo remove = remove again
          this.removeBlock(action.block.id);
        }
        break;
      }
      case "moveBlock": {
        if (direction === "undo") {
          this.moveBlock(action.blockId, action.fromIndex);
        } else {
          this.moveBlock(action.blockId, action.toIndex);
        }
        break;
      }
    }
  }

  /** Record a single undo action (delegates to compound group if active) */
  private recordUndoAction(
    action: UndoAction,
    beforeCursor: CursorState | null,
    afterCursor: CursorState | null,
  ): void {
    this.undoManager.record(action, beforeCursor, afterCursor);
    this.crdtLog?.record(action, beforeCursor, afterCursor);
    this.emitHistoryChanged();
  }

  /** Create a snapshot of a block for undo storage */
  private snapshotBlock(block: Block): BlockSnapshot {
    return {
      id: block.id,
      type: block.type,
      content: block.content, // immutable, safe to reference
      metadata: { ...block.metadata },
    };
  }

  /** Get the current cursor state, or null if nothing is focused */
  private getCursorState(): CursorState | null {
    const focusedId = this.getFocusedBlockId();
    if (!focusedId) return null;
    const ctrl = this.controllerMap.get(focusedId);
    if (!ctrl) return null;
    const offset = ctrl.getCursorOffset() ?? 0;
    return { blockId: focusedId, offset };
  }

  /** Save the current cursor so it can be restored after an overlay is dismissed. */
  saveOverlayCursor(): void {
    this._preOverlayCursor = this.getCursorState()
      ?? (this._lastFocusedBlockId
        ? { blockId: this._lastFocusedBlockId, offset: 0 }
        : null);
  }

  /** Restore focus to the position saved before an overlay opened, then clear it. */
  restoreOverlayCursor(): void {
    const saved = this._preOverlayCursor;
    this._preOverlayCursor = null;
    if (!saved) return;
    this.focusBlock(saved.blockId, saved.offset);
  }

  /** Emit historyChanged event with current canUndo/canRedo state */
  private emitHistoryChanged(): void {
    this.bus.emit("editor:historyChanged", {
      canUndo: this.undoManager.canUndo(),
      canRedo: this.undoManager.canRedo(),
    });
  }

  /** Listen to block:contentChanged to record transaction-based content changes */
  private setupUndoContentListener(): void {
    this.bus.on("block:contentChanged", (payload) => {
      // Track last edit position (always, even during undo/redo replay)
      if (!this._suppressHistory) {
        const editCursor = this.getCursorState();
        if (editCursor) {
          this._lastEditPosition = editCursor;
        }
      }

      if (this._suppressHistory) return;
      // Only record if we have before state (set by applyTransaction/applyTransactionToBlock)
      if (!payload.previousContent || !payload.previousMetadata) return;
      // Skip if within a compound group (split/merge handle their own recording)
      if (this.undoManager.isGrouping) return;

      const ctrl = this.controllerMap.get(payload.blockId);
      const blockType = ctrl?.getBlock().type ?? "paragraph";

      const beforeCursor: CursorState = {
        blockId: payload.blockId,
        offset: payload.previousCursorOffset ?? 0,
      };
      const afterCursor = this.getCursorState() ?? {
        blockId: payload.blockId,
        offset: payload.content.length,
      };

      this.recordUndoAction(
        {
          type: "contentChange",
          blockId: payload.blockId,
          before: {
            content: payload.previousContent,
            metadata: { ...payload.previousMetadata },
            blockType,
          },
          after: {
            content: payload.content,
            metadata: payload.metadata ? { ...payload.metadata } : { ...payload.previousMetadata },
            blockType,
          },
        },
        beforeCursor,
        afterCursor,
      );
    });
  }

  /** Set up keyboard shortcuts for undo/redo and navigation history */
  private setupUndoShortcuts(): void {
    this.undoKeyHandler = (e: KeyboardEvent) => {
      // Don't intercept when focus is in a native input (e.g. search panel)
      const tag = document.activeElement?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;

      const mod = e.metaKey || e.ctrlKey;

      // Cmd/Ctrl+Z = Undo
      if (mod && !e.altKey && e.key.toLowerCase() === "z" && !e.shiftKey) {
        e.preventDefault();
        this.undo();
        return;
      }

      // Cmd/Ctrl+Shift+Z = Redo  |  Cmd/Ctrl+Y = Redo
      if (
        (mod && !e.altKey && e.key.toLowerCase() === "z" && e.shiftKey) ||
        (mod && !e.altKey && e.key.toLowerCase() === "y" && !e.shiftKey)
      ) {
        e.preventDefault();
        this.redo();
        return;
      }

      // Mod+O = Jump back (cross-platform: both Ctrl and Cmd)
      if (mod && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "o") {
        e.preventDefault();
        this.jumpBack();
        return;
      }

      // Mod+Shift+I = Jump forward (Shift avoids Mod+I = italic conflict)
      if (mod && !e.altKey && e.shiftKey && e.key.toLowerCase() === "i") {
        e.preventDefault();
        this.jumpForward();
        return;
      }
    };

    document.addEventListener("keydown", this.undoKeyHandler);
  }

  /** Track block focus changes for the jumplist */
  private setupJumpListTracking(): void {
    this.bus.on("block:focus", ({ blockId }) => {
      if (this._lastFocusedBlockId && this._lastFocusedBlockId !== blockId) {
        const lastIndex = this.getBlockIndex(this._lastFocusedBlockId);
        const newIndex = this.getBlockIndex(blockId);
        // Record as a jump if the focus moved more than 1 block away
        if (lastIndex >= 0 && newIndex >= 0 && Math.abs(lastIndex - newIndex) > 1) {
          const lastCtrl = this.controllerMap.get(this._lastFocusedBlockId);
          this.jumpList.push({
            blockId: this._lastFocusedBlockId,
            offset: lastCtrl?.getCursorOffset() ?? 0,
          });
        }
      }
      this._lastFocusedBlockId = blockId;
    });
  }

  /** Re-render remote cursors after any DOM change (content, add, remove) and on scroll */
  private setupRemoteCursorRefresh(): void {
    const refresh = () => {
      if (this._remoteCursors.size > 0 && !this._replayActive) {
        this.scheduleRemoteCursorRender();
      }
    };
    this.bus.on("block:contentChanged", refresh);
    this.bus.on("block:added", refresh);
    this.bus.on("block:removed", refresh);
    this.bus.on("block:typeChanged", refresh);

    // Re-render on scroll so overlay positions stay in sync with content.
    // Uses requestAnimationFrame to coalesce rapid scroll events.
    const scrollEl = this.findScrollParent();
    let scrollRaf = 0;
    const onScroll = () => {
      if (scrollRaf) return;
      scrollRaf = requestAnimationFrame(() => {
        scrollRaf = 0;
        refresh();
      });
    };
    scrollEl.addEventListener("scroll", onScroll, { passive: true });
    this._cursorScrollCleanup = () => {
      scrollEl.removeEventListener("scroll", onScroll);
      if (scrollRaf) cancelAnimationFrame(scrollRaf);
    };
  }

  // ── Internal: used by SelectionManager ─────────────────────────────

  /** @internal Apply a pre-computed transaction result to a block */
  applyTransactionToBlock(blockId: string, result: TransactionResult): void {
    const ctrl = this.controllerMap.get(blockId);
    if (!ctrl) return;
    const before = ctrl.getBlock();
    ctrl.updateBlock({ content: result.content, metadata: result.metadata });
    ctrl.setPlugin(this.getPlugin(ctrl.getBlock().type));
    this.bus.emit("block:contentChanged", {
      blockId,
      content: result.content,
      metadata: result.metadata,
      previousContent: before.content,
      previousMetadata: before.metadata,
    });
  }

  // ── Built-in commands ────────────────────────────────────────────

  private registerBuiltInCommands(): void {
    this.commands.register("w", {
      description: "Save",
      handler: () => this.bus.emit("editor:save", {}),
    });
    this.commands.register("q", {
      description: "Close",
      handler: () => this.bus.emit("editor:close", {}),
    });
    this.commands.register("wq", {
      description: "Save and close",
      handler: () => {
        this.bus.emit("editor:save", {});
        this.bus.emit("editor:close", {});
      },
    });
    this.commands.register("search", {
      description: "Find in document",
      handler: () => this.openSearch(),
    });
    this.commands.register("find", {
      description: "Find in document",
      handler: () => this.openSearch(),
    });
    this.commands.register("undo", {
      description: "Undo last change",
      handler: () => this.undo(),
    });
    this.commands.register("redo", {
      description: "Redo last change",
      handler: () => this.redo(),
    });

    // Task commands
    this.commands.register("task", {
      description: "Cycle task status (or set: task todo/progress/done)",
      handler: (args?: string) => {
        const focusId = this.blockSelectFocus ?? this.getFocusedBlockId();
        if (!focusId) return;
        if (args) {
          const STATUS_MAP: Record<string, string> = {
            todo: "todo", progress: "in-progress", done: "done",
            "in-progress": "in-progress",
          };
          const status = STATUS_MAP[args.trim().toLowerCase()];
          if (status) this.setTaskStatusExplicit(focusId, status);
        } else {
          this.cycleTaskStatus(focusId);
        }
      },
    });
    this.commands.register("notask", {
      description: "Remove task status from heading",
      handler: () => {
        const focusId = this.blockSelectFocus ?? this.getFocusedBlockId();
        if (focusId) this.removeTaskStatus(focusId);
      },
    });
    this.commands.register("agenda", {
      description: "Add or edit agenda date",
      handler: () => {
        const focusId = this.blockSelectFocus ?? this.getFocusedBlockId();
        if (focusId) this.openAgendaPickerForBlock(focusId);
      },
    });

    // Fold commands
    this.commands.register("fold", {
      description: "Fold current heading section",
      handler: () => {
        const focusId = this.blockSelectFocus ?? this.getFocusedBlockId();
        if (!focusId) return;
        const headingId = this.foldManager.findOwningHeading(focusId, this.getBlocks());
        if (headingId) this.foldBlock(headingId);
      },
    });
    this.commands.register("unfold", {
      description: "Unfold current heading section",
      handler: () => {
        const focusId = this.blockSelectFocus ?? this.getFocusedBlockId();
        if (!focusId) return;
        const headingId = this.foldManager.findOwningHeading(focusId, this.getBlocks());
        if (headingId) this.unfoldBlock(headingId);
      },
    });
    this.commands.register("foldall", {
      description: "Fold all headings",
      handler: () => this.foldAll(),
    });
    this.commands.register("unfoldall", {
      description: "Unfold all headings",
      handler: () => this.unfoldAll(),
    });
  }

  // ── Cleanup ───────────────────────────────────────────────────────

  destroy(): void {
    delete (this.root as any).__blxEditor;
    this.keySequencer.destroy();
    this.root.removeEventListener("mousedown", this.handleMouseDown);
    if (this.clickContainer) {
      this.clickContainer.removeEventListener("mousedown", this.handleClickContainerMouseDown);
      this.clickContainer = null;
    }
    this.teardownLinkClickHandler();
    setBlockRefRenderCallback(undefined);
    document.removeEventListener("keydown", this.handleEditorKeyDown);
    if (this.editorMode !== "insert") {
      this.exitToInsertModeSilent();
    }
    this.closeSlashMenu();
    if (this.slashMenu) {
      this.slashMenu.destroy();
      this.slashMenu = null;
    }
    this.closeEmojiPicker();
    if (this.emojiPicker) {
      this.emojiPicker.destroy();
      this.emojiPicker = null;
    }
    this.closeAutoComplete();
    if (this.autoCompleteMenu) {
      this.autoCompleteMenu.destroy();
      this.autoCompleteMenu = null;
    }
    if (this.dragHandle) {
      this.dragHandle.destroy();
      this.dragHandle = null;
    }
    if (this.blockActionMenu) {
      this.blockActionMenu.destroy();
      this.blockActionMenu = null;
    }
    if (this.customCaret) {
      this.customCaret.destroy();
      this.customCaret = null;
    }
    if (this.blockContextMenu) {
      this.blockContextMenu.destroy();
      this.blockContextMenu = null;
    }
    if (this.clipboardKeyHandler) {
      document.removeEventListener("keydown", this.clipboardKeyHandler);
      this.clipboardKeyHandler = null;
    }
    this.teardownInlineToolbar();
    this.floatingScroll.destroy();
    if (this.searchUI) {
      this.searchUI.destroy();
      this.searchUI = null;
    }
    if (this.searchKeyHandler) {
      document.removeEventListener("keydown", this.searchKeyHandler);
      this.searchKeyHandler = null;
    }
    if (this.undoKeyHandler) {
      document.removeEventListener("keydown", this.undoKeyHandler);
      this.undoKeyHandler = null;
    }
    this.undoManager.clear();
    this.jumpList.clear();
    this.replayPause();
    if (this._replayUI) {
      this._replayUI.destroy();
      this._replayUI = null;
    }
    this.crdtLog = null;
    this._replayActive = false;
    this._replaySavedState = null;
    if (this._automergeSync) {
      this._automergeSync.destroy();
      this._automergeSync = null;
    }
    this._localPeer = null;
    this._peers.clear();
    this._remoteCursors.clear();
    for (const timer of this._cursorIdleTimers.values()) clearTimeout(timer);
    this._cursorIdleTimers.clear();
    if (this._cursorScrollCleanup) {
      this._cursorScrollCleanup();
      this._cursorScrollCleanup = null;
    }
    this.blurNonTextBlock();
    this.removeImageDropZone();
    this.imageDropZone = null;
    this.removeDropRejectOverlay();
    this.dropRejectOverlay = null;
    // Clean up table of contents
    for (const unsub of this.tocUnsubs) unsub();
    this.tocUnsubs = [];
    if (this.toc) {
      this.toc.destroy();
      this.toc = null;
    }
    // Clean up mouse drag listeners if active
    if (this.mouseDragActive) {
      this.stopDragAutoScroll();
      document.removeEventListener("mousemove", this.handleMouseDrag);
      document.removeEventListener("mouseup", this.handleMouseDragEnd);
      this.mouseDragActive = false;
    }
    this.viewport.destroy();
    for (const ctrl of this.controllers) {
      ctrl.destroy();
    }
    this.controllers = [];
    this.controllerMap.clear();
    this.goalX = null;
    if (this.hashChangeHandler) {
      window.removeEventListener("hashchange", this.hashChangeHandler);
      this.hashChangeHandler = null;
    }
    this.bus.clear();
    this.root.innerHTML = "";
    this.bus.emit("editor:destroyed", {});
  }

  // ── Private ───────────────────────────────────────────────────────

  private setupHashNavigation(): void {
    // Navigate on initial load if hash present
    this.navigateToHash();
    // Listen for hash changes
    this.hashChangeHandler = () => this.navigateToHash();
    window.addEventListener("hashchange", this.hashChangeHandler);
  }

  private navigateToHash(): void {
    const hash = window.location.hash.slice(1); // strip leading #
    if (!hash) return;
    this.scrollToBlock(hash, true);
  }

  /** Unsub callbacks for ToC event subscriptions */
  private tocUnsubs: (() => void)[] = [];

  private setupTableOfContents(): void {
    this.toc = new TableOfContents(
      this.root,
      () => this.getBlocks(),
      (blockId) => this.scrollToBlock(blockId, true),
    );

    // Update ToC on structural changes
    const tocUpdate = () => this.toc?.update();

    this.tocUnsubs.push(
      this.bus.on("block:added", tocUpdate),
      this.bus.on("block:removed", tocUpdate),
      this.bus.on("block:moved", tocUpdate),
      this.bus.on("block:typeChanged", tocUpdate),
      this.bus.on("block:contentChanged", ({ blockId }) => {
        const block = this.getBlock(blockId);
        if (block && block.type === "heading") {
          this.toc?.update();
        }
      }),
    );
  }

  private setupEventHandlers(): void {
    this.bus.on("block:split", ({ blockId, offset }) => {
      this.goalX = null;
      this.handleSplit(blockId, offset);
    });

    this.bus.on("block:merge", ({ blockId, direction }) => {
      this.goalX = null;
      this.handleMerge(blockId, direction);
    });

    this.bus.on("block:focus", ({ blockId, offset, caretX }) => {
      this.handleFocusNavigation(blockId, offset, caretX);
    });

    this.bus.on("block:convertType", ({ blockId, newType, metadata }) => {
      this.goalX = null;
      this.changeBlockType(blockId, newType, metadata);
      const plugin = this.getPlugin(newType);
      if (!plugin.hasTextContent) {
        // Non-text block: create an empty paragraph after and focus it
        const index = this.getBlockIndex(blockId);
        const newBlock = this.addBlock("paragraph", index + 1);
        this.focusBlock(newBlock.id, 0);
      } else {
        this.focusBlock(blockId, 0);
      }
    });

    this.bus.on("block:added", () => {
      this.recomputeListIndices();
    });

    this.bus.on("block:removed", () => {
      this.recomputeListIndices();
    });

    this.bus.on("block:moved", () => {
      this.recomputeListIndices();
    });

    this.bus.on("block:typeChanged", () => {
      this.recomputeListIndices();
    });

    this.bus.on("block:contentChanged", ({ blockId }) => {
      this.goalX = null;
      // Hide gutter widgets when the user is typing
      this.dragHandle?.hide();
      this.blockActionMenu?.hide();
      // If the edited block is off-screen (user scrolled away from a
      // selection and typed), scroll back so the edit is visible and
      // re-evaluate the selection to restore the inline toolbar.
      const ctrl = this.controllerMap.get(blockId);
      if (ctrl) {
        const rect = ctrl.container.getBoundingClientRect();
        if (rect.bottom < 0 || rect.top > window.innerHeight) {
          ctrl.container.scrollIntoView({ behavior: "instant", block: "nearest" });
          this.handleSelectionChange();
        }
      }
    });

    this.bus.on("block:checklistToggled", ({ blockId, checked }) => {
      this.cascadeChecklistToggle(blockId, checked);
      if (checked) {
        this.moveCompletedChecklistToBottom(blockId);
      } else {
        this.moveUncheckedTaskToTop(blockId);
      }
    });

    // Block nesting (Tab/Shift+Tab)
    this.bus.on("block:indent", ({ blockId }) => {
      this.handleIndent(blockId);
      this.recomputeListIndices();
    });
    this.bus.on("block:outdent", ({ blockId }) => {
      this.handleOutdent(blockId);
      this.recomputeListIndices();
    });

    // Block selection (Shift+Arrow across blocks)
    this.bus.on("block:selectTo", ({ blockId, direction }) => {
      this.handleBlockSelectTo(blockId, direction);
    });

    // Block-level selection mode (Escape from editing)
    this.bus.on("block:enterBlockSelect", ({ blockId }) => {
      this.enterNormalMode(blockId);
    });

    // Block reordering via keyboard (Alt+Arrow)
    this.bus.on("block:moveUp", ({ blockId }) => {
      this.handleBlockMove(blockId, "up");
    });
    this.bus.on("block:moveDown", ({ blockId }) => {
      this.handleBlockMove(blockId, "down");
    });

    // Document-level navigation (Mod+Home/End)
    this.bus.on("block:jumpToDocStart", () => {
      if (this.controllers.length === 0) return;
      this.recordJump();
      const firstId = this.controllers[0].getBlock().id;
      this.focusBlock(firstId, 0);
    });
    this.bus.on("block:jumpToDocEnd", () => {
      if (this.controllers.length === 0) return;
      this.recordJump();
      const lastCtrl = this.controllers[this.controllers.length - 1];
      const lastBlock = lastCtrl.getBlock();
      this.focusBlock(lastBlock.id, lastBlock.content.length);
    });
    this.bus.on("block:selectToDocStart", ({ blockId }) => {
      if (this.controllers.length === 0) return;
      const firstId = this.controllers[0].getBlock().id;
      this.enterVisualBlockFromInsert(blockId, firstId);
    });
    this.bus.on("block:selectToDocEnd", ({ blockId }) => {
      if (this.controllers.length === 0) return;
      const lastId = this.controllers[this.controllers.length - 1].getBlock().id;
      this.enterVisualBlockFromInsert(blockId, lastId);
    });

    // Page navigation (PageUp/PageDown)
    this.bus.on("block:pageUp", ({ blockId }) => {
      this.handlePageJump(blockId, "up");
    });
    this.bus.on("block:pageDown", ({ blockId }) => {
      this.handlePageJump(blockId, "down");
    });

    // Slash command menu
    this.bus.on("block:slashMenu", ({ blockId, query, slashOffset }) => {
      this.openOrUpdateSlashMenu(blockId, query, slashOffset);
    });

    this.bus.on("block:slashClose", ({ blockId }) => {
      if (this.slashMenuBlockId === blockId) {
        this.closeSlashMenu();
      }
    });

    // Emoji picker
    this.bus.on("block:emojiSearch", ({ blockId, query, colonOffset }) => {
      this.openOrUpdateEmojiPicker(blockId, query, colonOffset);
    });

    this.bus.on("block:emojiClose", ({ blockId }) => {
      if (this.emojiBlockId === blockId) {
        this.closeEmojiPicker();
      }
    });

    this.bus.on("block:emojiCommit", ({ blockId, colonOffset, cursorOffset, emoji }) => {
      this.commitEmoji(blockId, colonOffset, cursorOffset, emoji);
    });

    // Agenda date picker (@)
    this.bus.on("block:agendaOpen", ({ blockId, atOffset, role }) => {
      this.openAgendaPicker(blockId, atOffset, role);
    });

    this.bus.on("block:agendaSearch", ({ blockId, query, role }) => {
      if (this.agendaBlockId === blockId && this.agendaPicker?.visible) {
        // If a role prefix was detected, update the picker's role
        if (role) {
          this.agendaPicker.setRole(role);
        }
        this.updateAgendaSearch(query);
      }
    });

    this.bus.on("block:agendaClose", ({ blockId }) => {
      if (this.agendaBlockId === blockId) {
        this.closeAgendaPicker();
      }
    });

    this.bus.on("block:agendaAutoConfirm", ({ blockId, query, role }) => {
      if (this.agendaBlockId === blockId && this.agendaPicker?.visible) {
        // Update role and search, then auto-confirm the first suggestion
        if (role) {
          this.agendaPicker.setRole(role);
        }
        this.updateAgendaSearch(query);
        // Confirm the current/first suggestion (like pressing Enter)
        this.agendaPicker.confirmSelection();
      }
    });

    this.bus.on("block:agendaEdit", ({ blockId, date }) => {
      this.openAgendaPickerForEdit(blockId, date);
    });

    // Autocomplete menu ([[)
    this.bus.on("block:autoCompleteMenu", ({ blockId, query, bracketOffset }) => {
      this.openOrUpdateAutoComplete(blockId, query, bracketOffset);
    });

    this.bus.on("block:autoCompleteClose", ({ blockId }) => {
      if (this.autoCompleteBlockId === blockId) {
        this.closeAutoComplete();
      }
    });

    this.bus.on("block:blur", ({ blockId }) => {
      if (this.slashMenuBlockId === blockId) {
        // Delay to allow mousedown on menu items to fire first
        setTimeout(() => {
          if (this.slashMenuBlockId === blockId) {
            this.closeSlashMenu();
          }
        }, 150);
      }
      if (this.emojiBlockId === blockId) {
        setTimeout(() => {
          if (this.emojiBlockId === blockId) {
            this.closeEmojiPicker();
          }
        }, 150);
      }
      if (this.autoCompleteBlockId === blockId) {
        setTimeout(() => {
          if (this.autoCompleteBlockId === blockId) {
            this.closeAutoComplete();
          }
        }, 150);
      }
      if (this.agendaBlockId === blockId) {
        setTimeout(() => {
          if (this.agendaBlockId === blockId) {
            // Don't close if focus moved to a form control inside the picker
            // (e.g. repeat config inputs, selects, checkboxes)
            if (this.agendaPicker?.isInteracting()) {
              return;
            }
            this.closeAgendaPicker();
          }
        }, 150);
      }
    });

    // Clear goalX on mouse interaction (click repositions caret)
    this.root.addEventListener("mousedown", this.handleMouseDown);

    // Optional outer click container (e.g. scroll host)
    if (this.options?.clickContainer) {
      this.clickContainer = this.options.clickContainer;
      this.clickContainer.addEventListener("mousedown", this.handleClickContainerMouseDown);
    }

    // Document-level keydown for block selection mode (blocks don't receive events when blurred)
    document.addEventListener("keydown", this.handleEditorKeyDown);
  }

  private handleClickContainerMouseDown = (e: MouseEvent): void => {
    const target = e.target as HTMLElement;
    // Only handle clicks outside the editor root — let the editor's own
    // handleMouseDown deal with clicks inside.
    if (target.closest(".blx-editor")) return;
    e.preventDefault();
    this.focusAtPoint(e.clientX, e.clientY);
  };

  private handleMouseDown = (e: MouseEvent): void => {
    this.goalX = null;
    this.blurNonTextBlock();

    // Don't exit block selection when clicking gutter widgets (action button / drag handle)
    // — these need the selection to operate on all selected blocks.
    const target = e.target as HTMLElement;
    const isGutterClick = target.closest?.(".blx-action-btn") || target.closest?.(".blx-drag-handle");
    if (this.editorMode !== "insert" && !isGutterClick) {
      this.exitToInsertModeSilent();
    }

    // Track which block the mousedown occurred in for drag-to-select
    const blockEl = target.closest?.(".blx-block") as HTMLElement | null;
    if (blockEl?.dataset.blockId) {
      this.mouseDragAnchorBlockId = blockEl.dataset.blockId;
      this.mouseDragActive = true;
      document.addEventListener("mousemove", this.handleMouseDrag);
      document.addEventListener("mouseup", this.handleMouseDragEnd);

      // Check if clicked block is a non-text block (image, youtube, hr)
      const clickedBlockId = blockEl.dataset.blockId;
      const clickedCtrl = this.controllerMap.get(clickedBlockId);
      if (clickedCtrl) {
        const clickedPlugin = this.getPlugin(clickedCtrl.getBlock().type);
        if (!clickedPlugin.hasTextContent && clickedCtrl.getBlock().type !== "table") {
          // Don't interfere if the click landed on an interactive element inside
          // the block (e.g. caption input, URL input, upload button)
          const isInteractive = target.tagName === "INPUT" || target.tagName === "BUTTON" ||
            target.tagName === "TEXTAREA" || target.isContentEditable;
          if (!isInteractive) {
            this.focusNonTextBlock(clickedBlockId);
          }
        } else if (clickedPlugin.hasTextContent) {
          const ce = clickedCtrl.contentEditable;
          if (ce) {
            const outsideCe = !ce.contains(target);
            let inCePadding = false;
            if (!outsideCe) {
              const style = getComputedStyle(ce);
              const ceRect = ce.getBoundingClientRect();
              const pt = parseFloat(style.paddingTop) || 0;
              const pb = parseFloat(style.paddingBottom) || 0;
              inCePadding = e.clientY < ceRect.top + pt || e.clientY > ceRect.bottom - pb;
            }
            if (outsideCe || inCePadding) {
              e.preventDefault();
              this.viewport.ensureMounted(clickedBlockId);
              clickedCtrl.focusAtPoint(e.clientX, e.clientY);
            }
          }
        }
      }
    } else if (!isGutterClick && (this.blocksContainer.contains(target) || target === this.root)) {
      // Click landed outside any block (gap between blocks, empty space
      // below, or the root itself). We check blocksContainer and root
      // so we don't steal focus from editor UI widgets.
      this.handleEmptyAreaClick(e);
    }
  };

  private handleMouseDrag = (e: MouseEvent): void => {
    if (!this.mouseDragActive || !this.mouseDragAnchorBlockId) return;

    // Cache mouse position for the auto-scroll RAF tick
    this._lastDragMouseX = e.clientX;
    this._lastDragMouseY = e.clientY;

    this.updateDragBlockUnderMouse(e.clientX, e.clientY, e);
  };

  /**
   * Detect the block under the given viewport coordinates and update
   * selection. Called from both mousemove (with event) and the auto-scroll
   * RAF tick (without event).
   */
  private updateDragBlockUnderMouse(clientX: number, clientY: number, e?: MouseEvent): void {
    if (!this.mouseDragAnchorBlockId) return;

    const el = document.elementFromPoint(clientX, clientY);
    const blockEl = el?.closest?.(".blx-block") as HTMLElement | null;
    if (!blockEl) return;

    const currentBlockId = blockEl.dataset.blockId;
    if (!currentBlockId) return;

    if (currentBlockId !== this.mouseDragAnchorBlockId) {
      // Mouse has crossed into a different block
      if (this.editorMode === "insert") {
        // Save the text selection anchor before clearing it
        const anchorCtrl = this.controllerMap.get(this.mouseDragAnchorBlockId);
        this.mouseDragAnchorOffset = anchorCtrl?.getCursorOffset() ?? 0;

        // Enter visual block mode directly
        window.getSelection()?.removeAllRanges();
        if (document.activeElement instanceof HTMLElement) {
          document.activeElement.blur();
        }
        this.blockSelectAnchor = this.mouseDragAnchorBlockId;
        this.blockSelectFocus = currentBlockId;
        this.setMode("visualBlock");
        // Start auto-scrolling once we enter block selection
        this.startDragAutoScroll();
      } else {
        // Update focus to the new block
        this.blockSelectFocus = currentBlockId;
      }

      // Suppress native text selection extension
      e?.preventDefault();

      this.applyBlockSelectionCSS();
      this.bus.emit("selection:blockSelect", { state: this.buildMultiBlockSelection() });
    } else if (this.editorMode !== "insert") {
      // Mouse moved back to anchor block — restore in-block selection
      this.stopDragAutoScroll();
      this.exitToInsertModeSilent();
      if (e) this.restoreDragSelection(this.mouseDragAnchorBlockId!, e);
    } else if (this.mouseDragAnchorOffset !== null && e) {
      // Still dragging within anchor block after returning from block selection —
      // keep updating the text selection from the saved anchor to the mouse position
      this.restoreDragSelection(this.mouseDragAnchorBlockId, e);
    }
  }

  /** Find the nearest scrollable ancestor of the editor root. */
  private findScrollParent(): HTMLElement {
    let el: HTMLElement | null = this.root;
    while (el) {
      const style = getComputedStyle(el);
      if (/(auto|scroll)/.test(style.overflowY) && el.scrollHeight > el.clientHeight) {
        return el;
      }
      el = el.parentElement;
    }
    return document.documentElement;
  }

  /** Start a RAF loop that auto-scrolls when the mouse is near viewport edges. */
  private startDragAutoScroll(): void {
    this.stopDragAutoScroll();
    const scrollEl = this.findScrollParent();

    const tick = () => {
      if (!this.mouseDragAnchorBlockId) return;

      const rect = scrollEl.getBoundingClientRect();
      const edgeZone = 80; // px from edge to trigger scroll
      const maxSpeed = 10; // max px per frame (deliberately gentle)
      const mouseY = this._lastDragMouseY;

      let scrolled = false;
      if (mouseY < rect.top + edgeZone) {
        const ratio = Math.max(0, Math.min(1, 1 - (mouseY - rect.top) / edgeZone));
        const delta = Math.ceil(maxSpeed * ratio);
        if (delta > 0) {
          scrollEl.scrollTop -= delta;
          scrolled = true;
        }
      } else if (mouseY > rect.bottom - edgeZone) {
        const ratio = Math.max(0, Math.min(1, 1 - (rect.bottom - mouseY) / edgeZone));
        const delta = Math.ceil(maxSpeed * ratio);
        if (delta > 0) {
          scrollEl.scrollTop += delta;
          scrolled = true;
        }
      }

      // After scrolling, re-detect block under mouse and update selection
      // (the DOM moved but the mouse didn't, so mousemove won't fire)
      if (scrolled) {
        this.updateDragBlockUnderMouse(this._lastDragMouseX, this._lastDragMouseY);
      }

      this.dragScrollRAF = requestAnimationFrame(tick);
    };
    this.dragScrollRAF = requestAnimationFrame(tick);
  }

  /** Stop the drag auto-scroll RAF loop. */
  private stopDragAutoScroll(): void {
    if (this.dragScrollRAF !== null) {
      cancelAnimationFrame(this.dragScrollRAF);
      this.dragScrollRAF = null;
    }
  }

  /**
   * Re-focus the anchor block and create a text selection from the saved
   * anchor offset to the position under the mouse cursor.
   */
  private restoreDragSelection(blockId: string, e: MouseEvent): void {
    const ctrl = this.controllerMap.get(blockId);
    if (!ctrl) return;

    const ce = ctrl.contentEditable;
    if (!ce) return;

    // Ensure the block is mounted and focused
    this.viewport.ensureMounted(blockId);
    if (document.activeElement !== ce) {
      ce.focus();
    }

    const anchorOffset = this.mouseDragAnchorOffset ?? 0;

    // Get the caret position at the mouse coordinates
    const caretRange = document.caretRangeFromPoint?.(e.clientX, e.clientY);
    if (!caretRange || !ce.contains(caretRange.startContainer)) {
      // Fallback: just place cursor at the saved anchor
      ctrl.focus(anchorOffset);
      return;
    }

    // Compute the focus offset from the caret range
    const preRange = document.createRange();
    preRange.selectNodeContents(ce);
    preRange.setEnd(caretRange.startContainer, caretRange.startOffset);
    const focusOffset = preRange.toString().length;

    if (focusOffset === anchorOffset) {
      // Collapsed — just place cursor
      ctrl.focus(anchorOffset);
      return;
    }

    // Create selection from anchor to focus. We use Selection.setBaseAndExtent
    // which allows anchor and focus to be in different order (supporting both
    // forward and backward selections).
    const anchorPos = this.findTextPosition(ce, anchorOffset);
    const focusPos = { node: caretRange.startContainer, offset: caretRange.startOffset };
    if (!anchorPos.node) return;

    const sel = window.getSelection();
    if (!sel) return;
    sel.setBaseAndExtent(anchorPos.node, anchorPos.offset, focusPos.node, focusPos.offset);
  }

  /**
   * Walk text nodes within a container and find the DOM node + offset
   * for a given character offset.
   */
  private findTextPosition(container: HTMLElement, offset: number): { node: Node | null; offset: number } {
    const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
    let remaining = offset;
    let node = walker.nextNode();

    while (node) {
      const len = node.textContent?.length ?? 0;
      if (remaining <= len) {
        return { node, offset: remaining };
      }
      remaining -= len;
      node = walker.nextNode();
    }

    // Past end — position at end of last text node
    const lastChild = container.lastChild;
    if (lastChild?.nodeType === Node.TEXT_NODE) {
      return { node: lastChild, offset: lastChild.textContent?.length ?? 0 };
    }

    return { node: container, offset: 0 };
  }

  private handleMouseDragEnd = (): void => {
    this.stopDragAutoScroll();
    this.mouseDragActive = false;
    this.mouseDragAnchorBlockId = null;
    this.mouseDragAnchorOffset = null;
    document.removeEventListener("mousemove", this.handleMouseDrag);
    document.removeEventListener("mouseup", this.handleMouseDragEnd);
  };

  private handleSplit(blockId: string, offset: number): void {
    const ctrl = this.controllerMap.get(blockId);
    if (!ctrl) return;

    const block = ctrl.getBlock();
    const isListBlock = block.type === "list";
    const isChecklist = block.type === "checklist";
    const isBlockquote = block.type === "blockquote";
    const indentLevel = typeof block.metadata.indentLevel === "number"
      ? block.metadata.indentLevel
      : 0;

    // Enter on an empty list/task/blockquote block → outdent first, or convert to paragraph
    if ((isListBlock || isChecklist || isBlockquote) && block.content.isEmpty()) {
      if (indentLevel > 0) {
        // Outdent instead of converting to paragraph
        this.handleOutdent(blockId);
        this.customCaret?.suppressAnimation();
        this.focusBlock(blockId, 0);
        return;
      }
      this.changeBlockType(blockId, "paragraph");
      this.customCaret?.suppressAnimation();
      this.focusBlock(blockId, 0);
      return;
    }

    const beforeContent = block.content.slice(0, offset);
    const afterContent = block.content.slice(offset, block.content.length);

    // Begin compound undo group: content change + new block
    if (!this._suppressHistory) {
      this.undoManager.beginGroup({ blockId, offset });
      this.crdtLog?.beginGroup({ blockId, offset });
      const splitAction: UndoAction = {
        type: "contentChange",
        blockId,
        before: { content: block.content, metadata: { ...block.metadata }, blockType: block.type },
        after: { content: beforeContent, metadata: { ...block.metadata }, blockType: block.type },
      };
      this.undoManager.record(
        splitAction,
        { blockId, offset },
        { blockId, offset: beforeContent.length },
      );
      this.crdtLog?.record(
        splitAction,
        { blockId, offset },
        { blockId, offset: beforeContent.length },
      );
    }

    // Update current block with content before cursor
    ctrl.updateBlock({ content: beforeContent });
    ctrl.setPlugin(this.getPlugin(block.type));

    // Emit contentChanged so AutomergeSync propagates the truncated content
    this.bus.emit("block:contentChanged", {
      blockId,
      content: beforeContent,
      metadata: block.metadata,
    });

    // Lists, checklists, and blockquotes continue as the same type; everything else becomes a paragraph
    const newType = (isListBlock || isChecklist || isBlockquote) ? block.type : "paragraph";
    let newMetadata: Record<string, unknown>;
    if (isListBlock || isChecklist || isBlockquote) {
      newMetadata = { ...block.metadata, ...(isChecklist ? { checked: false } : {}) };
    } else {
      newMetadata = this.getPlugin("paragraph").defaultMetadata();
      // Preserve indent level for non-list blocks too
      if (indentLevel > 0) {
        newMetadata.indentLevel = indentLevel;
      }
    }

    const newBlock: Block = {
      id: generateId(),
      type: newType,
      content: afterContent,
      metadata: newMetadata,
    };

    const currentIndex = this.controllers.indexOf(ctrl);
    const added = this.addBlock(newBlock, currentIndex + 1);

    // End compound undo group
    if (!this._suppressHistory) {
      this.undoManager.endGroup({ blockId: added.id, offset: 0 });
      this.crdtLog?.endGroup({ blockId: added.id, offset: 0 });
    }

    // Focus new block at start
    this.customCaret?.suppressAnimation();
    this.focusBlock(added.id, 0);
  }

  private handleMerge(
    blockId: string,
    direction: "backward" | "forward",
  ): void {
    const ctrl = this.controllerMap.get(blockId);
    if (!ctrl) return;

    const index = this.controllers.indexOf(ctrl);

    if (direction === "backward") {
      // Backspace at start of indented block → outdent instead of merging
      const currentBlock = ctrl.getBlock();
      const indentLevel = typeof currentBlock.metadata.indentLevel === "number"
        ? currentBlock.metadata.indentLevel
        : 0;
      if (indentLevel > 0) {
        this.handleOutdent(blockId);
        this.customCaret?.suppressAnimation();
        this.focusBlock(blockId, 0);
        return;
      }

      // Non-paragraph text block → revert to paragraph instead of merging
      if (currentBlock.type !== "paragraph") {
        const currentPlugin = this.getPlugin(currentBlock.type);
        if (currentPlugin.inconvertible) return; // no-op for backspace at start of title
        if (currentPlugin.hasTextContent) {
          this.changeBlockType(blockId, "paragraph");
          this.customCaret?.suppressAnimation();
          this.focusBlock(blockId, 0);
          return;
        }
      }

      // Merge into previous block
      if (index <= 0) return;
      const prevCtrl = this.controllers[index - 1];
      const prevBlock = prevCtrl.getBlock();
      const prevPlugin = this.getPlugin(prevBlock.type);

      // Can't merge into an immovable block (e.g. title)
      if (prevPlugin.immovable) return;

      // If previous block is non-text (e.g. HR), delete it instead of merging
      if (!prevPlugin.hasTextContent) {
        this.removeBlock(prevBlock.id);
        this.customCaret?.suppressAnimation();
        this.focusBlock(blockId, 0);
        return;
      }

      const joinOffset = prevBlock.content.length;
      const merged = prevBlock.content.concat(currentBlock.content);

      // Compound undo: content change on previous block + remove current block
      if (!this._suppressHistory) {
        this.undoManager.beginGroup({ blockId, offset: 0 });
        this.crdtLog?.beginGroup({ blockId, offset: 0 });
        const mergeAction: UndoAction = {
          type: "contentChange",
          blockId: prevBlock.id,
          before: { content: prevBlock.content, metadata: { ...prevBlock.metadata }, blockType: prevBlock.type },
          after: { content: merged, metadata: { ...prevBlock.metadata }, blockType: prevBlock.type },
        };
        this.undoManager.record(
          mergeAction,
          { blockId, offset: 0 },
          { blockId: prevBlock.id, offset: joinOffset },
        );
        this.crdtLog?.record(
          mergeAction,
          { blockId, offset: 0 },
          { blockId: prevBlock.id, offset: joinOffset },
        );
      }

      prevCtrl.updateBlock({ content: merged });
      prevCtrl.setPlugin(this.getPlugin(prevBlock.type));

      // Emit contentChanged so AutomergeSync propagates the merged content
      this.bus.emit("block:contentChanged", {
        blockId: prevBlock.id,
        content: merged,
        metadata: prevBlock.metadata,
      });

      this.removeBlock(blockId);

      if (!this._suppressHistory) {
        this.undoManager.endGroup({ blockId: prevBlock.id, offset: joinOffset });
        this.crdtLog?.endGroup({ blockId: prevBlock.id, offset: joinOffset });
      }

      this.customCaret?.suppressAnimation();
      this.focusBlock(prevBlock.id, joinOffset);
    } else {
      // Immovable blocks can't merge forward (delete at end of title = no-op)
      const currentPlugin = this.getPlugin(ctrl.getBlock().type);
      if (currentPlugin.immovable) return;

      // Merge next block into this one
      if (index >= this.controllers.length - 1) return;
      const nextCtrl = this.controllers[index + 1];
      const nextBlock = nextCtrl.getBlock();
      const nextPlugin = this.getPlugin(nextBlock.type);

      // If next block is non-text (e.g. HR), delete it instead of merging
      if (!nextPlugin.hasTextContent) {
        this.removeBlock(nextBlock.id);
        this.customCaret?.suppressAnimation();
        this.focusBlock(blockId, ctrl.getBlock().content.length);
        return;
      }

      const currentBlock = ctrl.getBlock();
      const joinOffset = currentBlock.content.length;
      const merged = currentBlock.content.concat(nextBlock.content);

      // Compound undo: content change on current block + remove next block
      if (!this._suppressHistory) {
        this.undoManager.beginGroup({ blockId, offset: joinOffset });
        this.crdtLog?.beginGroup({ blockId, offset: joinOffset });
        const fwdMergeAction: UndoAction = {
          type: "contentChange",
          blockId,
          before: { content: currentBlock.content, metadata: { ...currentBlock.metadata }, blockType: currentBlock.type },
          after: { content: merged, metadata: { ...currentBlock.metadata }, blockType: currentBlock.type },
        };
        this.undoManager.record(
          fwdMergeAction,
          { blockId, offset: joinOffset },
          { blockId, offset: joinOffset },
        );
        this.crdtLog?.record(
          fwdMergeAction,
          { blockId, offset: joinOffset },
          { blockId, offset: joinOffset },
        );
      }

      ctrl.updateBlock({ content: merged });
      ctrl.setPlugin(this.getPlugin(currentBlock.type));

      // Emit contentChanged so AutomergeSync propagates the merged content
      this.bus.emit("block:contentChanged", {
        blockId,
        content: merged,
        metadata: currentBlock.metadata,
      });

      this.removeBlock(nextBlock.id);

      if (!this._suppressHistory) {
        this.undoManager.endGroup({ blockId, offset: joinOffset });
        this.crdtLog?.endGroup({ blockId, offset: joinOffset });
      }

      this.customCaret?.suppressAnimation();
      this.focusBlock(blockId, joinOffset);
    }
  }

  private handleFocusNavigation(
    blockId: string,
    offset?: number,
    caretX?: number,
  ): void {
    const ctrl = this.controllerMap.get(blockId);
    if (!ctrl) return;

    const index = this.controllers.indexOf(ctrl);

    if (caretX !== undefined) {
      // Vertical navigation — use sticky goalX
      this.goalX ??= caretX;
    } else {
      // Horizontal navigation — clear goalX
      this.goalX = null;
    }

    if (offset === -1) {
      // Move to previous block
      for (let i = index - 1; i >= 0; i--) {
        const ctrl = this.controllers[i];
        const plugin = this.getPlugin(ctrl.getBlock().type);
        if (plugin.hasTextContent) {
          this.viewport.ensureMounted(ctrl.blockId);
          if (this.goalX !== null) {
            ctrl.focusAtX(this.goalX, "last");
          } else {
            const block = ctrl.getBlock();
            this.focusBlock(block.id, block.content.length);
          }
          break;
        } else if (ctrl.getBlock().type === "table") {
          this.focusTableCell(ctrl.getBlock().id, "up");
          break;
        } else {
          // Non-text block: select it visually
          this.focusNonTextBlock(ctrl.getBlock().id);
          break;
        }
      }
    } else if (offset === 1) {
      // Move to next block
      let found = false;
      for (let i = index + 1; i < this.controllers.length; i++) {
        const ctrl = this.controllers[i];
        const plugin = this.getPlugin(ctrl.getBlock().type);
        if (plugin.hasTextContent) {
          this.viewport.ensureMounted(ctrl.blockId);
          if (this.goalX !== null) {
            ctrl.focusAtX(this.goalX, "first");
          } else {
            this.focusBlock(ctrl.getBlock().id, 0);
          }
          found = true;
          break;
        } else if (ctrl.getBlock().type === "table") {
          this.focusTableCell(ctrl.getBlock().id, "down");
          found = true;
          break;
        } else {
          // Non-text block: select it visually
          this.focusNonTextBlock(ctrl.getBlock().id);
          found = true;
          break;
        }
      }
      if (!found) {
        const block = ctrl.getBlock();
        if (block.content.length > 0) {
          // Last block with content — create a new empty paragraph below
          const newBlock = this.addBlock("paragraph", index + 1);
          this.focusBlock(newBlock.id, 0);
        } else {
          // Last block is empty — just move cursor to end
          this.focusBlock(block.id, block.content.length);
        }
      }
    }
  }

  // ── Block nesting ─────────────────────────────────────────────

  private static MAX_INDENT_LEVEL = 3;

  private handleIndent(blockId: string): void {
    const ctrl = this.controllerMap.get(blockId);
    if (!ctrl) return;

    // Plugin must opt in to indentation (default: true)
    const plugin = this.getPlugin(ctrl.getBlock().type);
    if (plugin.indentable === false) return;

    const block = ctrl.getBlock();
    const currentLevel = typeof block.metadata.indentLevel === "number"
      ? block.metadata.indentLevel
      : 0;

    // Cannot indent past max level
    if (currentLevel >= Editor.MAX_INDENT_LEVEL) return;

    // Cannot indent deeper than previous sibling's level + 1
    const index = this.controllers.indexOf(ctrl);
    if (index > 0) {
      const prevBlock = this.controllers[index - 1].getBlock();
      const prevLevel = typeof prevBlock.metadata.indentLevel === "number"
        ? prevBlock.metadata.indentLevel
        : 0;
      if (currentLevel >= prevLevel + 1) return;
    }
    // First block has no sibling constraint — only the max level applies

    const newLevel = currentLevel + 1;
    const tx = new Transaction(blockId).setMetadata("indentLevel", newLevel);
    ctrl.applyTransaction(tx);
  }

  private handleOutdent(blockId: string): void {
    const ctrl = this.controllerMap.get(blockId);
    if (!ctrl) return;

    // Plugin must opt in to indentation (default: true)
    const plugin = this.getPlugin(ctrl.getBlock().type);
    if (plugin.indentable === false) return;

    const block = ctrl.getBlock();
    const currentLevel = typeof block.metadata.indentLevel === "number"
      ? block.metadata.indentLevel
      : 0;

    // Cannot outdent at level 0
    if (currentLevel <= 0) return;

    const newLevel = currentLevel - 1;
    const tx = new Transaction(blockId).setMetadata("indentLevel", newLevel);
    ctrl.applyTransaction(tx);
  }

  // ── Block selection ────────────────────────────────────────────

  /** Enter normal mode on a single block (Escape from editing) */
  private enterNormalMode(blockId: string): void {
    this.blockSelectAnchor = blockId;
    this.blockSelectFocus = blockId;
    this.setMode("normal");

    // Exit text editing: clear native selection and blur
    window.getSelection()?.removeAllRanges();
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }

    this.applyBlockSelectionCSS();
    this.goalX = null;
    this.bus.emit("selection:blockSelect", { state: this.buildMultiBlockSelection() });
  }

  /** Enter visual block mode from normal mode (v key or shift+arrow) */
  private enterVisualBlockMode(sticky = true): void {
    this.visualBlockSticky = sticky;
    this.setMode("visualBlock");
    // anchor/focus stay the same
    this.applyBlockSelectionCSS();
    this.bus.emit("selection:blockSelect", { state: this.buildMultiBlockSelection() });
  }

  /** Enter visual block mode from insert mode (Shift+Arrow, mouse drag) */
  private enterVisualBlockFromInsert(anchorId: string, focusId: string): void {
    this.blockSelectAnchor = anchorId;
    this.blockSelectFocus = focusId;
    this.visualBlockSticky = false;
    this.setMode("visualBlock");

    window.getSelection()?.removeAllRanges();
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }

    this.applyBlockSelectionCSS();
    this.goalX = null;
    this.bus.emit("selection:blockSelect", { state: this.buildMultiBlockSelection() });
  }

  /** Calculate the approximate number of blocks that fit in a page (viewport) */
  private calculatePageJump(): number {
    const viewportHeight = window.innerHeight;
    if (this.controllers.length === 0) return 10;

    // Sample up to 10 mounted blocks for average height
    let totalHeight = 0;
    let sampleCount = 0;
    for (const ctrl of this.controllers) {
      if (!ctrl.contentRendered) continue;
      totalHeight += ctrl.container.offsetHeight;
      sampleCount++;
      if (sampleCount >= 10) break;
    }

    if (sampleCount === 0 || totalHeight === 0) return 10;
    const avgHeight = totalHeight / sampleCount;
    return Math.max(1, Math.round(viewportHeight / avgHeight));
  }

  /** Handle PageUp/PageDown — jump focus by approximately one viewport of blocks */
  private handlePageJump(blockId: string, direction: "up" | "down"): void {
    const index = this.getBlockIndex(blockId);
    if (index < 0) return;

    this.recordJump();
    const jumpCount = this.calculatePageJump();
    const targetIndex = direction === "up"
      ? Math.max(0, index - jumpCount)
      : Math.min(this.controllers.length - 1, index + jumpCount);

    const targetCtrl = this.controllers[targetIndex];
    const targetBlock = targetCtrl.getBlock();
    const plugin = this.getPlugin(targetBlock.type);

    if (plugin.hasTextContent) {
      this.focusBlock(targetBlock.id, direction === "up" ? 0 : targetBlock.content.length);
    } else {
      this.focusNonTextBlock(targetBlock.id);
    }
    targetCtrl.container.scrollIntoView?.({ behavior: "smooth", block: "center" });
  }

  /** Select all blocks (enter visual block mode spanning first to last) */
  private selectAllBlocks(): void {
    if (this.controllers.length === 0) return;
    const firstId = this.controllers[0].getBlock().id;
    const lastId = this.controllers[this.controllers.length - 1].getBlock().id;
    this.enterVisualBlockFromInsert(firstId, lastId);
  }

  /** Move a block up or down by one position */
  private handleBlockMove(blockId: string, direction: "up" | "down"): void {
    const index = this.getBlockIndex(blockId);
    if (index < 0) return;

    const newIndex = direction === "up" ? index - 1 : index + 1;
    if (newIndex < 0 || newIndex >= this.controllers.length) return;

    this.moveBlock(blockId, newIndex);
    const plugin = this.getPlugin(this.getBlock(blockId)!.type);
    if (plugin.hasTextContent) {
      this.focusBlock(blockId, this.controllerMap.get(blockId)?.getCursorOffset() ?? 0);
    } else {
      this.focusNonTextBlock(blockId);
    }
  }

  private handleBlockSelectTo(blockId: string, direction: "up" | "down"): void {
    if (this.editorMode === "insert") {
      // Enter visual block mode directly from insert
      const index = this.getBlockIndex(blockId);
      const neighborIndex = direction === "up" ? index - 1 : index + 1;
      if (neighborIndex < 0 || neighborIndex >= this.controllers.length) return;

      this.enterVisualBlockFromInsert(blockId, this.controllers[neighborIndex].getBlock().id);
    } else {
      // Already in normal or visual block — extend/contract selection
      if (this.editorMode === "normal") {
        // Transition to visual block mode (transient — shift-based)
        this.visualBlockSticky = false;
        this.setMode("visualBlock");
      }

      const focusIndex = this.getBlockIndex(this.blockSelectFocus!);
      const nextIndex = direction === "up" ? focusIndex - 1 : focusIndex + 1;
      if (nextIndex < 0 || nextIndex >= this.controllers.length) return;

      const nextId = this.controllers[nextIndex].getBlock().id;

      // In visual block mode, allow focus to move freely through and past
      // the anchor (like vim visual mode). No collapsing — the user exits
      // via Escape or v.

      this.blockSelectFocus = nextId;

      // Clear native selection and blur
      window.getSelection()?.removeAllRanges();
      if (document.activeElement instanceof HTMLElement) {
        document.activeElement.blur();
      }

      this.applyBlockSelectionCSS();
      this.goalX = null;

      // Scroll the focus block into view
      this.viewport.scrollIntoView(this.blockSelectFocus!);

      this.bus.emit("selection:blockSelect", { state: this.buildMultiBlockSelection() });
    }
  }

  /** Action dispatch map for normal mode keybindings (single-block) */
  private get normalModeActions(): Record<string, () => void> {
    return {
      moveDown: () => {
        const focusIdx = this.getBlockIndex(this.blockSelectFocus!);
        const neighborIdx = focusIdx + 1;
        if (neighborIdx >= this.controllers.length) return;
        const neighborId = this.controllers[neighborIdx].getBlock().id;
        this.blockSelectAnchor = neighborId;
        this.blockSelectFocus = neighborId;
        this.applyBlockSelectionCSS();
        this.goalX = null;
        this.viewport.scrollIntoView(neighborId);
        this.bus.emit("selection:blockSelect", { state: this.buildMultiBlockSelection() });
      },
      moveUp: () => {
        const focusIdx = this.getBlockIndex(this.blockSelectFocus!);
        const neighborIdx = focusIdx - 1;
        if (neighborIdx < 0) return;
        const neighborId = this.controllers[neighborIdx].getBlock().id;
        this.blockSelectAnchor = neighborId;
        this.blockSelectFocus = neighborId;
        this.applyBlockSelectionCSS();
        this.goalX = null;
        this.viewport.scrollIntoView(neighborId);
        this.bus.emit("selection:blockSelect", { state: this.buildMultiBlockSelection() });
      },
      jumpToFirst: () => {
        if (this.controllers.length === 0) return;
        this.recordJump();
        const targetId = this.controllers[0].getBlock().id;
        this.blockSelectAnchor = targetId;
        this.blockSelectFocus = targetId;
        this.applyBlockSelectionCSS();
        this.goalX = null;
        this.viewport.scrollIntoView(targetId);
        this.bus.emit("selection:blockSelect", { state: this.buildMultiBlockSelection() });
      },
      jumpToLast: () => {
        if (this.controllers.length === 0) return;
        this.recordJump();
        const targetId = this.controllers[this.controllers.length - 1].getBlock().id;
        this.blockSelectAnchor = targetId;
        this.blockSelectFocus = targetId;
        this.applyBlockSelectionCSS();
        this.goalX = null;
        this.viewport.scrollIntoView(targetId);
        this.bus.emit("selection:blockSelect", { state: this.buildMultiBlockSelection() });
      },
      deleteBlock: () => {
        this.deleteBlockSelection();
      },
      changeBlock: () => {
        const focusId = this.blockSelectFocus;
        if (!focusId) return;
        const ctrl = this.controllerMap.get(focusId);
        if (!ctrl) return;
        const block = ctrl.getBlock();
        const plugin = this.getPlugin(block.type);
        if (!plugin.hasTextContent) return;

        // Record content change for undo
        const beforeContent = block.content;
        const emptyContent = AttributedString.empty();
        const beforeCursor = { blockId: focusId, offset: 0 };
        this.recordUndoAction(
          {
            type: "contentChange",
            blockId: focusId,
            before: {
              content: beforeContent,
              metadata: { ...block.metadata },
              blockType: block.type,
            },
            after: {
              content: emptyContent,
              metadata: { ...block.metadata },
              blockType: block.type,
            },
          },
          beforeCursor,
          { blockId: focusId, offset: 0 },
        );

        // Clear the content
        ctrl.updateBlock({ content: emptyContent });
        ctrl.rerender();
        this.bus.emit("block:contentChanged", {
          blockId: focusId,
          content: emptyContent,
          metadata: block.metadata,
        });

        // Enter insert mode
        this.exitToInsertMode(focusId, 0);
      },
      moveBlockUp: () => {
        const selectedIds = this.getSelectedBlockIds();
        if (!selectedIds || selectedIds.length === 0) return;
        const firstIdx = this.getBlockIndex(this.blockSelectFocus!);
        if (firstIdx <= 0) return;
        this.moveBlocks(selectedIds, firstIdx - 1);
        this.applyBlockSelectionCSS();
      },
      moveBlockDown: () => {
        const selectedIds = this.getSelectedBlockIds();
        if (!selectedIds || selectedIds.length === 0) return;
        const lastIdx = this.getBlockIndex(this.blockSelectFocus!);
        if (lastIdx >= this.controllers.length - 1) return;
        this.moveBlocks(selectedIds, lastIdx + 1);
        this.applyBlockSelectionCSS();
      },
      exitToEditing: () => {
        const focusId = this.blockSelectFocus;
        this.exitToInsertModeSilent();
        if (focusId) {
          this.focusBlock(focusId, 0);
        }
      },
      enterEditingAtStart: () => {
        this.exitToInsertMode(this.blockSelectFocus!);
      },
      enterEditingAtEnd: () => {
        const focusId = this.blockSelectFocus!;
        const block = this.getBlock(focusId);
        this.exitToInsertModeSilent();
        if (block) {
          this.focusBlock(focusId, block.content.length);
        }
      },
      newBlockBelow: () => {
        const focusId = this.blockSelectFocus!;
        const block = this.getBlock(focusId)!;
        const index = this.getBlockIndex(focusId);
        this.exitToInsertModeSilent();

        // Respect block type like Enter does
        if (block.type === "list" || block.type === "checklist") {
          const newBlock = this.addBlock({
            id: generateId(),
            type: block.type,
            content: AttributedString.empty(),
            metadata: {
              ...block.metadata,
              ...(block.type === "checklist" ? { checked: false } : {}),
            },
          }, index + 1);
          this.focusBlock(newBlock.id, 0);
        } else {
          const newBlock = this.addBlock("paragraph", index + 1);
          this.focusBlock(newBlock.id, 0);
        }
      },
      newBlockAbove: () => {
        const focusId = this.blockSelectFocus!;
        const block = this.getBlock(focusId)!;
        const index = this.getBlockIndex(focusId);
        this.exitToInsertModeSilent();

        // Respect block type like Enter does
        if (block.type === "list" || block.type === "checklist") {
          const newBlock = this.addBlock({
            id: generateId(),
            type: block.type,
            content: AttributedString.empty(),
            metadata: {
              ...block.metadata,
              ...(block.type === "checklist" ? { checked: false } : {}),
            },
          }, index);
          this.focusBlock(newBlock.id, 0);
        } else {
          const newBlock = this.addBlock("paragraph", index);
          this.focusBlock(newBlock.id, 0);
        }
      },
      joinWithNext: () => {
        const focusId = this.blockSelectFocus!;
        const index = this.getBlockIndex(focusId);
        if (index >= this.controllers.length - 1) return;
        this.handleMerge(focusId, "forward");
        // Stay in normal mode — re-apply CSS since blocks changed
        this.applyBlockSelectionCSS();
      },
      enterVisualBlock: () => {
        this.enterVisualBlockMode();
      },
      extendDown: () => {
        this.handleBlockSelectTo(this.blockSelectFocus!, "down");
      },
      extendUp: () => {
        this.handleBlockSelectTo(this.blockSelectFocus!, "up");
      },
      extendToFirst: () => {
        if (this.controllers.length === 0) return;
        this.enterVisualBlockMode(false);
        const targetId = this.controllers[0].getBlock().id;
        this.blockSelectFocus = targetId;
        this.applyBlockSelectionCSS();
        this.goalX = null;
        this.viewport.scrollIntoView(targetId);
        this.bus.emit("selection:blockSelect", { state: this.buildMultiBlockSelection() });
      },
      extendToLast: () => {
        if (this.controllers.length === 0) return;
        this.enterVisualBlockMode(false);
        const targetId = this.controllers[this.controllers.length - 1].getBlock().id;
        this.blockSelectFocus = targetId;
        this.applyBlockSelectionCSS();
        this.goalX = null;
        this.viewport.scrollIntoView(targetId);
        this.bus.emit("selection:blockSelect", { state: this.buildMultiBlockSelection() });
      },
      indentSelection: () => {
        const selectedIds = this.getSelectedBlockIds();
        if (selectedIds) {
          for (const id of selectedIds) {
            this.handleIndent(id);
          }
          this.recomputeListIndices();
        }
      },
      outdentSelection: () => {
        const selectedIds = this.getSelectedBlockIds();
        if (selectedIds) {
          for (const id of selectedIds) {
            this.handleOutdent(id);
          }
          this.recomputeListIndices();
        }
      },
      toggleChecklist: () => {
        if (this.blockSelectFocus) {
          const block = this.getBlock(this.blockSelectFocus);
          if (block?.type === "heading") {
            this.cycleTaskStatus(this.blockSelectFocus);
          } else {
            this.toggleChecklist(this.blockSelectFocus);
          }
        }
      },
      yankBlock: () => {
        const focusId = this.blockSelectFocus;
        if (!focusId) return;
        const block = this.getBlock(focusId);
        if (block) copyBlocksToClipboard([block]);
      },
      pasteAfter: () => {
        this.pasteBlocksFromClipboard();
      },
      pasteBefore: () => {
        this.pasteBlocksBeforeFromClipboard();
      },
      jumpToLastEdit: () => {
        this.jumpToLastEdit();
      },
      selectAllBlocks: () => {
        this.selectAllBlocks();
      },
      jumpBack: () => {
        this.jumpBack();
      },
      jumpForward: () => {
        this.jumpForward();
      },
      pageUp: () => {
        if (!this.blockSelectFocus) return;
        const index = this.getBlockIndex(this.blockSelectFocus);
        if (index < 0) return;
        this.recordJump();
        const jumpCount = this.calculatePageJump();
        const targetIndex = Math.max(0, index - jumpCount);
        const targetId = this.controllers[targetIndex].getBlock().id;
        this.blockSelectAnchor = targetId;
        this.blockSelectFocus = targetId;
        this.applyBlockSelectionCSS();
        this.goalX = null;
        this.viewport.scrollIntoView(targetId);
        this.bus.emit("selection:blockSelect", { state: this.buildMultiBlockSelection() });
      },
      pageDown: () => {
        if (!this.blockSelectFocus) return;
        const index = this.getBlockIndex(this.blockSelectFocus);
        if (index < 0) return;
        this.recordJump();
        const jumpCount = this.calculatePageJump();
        const targetIndex = Math.min(this.controllers.length - 1, index + jumpCount);
        const targetId = this.controllers[targetIndex].getBlock().id;
        this.blockSelectAnchor = targetId;
        this.blockSelectFocus = targetId;
        this.applyBlockSelectionCSS();
        this.goalX = null;
        this.viewport.scrollIntoView(targetId);
        this.bus.emit("selection:blockSelect", { state: this.buildMultiBlockSelection() });
      },
      openSearch: () => {
        this.openSearch();
      },
      searchNext: () => {
        if (this.searchUI?.visible) {
          this.searchUI.next();
        }
      },
      searchPrev: () => {
        if (this.searchUI?.visible) {
          this.searchUI.prev();
        }
      },
      undo: () => {
        this.undo();
      },
      redo: () => {
        this.redo();
      },
      dotRepeat: () => {
        if (!this.lastRepeatableAction) return;
        const action = this.normalModeActions[this.lastRepeatableAction];
        if (action) action();
      },
      cycleTaskStatus: () => {
        if (this.blockSelectFocus) this.cycleTaskStatus(this.blockSelectFocus);
      },
      openTaskStatusMenu: () => {
        const focusId = this.blockSelectFocus;
        if (!focusId) return;
        const ctrl = this.controllerMap.get(focusId);
        if (!ctrl || ctrl.getBlock().type !== "heading") return;
        const indicator = ctrl.container.querySelector<HTMLButtonElement>(".blx-heading-task-indicator");
        if (indicator) {
          // Synthesize a right-click on the indicator to open the status menu
          const rect = indicator.getBoundingClientRect();
          indicator.dispatchEvent(new MouseEvent("contextmenu", {
            bubbles: true, cancelable: true,
            clientX: rect.left + rect.width / 2,
            clientY: rect.top + rect.height / 2,
          }));
        } else {
          // No indicator yet — just cycle to "todo" first
          this.cycleTaskStatus(focusId);
        }
      },
      openAgendaPickerFromNormal: () => {
        if (this.blockSelectFocus) this.openAgendaPickerForBlock(this.blockSelectFocus);
      },
      removeTaskStatus: () => {
        if (this.blockSelectFocus) this.removeTaskStatus(this.blockSelectFocus);
      },
      foldBlock: () => {
        const focusId = this.blockSelectFocus ?? this.getFocusedBlockId();
        if (!focusId) return;
        const headingId = this.foldManager.findOwningHeading(focusId, this.getBlocks());
        if (headingId) this.foldBlock(headingId);
      },
      unfoldBlock: () => {
        const focusId = this.blockSelectFocus ?? this.getFocusedBlockId();
        if (!focusId) return;
        const headingId = this.foldManager.findOwningHeading(focusId, this.getBlocks());
        if (headingId) this.unfoldBlock(headingId);
      },
      toggleFold: () => {
        const focusId = this.blockSelectFocus ?? this.getFocusedBlockId();
        if (!focusId) return;
        const headingId = this.foldManager.findOwningHeading(focusId, this.getBlocks());
        if (headingId) this.toggleFold(headingId);
      },
      foldAll: () => this.foldAll(),
      unfoldAll: () => this.unfoldAll(),
      openCommandMode: () => {
        this.bus.emit("editor:openCommandMode", { commands: this.commands });
      },
      openSlashMenu: () => {
        const focusId = this.blockSelectFocus;
        if (!focusId) return;
        this.bus.emit("editor:openSlashMenu", { blockId: focusId });
      },
      openDocumentSwitcher: () => {
        this.bus.emit("editor:openDocumentSwitcher", {});
      },
    };
  }

  /** Action dispatch map for visual block mode keybindings (multi-block) */
  private get visualBlockModeActions(): Record<string, () => void> {
    return {
      moveOrExtendDown: () => {
        if (this.visualBlockSticky) {
          this.handleBlockSelectTo(this.blockSelectFocus!, "down");
        } else {
          this.exitVisualBlockToNormal();
          this.normalModeActions.moveDown();
        }
      },
      moveOrExtendUp: () => {
        if (this.visualBlockSticky) {
          this.handleBlockSelectTo(this.blockSelectFocus!, "up");
        } else {
          this.exitVisualBlockToNormal();
          this.normalModeActions.moveUp();
        }
      },
      extendDown: () => {
        this.handleBlockSelectTo(this.blockSelectFocus!, "down");
      },
      extendUp: () => {
        this.handleBlockSelectTo(this.blockSelectFocus!, "up");
      },
      extendToFirst: () => {
        if (this.controllers.length === 0) return;
        const targetId = this.controllers[0].getBlock().id;
        this.blockSelectFocus = targetId;
        window.getSelection()?.removeAllRanges();
        if (document.activeElement instanceof HTMLElement) {
          document.activeElement.blur();
        }
        this.applyBlockSelectionCSS();
        this.goalX = null;
        this.viewport.scrollIntoView(targetId);
        this.bus.emit("selection:blockSelect", { state: this.buildMultiBlockSelection() });
      },
      extendToLast: () => {
        if (this.controllers.length === 0) return;
        const targetId = this.controllers[this.controllers.length - 1].getBlock().id;
        this.blockSelectFocus = targetId;
        window.getSelection()?.removeAllRanges();
        if (document.activeElement instanceof HTMLElement) {
          document.activeElement.blur();
        }
        this.applyBlockSelectionCSS();
        this.goalX = null;
        this.viewport.scrollIntoView(targetId);
        this.bus.emit("selection:blockSelect", { state: this.buildMultiBlockSelection() });
      },
      deleteSelection: () => {
        this.deleteBlockSelection();
      },
      changeSelection: () => {
        const selectedIds = this.getSelectedBlockIds();
        if (!selectedIds || selectedIds.length === 0) return;

        const anchorIdx = this.getBlockIndex(this.blockSelectAnchor!);
        const focusIdx = this.getBlockIndex(this.blockSelectFocus!);
        const firstIdx = Math.min(anchorIdx, focusIdx);
        const firstId = this.controllers[firstIdx].getBlock().id;
        const firstCtrl = this.controllerMap.get(firstId)!;
        const firstBlock = firstCtrl.getBlock();
        const plugin = this.getPlugin(firstBlock.type);

        // Begin compound undo group
        const groupCursor = { blockId: firstId, offset: 0 };
        this.undoManager.beginGroup(groupCursor);
        this.crdtLog?.beginGroup(groupCursor);

        // Remove all selected blocks except the first (reverse order for stable indices)
        const idsToRemove = selectedIds.filter((id) => id !== firstId);
        for (let i = idsToRemove.length - 1; i >= 0; i--) {
          this.removeBlock(idsToRemove[i]);
        }

        // Clear the first block's content (if it has text content)
        if (plugin.hasTextContent) {
          const beforeContent = firstBlock.content;
          const emptyContent = AttributedString.empty();

          this.recordUndoAction(
            {
              type: "contentChange",
              blockId: firstId,
              before: {
                content: beforeContent,
                metadata: { ...firstBlock.metadata },
                blockType: firstBlock.type,
              },
              after: {
                content: emptyContent,
                metadata: { ...firstBlock.metadata },
                blockType: firstBlock.type,
              },
            },
            groupCursor,
            { blockId: firstId, offset: 0 },
          );

          firstCtrl.updateBlock({ content: emptyContent });
          firstCtrl.rerender();
          this.bus.emit("block:contentChanged", {
            blockId: firstId,
            content: emptyContent,
            metadata: firstBlock.metadata,
          });
        }

        // End compound undo group
        this.undoManager.endGroup({ blockId: firstId, offset: 0 });
        this.crdtLog?.endGroup({ blockId: firstId, offset: 0 });

        // Enter insert mode on the first block
        this.exitToInsertMode(firstId, 0);
      },
      moveBlockUp: () => {
        const selectedIds = this.getSelectedBlockIds();
        if (!selectedIds || selectedIds.length === 0) return;
        const anchorIdx = this.getBlockIndex(this.blockSelectAnchor!);
        const focusIdx = this.getBlockIndex(this.blockSelectFocus!);
        const firstIdx = Math.min(anchorIdx, focusIdx);
        if (firstIdx <= 0) return;
        this.moveBlocks(selectedIds, firstIdx - 1);
        this.applyBlockSelectionCSS();
      },
      moveBlockDown: () => {
        const selectedIds = this.getSelectedBlockIds();
        if (!selectedIds || selectedIds.length === 0) return;
        const anchorIdx = this.getBlockIndex(this.blockSelectAnchor!);
        const focusIdx = this.getBlockIndex(this.blockSelectFocus!);
        const firstIdx = Math.min(anchorIdx, focusIdx);
        const lastIdx = Math.max(anchorIdx, focusIdx);
        if (lastIdx >= this.controllers.length - 1) return;
        this.moveBlocks(selectedIds, firstIdx + 1);
        this.applyBlockSelectionCSS();
      },
      indentSelection: () => {
        const selectedIds = this.getSelectedBlockIds();
        if (selectedIds) {
          for (const id of selectedIds) {
            this.handleIndent(id);
          }
          this.recomputeListIndices();
        }
      },
      outdentSelection: () => {
        const selectedIds = this.getSelectedBlockIds();
        if (selectedIds) {
          for (const id of selectedIds) {
            this.handleOutdent(id);
          }
          this.recomputeListIndices();
        }
      },
      exitToNormal: () => {
        this.exitVisualBlockToNormal();
      },
      enterEditingAtStart: () => {
        this.exitToInsertMode(this.blockSelectFocus!);
      },
      enterEditingAtEnd: () => {
        const focusId = this.blockSelectFocus!;
        const block = this.getBlock(focusId);
        this.exitToInsertModeSilent();
        if (block) {
          this.focusBlock(focusId, block.content.length);
        }
      },
      yankSelection: () => {
        const selectedIds = this.getSelectedBlockIds();
        if (selectedIds && selectedIds.length > 0) {
          const blocks = selectedIds.map((id) => this.getBlock(id)).filter(Boolean) as Block[];
          copyBlocksToClipboard(blocks);
        }
      },
      pasteAfter: () => {
        this.pasteBlocksFromClipboard();
      },
      pasteBefore: () => {
        this.pasteBlocksBeforeFromClipboard();
      },
      toggleChecklist: () => {
        const selectedIds = this.getSelectedBlockIds();
        if (selectedIds) {
          for (const id of selectedIds) {
            const block = this.getBlock(id);
            if (block?.type === "heading") {
              this.cycleTaskStatus(id);
            } else {
              this.toggleChecklist(id);
            }
          }
        }
      },
      selectAllBlocks: () => {
        this.selectAllBlocks();
      },
      jumpBack: () => {
        this.jumpBack();
      },
      jumpForward: () => {
        this.jumpForward();
      },
      openSearch: () => {
        this.openSearch();
      },
      undo: () => {
        this.undo();
      },
      redo: () => {
        this.redo();
      },
      dotRepeat: () => {
        if (!this.lastRepeatableAction) return;
        const action = this.visualBlockModeActions[this.lastRepeatableAction];
        if (action) action();
      },
      openCommandMode: () => {
        this.bus.emit("editor:openCommandMode", { commands: this.commands });
      },
      openSlashMenu: () => {
        const focusId = this.blockSelectFocus;
        if (!focusId) return;
        this.bus.emit("editor:openSlashMenu", { blockId: focusId });
      },
      openDocumentSwitcher: () => {
        this.bus.emit("editor:openDocumentSwitcher", {});
      },
    };
  }

  private handleEditorKeyDown = (e: KeyboardEvent): void => {
    if (this.editorMode === "insert") {
      this.handleUnfocusedInput(e);
      return;
    }

    // Don't steal focus from native form fields (search panel, quick switcher, etc.)
    const active = document.activeElement;
    if (active) {
      const tag = active.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") {
        return;
      }
    }

    // The initial Shift+Arrow that entered block selection bubbles from the
    // contenteditable up to document. BlockController already called
    // preventDefault(), so skip it here to avoid double-extending.
    if (e.defaultPrevented) return;

    const descriptor = eventToDescriptor(e);
    const bindingMap = this.editorMode === "normal"
      ? this.keybindings.normal
      : this.keybindings.visualBlock;
    const actionMap = this.editorMode === "normal"
      ? this.normalModeActions
      : this.visualBlockModeActions;

    const result = this.keySequencer.resolve(descriptor, bindingMap, (fallbackAction) => {
      // Timeout fired while waiting for a sequence — execute the single-key fallback
      const fbMap = this.editorMode === "normal"
        ? this.normalModeActions
        : this.visualBlockModeActions;
      const fn = fbMap[fallbackAction] ?? this.externalActions.get(fallbackAction);
      if (fn) {
        fn();
        if (Editor.REPEATABLE_ACTIONS.has(fallbackAction)) {
          this.lastRepeatableAction = fallbackAction;
        }
      }
    });

    if (result === "pending") {
      e.preventDefault();
      return;
    }

    if (result !== null) {
      const action = actionMap[result] ?? this.externalActions.get(result);
      if (action) {
        e.preventDefault();
        action();
        // Track for dot repeat
        if (Editor.REPEATABLE_ACTIONS.has(result)) {
          this.lastRepeatableAction = result;
        }
      }
      return;
    }

    // In visual block mode, unbound printable characters delete the
    // selection and type the character (standard text-editor behavior
    // when blocks are selected via Shift+Arrow or mouse drag).
    if (this.editorMode === "visualBlock" && e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      const nextFocusId = this.deleteBlockSelection();
      // deleteBlockSelection enters normal mode — switch to insert and type
      this.exitToInsertMode(nextFocusId);
      const ctrl = this.controllerMap.get(nextFocusId);
      if (ctrl?.contentEditable) {
        ctrl.contentEditable.dispatchEvent(new InputEvent("beforeinput", {
          inputType: "insertText",
          data: e.key,
          cancelable: true,
        }));
      }
      return;
    }

    // Unknown key — ignore (stay in current mode)
  };

  /**
   * Handle keyboard input when no block is focused.
   * Emits `editor:unfocusedInput` and optionally auto-focuses the last block.
   */
  private handleUnfocusedInput(e: KeyboardEvent): void {
    // Only handle printable characters (length === 1) and avoid modifier combos
    if (e.key.length !== 1 || e.ctrlKey || e.metaKey || e.altKey) return;

    // Don't steal focus from native form fields (inside or outside the editor,
    // e.g. search panel inputs live inside this.root)
    const active = document.activeElement;
    if (active) {
      const tag = active.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") {
        return;
      }
      // Don't interfere with content-editables outside the editor
      if (!this.root.contains(active) && (active as HTMLElement).isContentEditable) {
        return;
      }
    }

    // Check whether any block in this editor is focused
    const focusedId = this.getFocusedBlockId();
    if (focusedId) return; // A block is focused — normal flow handles it

    // No block is focused — emit the unfocused input event
    this.bus.emit("editor:unfocusedInput", {
      key: e.key,
      isComposing: e.isComposing,
    });

    // Auto-focus if enabled
    if (this.options?.autoFocusOnInput && this.controllers.length > 0) {
      e.preventDefault();
      const lastCtrl = this.controllers[this.controllers.length - 1];
      const lastBlock = lastCtrl.getBlock();
      const plugin = this.getPlugin(lastBlock.type);

      if (plugin.hasTextContent) {
        // Focus at end and type the character
        this.focusBlock(lastBlock.id, lastBlock.content.length);
        // Dispatch the character as a beforeinput event so it gets inserted
        if (lastCtrl.contentEditable) {
          lastCtrl.contentEditable.dispatchEvent(new InputEvent("beforeinput", {
            inputType: "insertText",
            data: e.key,
            cancelable: true,
          }));
        }
      }
    }
  }

  private deleteBlockSelection(): string {
    const anchorIndex = this.getBlockIndex(this.blockSelectAnchor!);
    const focusIndex = this.getBlockIndex(this.blockSelectFocus!);
    const firstIndex = Math.min(anchorIndex, focusIndex);
    const lastIndex = Math.max(anchorIndex, focusIndex);

    // Determine which block to select after deletion:
    // prefer block after the range, then block before, then create new
    const blockAfterIndex = lastIndex + 1 < this.controllers.length ? lastIndex + 1 : -1;
    const blockBeforeIndex = firstIndex > 0 ? firstIndex - 1 : -1;

    let nextFocusId: string | null = null;
    if (blockAfterIndex >= 0) {
      nextFocusId = this.controllers[blockAfterIndex].getBlock().id;
    } else if (blockBeforeIndex >= 0) {
      nextFocusId = this.controllers[blockBeforeIndex].getBlock().id;
    }

    // Collect IDs to remove (snapshot before mutation)
    const idsToRemove: string[] = [];
    for (let i = firstIndex; i <= lastIndex; i++) {
      const block = this.controllers[i].getBlock();
      if (this.getPlugin(block.type).immovable) continue; // skip immovable blocks
      idsToRemove.push(block.id);
    }
    if (idsToRemove.length === 0) return this.controllers[firstIndex].getBlock().id; // nothing to delete

    // Compound undo group for multi-block delete
    if (!this._suppressHistory) {
      const deleteGroupCursor = this.blockSelectAnchor
        ? { blockId: this.blockSelectAnchor, offset: 0 }
        : null;
      this.undoManager.beginGroup(deleteGroupCursor);
      this.crdtLog?.beginGroup(deleteGroupCursor);
    }

    // Remove all selected blocks (reverse order to keep indices stable)
    for (let i = idsToRemove.length - 1; i >= 0; i--) {
      this.removeBlock(idsToRemove[i]);
    }

    // If no blocks remain, create an empty paragraph
    if (this.controllers.length === 0) {
      const newBlock = this.addBlock("paragraph");
      nextFocusId = newBlock.id;
    }

    if (!this._suppressHistory) {
      const deleteEndCursor = nextFocusId ? { blockId: nextFocusId, offset: 0 } : null;
      this.undoManager.endGroup(deleteEndCursor);
      this.crdtLog?.endGroup(deleteEndCursor);
    }

    this.exitToInsertModeSilent();
    // Enter normal mode on the next focus block
    if (nextFocusId) {
      this.enterNormalMode(nextFocusId);
    }
    return nextFocusId!;
  }

  private buildMultiBlockSelection(): MultiBlockSelection {
    const anchorIndex = this.getBlockIndex(this.blockSelectAnchor!);
    const focusIndex = this.getBlockIndex(this.blockSelectFocus!);
    const first = Math.min(anchorIndex, focusIndex);
    const last = Math.max(anchorIndex, focusIndex);
    const selectedBlockIds = this.controllers
      .slice(first, last + 1)
      .map((c) => c.getBlock().id);

    const anchorBlock = this.controllers[anchorIndex].getBlock();
    const focusBlock = this.controllers[focusIndex].getBlock();

    return {
      anchorBlockId: this.blockSelectAnchor!,
      anchorOffset: anchorIndex <= focusIndex ? 0 : anchorBlock.content.length,
      focusBlockId: this.blockSelectFocus!,
      focusOffset: focusIndex >= anchorIndex ? focusBlock.content.length : 0,
      selectedBlockIds,
    };
  }

  private applyBlockSelectionCSS(): void {
    const anchorIndex = this.getBlockIndex(this.blockSelectAnchor!);
    const focusIndex = this.getBlockIndex(this.blockSelectFocus!);
    const first = Math.min(anchorIndex, focusIndex);
    const last = Math.max(anchorIndex, focusIndex);

    for (let i = 0; i < this.controllers.length; i++) {
      const container = this.controllers[i].container;
      if (i >= first && i <= last) {
        container.classList.add("blx-block-selected");
      } else {
        container.classList.remove("blx-block-selected");
      }
    }
  }

  private clearBlockSelectionCSS(): void {
    for (const ctrl of this.controllers) {
      ctrl.container.classList.remove("blx-block-selected");
    }
  }

  /** Exit to insert mode and focus a block */
  private exitToInsertMode(focusBlockId: string, offset?: number): void {
    this.setMode("insert");
    this.blockSelectAnchor = null;
    this.blockSelectFocus = null;
    this.clearBlockSelectionCSS();
    this.bus.emit("selection:blockSelect", { state: null });
    this.focusBlock(focusBlockId, offset ?? 0);
  }

  /** Exit to insert mode without focusing any block */
  private exitToInsertModeSilent(): void {
    this.setMode("insert");
    this.blockSelectAnchor = null;
    this.blockSelectFocus = null;
    this.clearBlockSelectionCSS();
    this.bus.emit("selection:blockSelect", { state: null });
  }

  /** Exit visual block mode back to normal mode (Escape or v from visual) */
  private exitVisualBlockToNormal(): void {
    const focusId = this.blockSelectFocus;
    this.setMode("normal");
    // Collapse selection to focus block
    if (focusId) {
      this.blockSelectAnchor = focusId;
      this.blockSelectFocus = focusId;
    }
    this.applyBlockSelectionCSS();
    this.bus.emit("selection:blockSelect", { state: this.buildMultiBlockSelection() });
  }

  /** Set editor mode and update CSS classes on root */
  private setMode(mode: "insert" | "normal" | "visualBlock"): void {
    this.editorMode = mode;
    this.root.classList.remove("blx-mode-normal", "blx-mode-visual-block");
    if (mode === "normal") {
      this.root.classList.add("blx-mode-normal");
    } else if (mode === "visualBlock") {
      this.root.classList.add("blx-mode-visual-block");
    }
    this.bus.emit("editor:modeChanged", { mode });
    this.customCaret?.setEnabled(mode === "insert");
  }

  /** Hide/show the caret. Used by host app when overlays/dialogs are shown. */
  setCaretEnabled(enabled: boolean): void {
    this.customCaret?.setCaretEnabled(enabled);
  }

  /** @deprecated Use setCaretClipElement instead */
  setCaretClipInset(_inset: { top?: number; bottom?: number }): void {}

  /** Set an element whose visible bounds clip the caret (e.g. the scroll host). */
  setCaretClipElement(el: HTMLElement | null): void {
    this.customCaret?.setClipElement(el);
  }

  /** @internal Whether the editor is in block selection mode (normal or visual block) */
  get isBlockSelecting(): boolean {
    return this.editorMode !== "insert";
  }

  /** @internal Get the current editor mode */
  get mode(): "insert" | "normal" | "visualBlock" {
    return this.editorMode;
  }

  // ── Slash command menu ──────────────────────────────────────────

  private openOrUpdateSlashMenu(blockId: string, query: string, slashOffset: number): void {
    // Don't show slash menu for inconvertible blocks (e.g. title)
    const slashCtrl = this.controllerMap.get(blockId);
    if (slashCtrl && this.getPlugin(slashCtrl.getBlock().type).inconvertible) return;

    if (!this.slashMenu) {
      const allItems = [...SLASH_MENU_ITEMS, ...this.customSlashItems];
      this.slashMenu = new SlashMenu(
        allItems,
        (item) => this.handleSlashMenuSelect(item),
        () => this.closeSlashMenu(),
      );
      this.root.appendChild(this.slashMenu.element);
    }

    this.slashMenuBlockId = blockId;
    this.slashCommandOffset = slashOffset;

    this.slashMenu.updateFilter(query);

    const ctrl = this.controllerMap.get(blockId);
    if (!ctrl) return;

    if (this.slashMenu.hasItems) {
      if (!this.slashMenu.visible) {
        const rect = ctrl.getCaretRect() ?? ctrl.container.getBoundingClientRect();
        this.slashMenu.show(rect);

        // Register with floating scroll manager
        this.floatingScroll.register({
          key: "slash-menu",
          anchorEl: ctrl.container,
          onReposition: () => {
            const c = this.controllerMap.get(this.slashMenuBlockId!);
            if (!c) return;
            const r = c.getCaretRect() ?? c.container.getBoundingClientRect();
            this.slashMenu!.reposition(r);
          },
          onScrollOut: () => this.closeSlashMenu(),
          onScrollIn: () => {},
        });
      }
    } else {
      // No matches — hide menu but keep state alive (backspace may widen filter)
      this.slashMenu.hide();
    }

    // Install capture-phase keydown handler (only once)
    if (!this.slashMenuKeyHandler) {
      this.slashMenuKeyHandler = (e: KeyboardEvent) => {
        if (!this.slashMenu?.visible) return;
        const consumed = this.slashMenu.handleKeyDown(e);
        if (consumed) {
          e.stopPropagation();
        }
      };
      document.addEventListener("keydown", this.slashMenuKeyHandler, true);
    }
  }

  private closeSlashMenu(): void {
    this.floatingScroll.unregister("slash-menu");
    if (this.slashMenu) {
      this.slashMenu.hide();
    }
    if (this.slashMenuKeyHandler) {
      document.removeEventListener("keydown", this.slashMenuKeyHandler, true);
      this.slashMenuKeyHandler = null;
    }
    // Clear slash state on the block controller
    if (this.slashMenuBlockId) {
      const ctrl = this.controllerMap.get(this.slashMenuBlockId);
      ctrl?.clearSlashState();
    }
    this.slashMenuBlockId = null;
    this.slashCommandOffset = null;
  }

  private handleSlashMenuSelect(item: SlashMenuItem): void {
    const blockId = this.slashMenuBlockId;
    const slashOffset = this.slashCommandOffset;
    this.closeSlashMenu();
    if (!blockId) return;

    // Delete the "/query" text from the block
    if (slashOffset !== null) {
      const ctrl = this.controllerMap.get(blockId);
      if (ctrl) {
        const cursorOffset = ctrl.getCursorOffset() ?? ctrl.getBlock().content.length;
        const tx = new Transaction(blockId).deleteRange(slashOffset, cursorOffset);
        ctrl.applyTransaction(tx);
      }
    }

    // Check custom handlers first
    const customHandler = this.customSlashHandlers.get(item.type);
    if (customHandler) {
      customHandler(blockId);
      return;
    }

    const metadata = item.metadata ?? this.getPlugin(item.type).defaultMetadata();
    this.changeBlockType(blockId, item.type, metadata);

    const plugin = this.getPlugin(item.type);
    if (!plugin.hasTextContent) {
      const ctrl = this.controllerMap.get(blockId);
      if (item.type === "table" && ctrl) {
        // Tables have their own cell-level focus — skip focusNonTextBlock
        // which would add a focus ring and intercept keys
        const firstCell = ctrl.container.querySelector<HTMLElement>('[data-row="0"][data-col="0"]');
        if (firstCell) firstCell.focus();
      } else {
        this.focusNonTextBlock(blockId);
        if (ctrl) {
          const input = ctrl.container.querySelector("input:not([type=file])") as HTMLElement | null;
          input?.focus();
        }
      }
      // Auto-open excalidraw modal for newly created blocks
      if (item.type === "excalidraw" && ctrl) {
        requestAnimationFrame(() => {
          ctrl.container.dispatchEvent(
            new CustomEvent("blx-excalidraw-open", { bubbles: true }),
          );
        });
      }
    } else {
      this.focusBlock(blockId, 0);
    }
  }

  // ── Emoji picker ──────────────────────────────────────────────

  private openOrUpdateEmojiPicker(blockId: string, query: string, colonOffset: number): void {
    if (!this.emojiPicker) {
      this.emojiPicker = new EmojiPicker(
        (emoji) => {
          // onSelect: commit the currently-typed emoji query
          if (this.emojiBlockId && this.emojiColonOffset !== null) {
            const ctrl = this.controllerMap.get(this.emojiBlockId);
            const cursorOffset = ctrl?.getCursorOffset() ?? 0;
            this.commitEmoji(this.emojiBlockId, this.emojiColonOffset, cursorOffset, emoji);
          }
        },
        () => this.closeEmojiPicker(),
      );
      this.root.appendChild(this.emojiPicker.element);
    }

    this.emojiBlockId = blockId;
    this.emojiColonOffset = colonOffset;

    const ctrl = this.controllerMap.get(blockId);
    if (!ctrl) return;

    const trimmed = query.trim();

    const wasVisible = this.emojiPicker.visible;

    if (trimmed === "") {
      // No query — show browse mode with category tabs
      this.emojiPicker.enterBrowseMode();
      if (!this.emojiPicker.visible) {
        const rect = ctrl.getCaretRect() ?? ctrl.container.getBoundingClientRect();
        this.emojiPicker.show(rect);
      }
    } else {
      const results = searchEmoji(trimmed);
      if (results.length > 0) {
        this.emojiPicker.enterSearchMode(results);
        if (!this.emojiPicker.visible) {
          const rect = ctrl.getCaretRect() ?? ctrl.container.getBoundingClientRect();
          this.emojiPicker.show(rect);
        }
      } else {
        this.emojiPicker.enterSearchMode([]);
        // Keep state active — user may keep typing and get results again
      }
    }

    // Register with floating scroll manager when picker becomes visible
    if (this.emojiPicker.visible && !wasVisible) {
      this.floatingScroll.register({
        key: "emoji-picker",
        anchorEl: ctrl.container,
        onReposition: () => {
          const c = this.controllerMap.get(this.emojiBlockId!);
          if (!c) return;
          const r = c.getCaretRect() ?? c.container.getBoundingClientRect();
          this.emojiPicker!.reposition(r);
        },
        onScrollOut: () => this.closeEmojiPicker(),
        onScrollIn: () => {},
      });
    }

    // Install capture-phase keydown handler (only once)
    if (!this.emojiKeyHandler) {
      this.emojiKeyHandler = (e: KeyboardEvent) => {
        if (!this.emojiPicker?.visible) return;
        const consumed = this.emojiPicker.handleKeyDown(e);
        if (consumed) {
          e.stopPropagation();
        }
      };
      document.addEventListener("keydown", this.emojiKeyHandler, true);
    }
  }

  private closeEmojiPicker(): void {
    this.floatingScroll.unregister("emoji-picker");
    if (this.emojiPicker) {
      this.emojiPicker.hide();
    }
    if (this.emojiKeyHandler) {
      document.removeEventListener("keydown", this.emojiKeyHandler, true);
      this.emojiKeyHandler = null;
    }
    // Clear emoji state on the block controller
    if (this.emojiBlockId) {
      const ctrl = this.controllerMap.get(this.emojiBlockId);
      ctrl?.clearEmojiState();
    }
    this.emojiBlockId = null;
    this.emojiColonOffset = null;
  }

  private commitEmoji(
    blockId: string,
    colonOffset: number,
    cursorOffset: number,
    emoji: string,
  ): void {
    this.closeEmojiPicker();

    const ctrl = this.controllerMap.get(blockId);
    if (!ctrl) return;

    // Delete the `:query` range (from colonOffset to cursorOffset) and insert the emoji
    const tx = new Transaction(blockId)
      .deleteRange(colonOffset, cursorOffset)
      .insertText(colonOffset, emoji);
    ctrl.applyTransaction(tx);
    ctrl.focus(colonOffset + emoji.length);
  }

  // ── Agenda date picker (@) ─────────────────────────────────

  /**
   * Register a provider that supplies date suggestions when the user types
   * after `@`. If no provider is set, the @ trigger shows only the calendar.
   */
  setDateSuggestionProvider(provider: DateSuggestionProvider): void {
    this.dateSuggestionProvider = provider;
  }

  /** Remove the date suggestion provider. */
  removeDateSuggestionProvider(): void {
    this.dateSuggestionProvider = null;
  }

  // ── External keybindings ─────────────────────────────────────

  /**
   * Register additional keybindings from the host application.
   * Each binding adds a key sequence to the normal-mode binding map
   * and registers its handler so the editor can dispatch it.
   */
  registerKeybindings(bindings: ExternalKeybinding[]): void {
    for (const binding of bindings) {
      this.keybindings.normal[binding.keys] = binding.commandId;
      this.externalActions.set(binding.commandId, binding.handler);
    }
  }

  /** Pass the current query to the date suggestion provider and update the picker. */
  private updateAgendaSearch(query: string): void {
    if (!this.agendaPicker?.visible) return;

    if (!query || query.trim() === "" || !this.dateSuggestionProvider) {
      this.agendaPicker.updateSuggestions(null);
      return;
    }

    const suggestions = this.dateSuggestionProvider.suggest(query);
    this.agendaPicker.updateSuggestions(suggestions.length > 0 ? suggestions : null);

    // Reposition — the suggestion list may change the picker height
    if (this.agendaBlockId) {
      const ctrl = this.controllerMap.get(this.agendaBlockId);
      if (ctrl) {
        const rect = ctrl.getCaretRect() ?? ctrl.container.getBoundingClientRect();
        this.agendaPicker.reposition(rect);
      }
    }
  }

  setBlockAgenda(blockId: string, role: "due" | "scheduled" | "event", date: string | null, recurrence?: { interval: number; unit: string; anchor?: string; fromCompletion?: boolean } | null): void {
    const ctrl = this.controllerMap.get(blockId);
    if (!ctrl) return;
    const block = this.getBlock(blockId);
    if (!block) return;

    const metaKey = role === "due" ? "dueDate" : role === "scheduled" ? "scheduledDate" : "eventDate";
    const previous = (block.metadata[metaKey] as string) ?? null;

    const allKeys = ["dueDate", "scheduledDate", "eventDate"] as const;
    const otherKeys = allKeys.filter((k) => k !== metaKey);
    const hasOtherRole = otherKeys.some((k) => typeof block.metadata[k] === "string");

    const prevRecurrence = block.metadata.recurrence as { interval: number; unit: string; anchor?: string; fromCompletion?: boolean } | undefined ?? null;
    const recurrenceChanged = recurrence !== undefined && JSON.stringify(prevRecurrence) !== JSON.stringify(recurrence);
    if (previous === date && !hasOtherRole && !recurrenceChanged) return;

    const tx = new Transaction(blockId).setMetadata(metaKey, date ?? undefined);
    for (const k of otherKeys) {
      if (typeof block.metadata[k] === "string") {
        tx.setMetadata(k, undefined);
      }
    }

    if (recurrence !== undefined) {
      if (recurrence) {
        // Automerge rejects undefined values — only include defined fields
        const rec: Record<string, unknown> = { interval: recurrence.interval, unit: recurrence.unit };
        if (recurrence.anchor != null) rec.anchor = recurrence.anchor;
        if (recurrence.fromCompletion != null) rec.fromCompletion = recurrence.fromCompletion;
        tx.setMetadata("recurrence", rec);
      } else {
        tx.setMetadata("recurrence", undefined);
      }
    }

    ctrl.applyTransaction(tx);

    this.bus.emit("block:agendaChanged", {
      blockId,
      role,
      date,
      previous,
      ...(recurrence !== undefined ? { recurrence } : {}),
    });
  }

  /** @deprecated Use `setBlockAgenda` instead. */
  setBlockRecurrence(blockId: string, recurrence: { interval: number; unit: string; anchor?: string; fromCompletion?: boolean } | null): void {
    const block = this.getBlock(blockId);
    if (!block) return;
    const { role, date } = resolveBlockDisplayDate(block) ?? { role: "due" as const, date: null };
    this.setBlockAgenda(blockId, role, date, recurrence);
  }

  /** Set a date with a specific role on a block. Convenience alias for setBlockAgenda. */
  setBlockDateRole(blockId: string, role: "due" | "scheduled" | "event", date: string | null): void {
    this.setBlockAgenda(blockId, role, date);
  }

  /** @deprecated Use `setBlockDateRole` or `setBlockAgenda` instead. */
  setBlockAgendaDate(blockId: string, agendaDate: string | null): void {
    this.setBlockAgenda(blockId, "due", agendaDate);
  }

  /** @deprecated Use `setBlockAgenda(blockId, role, null)` instead. */
  removeBlockAgendaDate(blockId: string): void {
    this.setBlockAgendaDate(blockId, null);
  }

  /** Open the date picker for a new agenda item (triggered by `@` in text) */
  private openAgendaPicker(blockId: string, atOffset: number, inlineRole?: "due" | "scheduled" | "event"): void {
    this.ensureAgendaPicker();
    this.agendaBlockId = blockId;
    this.agendaAtOffset = atOffset;

    const ctrl = this.controllerMap.get(blockId);
    if (!ctrl) return;

    const block = this.getBlock(blockId);
    const dateInfo = block ? resolveBlockDisplayDate(block) : null;
    const recurrence = block?.metadata.recurrence as { interval: number; unit: "day" | "week" | "month" | "year"; anchor?: string; fromCompletion?: boolean } | undefined;
    const rect = ctrl.getCaretRect() ?? ctrl.container.getBoundingClientRect();
    this.agendaPicker!.show(rect, {
      initialDate: dateInfo?.date,
      initialRole: inlineRole ?? dateInfo?.role,
      initialRecurrence: recurrence,
      blockType: block?.type,
    });

    this.registerAgendaScrollAndKeys(ctrl);
  }

  /** Open the date picker for editing an existing agenda item (triggered by badge/label click) */
  private openAgendaPickerForEdit(blockId: string, agendaDate: string): void {
    this.ensureAgendaPicker();
    this.agendaBlockId = blockId;
    this.agendaAtOffset = null; // No @ in text to clean up

    const ctrl = this.controllerMap.get(blockId);
    if (!ctrl) return;

    const block = this.getBlock(blockId);
    const dateInfo = block ? resolveBlockDisplayDate(block) : null;
    const recurrence = block?.metadata.recurrence as { interval: number; unit: "day" | "week" | "month" | "year"; anchor?: string; fromCompletion?: boolean } | undefined;

    // Anchor to the badge/label element
    const badgeOrLabel = ctrl.container.querySelector(".blx-agenda-badge, .blx-agenda-label");
    const rect = badgeOrLabel?.getBoundingClientRect() ?? ctrl.container.getBoundingClientRect();
    this.agendaPicker!.show(rect, {
      initialDate: agendaDate || dateInfo?.date,
      initialRole: dateInfo?.role,
      initialRecurrence: recurrence,
      blockType: block?.type,
    });

    this.registerAgendaScrollAndKeys(ctrl);
  }

  private ensureAgendaPicker(): void {
    if (!this.agendaPicker) {
      this.agendaPicker = new DatePicker(
        // onSelect — receives date, role, and optional recurrence from the picker
        (isoDate: string, role: DateRole, recurrence?: Recurrence) => {
          if (this.agendaBlockId) {
            this.commitAgendaDate(this.agendaBlockId, isoDate, role, recurrence);
          }
        },
        // onRemove — clear all date roles
        () => {
          if (this.agendaBlockId) {
            const block = this.getBlock(this.agendaBlockId);
            const dateInfo = block ? resolveBlockDisplayDate(block) : null;

            const ctrl = this.controllerMap.get(this.agendaBlockId);
            if (ctrl) {
              const tx = new Transaction(this.agendaBlockId)
                .setMetadata("dueDate", undefined)
                .setMetadata("scheduledDate", undefined)
                .setMetadata("eventDate", undefined)
                .setMetadata("recurrence", undefined)
                .setMetadata("agendaDate", undefined);
              ctrl.applyTransaction(tx);
            }

            // Emit so external apps (the host app) can update caches instantly
            if (dateInfo) {
              this.bus.emit("block:agendaChanged", {
                blockId: this.agendaBlockId,
                role: dateInfo.role,
                date: null,
                previous: dateInfo.date,
              });
            }

            this.closeAgendaPicker();
          }
        },
        // onClose
        () => this.closeAgendaPicker(),
      );
      this.root.appendChild(this.agendaPicker.element);
    }
  }

  private registerAgendaScrollAndKeys(ctrl: BlockController): void {
    // Register with floating scroll manager
    this.floatingScroll.register({
      key: "agenda-picker",
      anchorEl: ctrl.container,
      onReposition: () => {
        const c = this.controllerMap.get(this.agendaBlockId!);
        if (!c) return;
        const r = c.getCaretRect() ?? c.container.getBoundingClientRect();
        this.agendaPicker!.reposition(r);
      },
      onScrollOut: () => this.closeAgendaPicker(),
      onScrollIn: () => {},
    });

    // Capture-phase keydown handler
    if (!this.agendaKeyHandler) {
      this.agendaKeyHandler = (e: KeyboardEvent) => {
        if (!this.agendaPicker?.visible) return;
        const consumed = this.agendaPicker.handleKeyDown(e);
        if (consumed) {
          e.stopPropagation();
        }
      };
      document.addEventListener("keydown", this.agendaKeyHandler, true);
    }
  }

  private closeAgendaPicker(): void {
    this.floatingScroll.unregister("agenda-picker");
    if (this.agendaPicker) {
      this.agendaPicker.hide();
    }
    if (this.agendaKeyHandler) {
      document.removeEventListener("keydown", this.agendaKeyHandler, true);
      this.agendaKeyHandler = null;
    }
    // Clean up the "@query" text if it was a trigger (not an edit of existing badge)
    if (this.agendaBlockId && this.agendaAtOffset !== null) {
      const ctrl = this.controllerMap.get(this.agendaBlockId);
      if (ctrl) {
        // Delete from @ to cursor position (covers "@" + any typed query text)
        const cursorOffset = ctrl.getCursorOffset() ?? (this.agendaAtOffset + 1);
        const tx = new Transaction(this.agendaBlockId)
          .deleteRange(this.agendaAtOffset, cursorOffset);
        ctrl.applyTransaction(tx);
        ctrl.focus(this.agendaAtOffset);
        ctrl.clearAgendaState();
      }
    } else if (this.agendaBlockId) {
      const ctrl = this.controllerMap.get(this.agendaBlockId);
      ctrl?.clearAgendaState();
    }
    this.agendaBlockId = null;
    this.agendaAtOffset = null;
  }

  private commitAgendaDate(blockId: string, isoDate: string, role: DateRole, recurrence?: Recurrence): void {
    // Clean up the "@query" trigger text if present
    if (this.agendaAtOffset !== null) {
      const ctrl = this.controllerMap.get(blockId);
      if (ctrl) {
        // Delete from @ to cursor position (covers "@" + any typed query text)
        const cursorOffset = ctrl.getCursorOffset() ?? (this.agendaAtOffset + 1);
        const tx = new Transaction(blockId)
          .deleteRange(this.agendaAtOffset, cursorOffset);
        ctrl.applyTransaction(tx);
        ctrl.focus(this.agendaAtOffset);
        ctrl.clearAgendaState();
      }
    }
    this.agendaAtOffset = null; // Prevent closeAgendaPicker from double-deleting

    this.setBlockAgenda(blockId, role, isoDate, recurrence ?? null);

    // Close the picker
    this.floatingScroll.unregister("agenda-picker");
    if (this.agendaPicker) {
      this.agendaPicker.hide();
    }
    if (this.agendaKeyHandler) {
      document.removeEventListener("keydown", this.agendaKeyHandler, true);
      this.agendaKeyHandler = null;
    }
    // Refocus the block
    const ctrl = this.controllerMap.get(blockId);
    ctrl?.focus();
    this.agendaBlockId = null;
  }

  // ── Autocomplete menu ([[) ──────────────────────────────────

  /**
   * Register an autocomplete provider that supplies entries when `[[` is typed.
   * Multiple providers can be registered; results are merged in order.
   */
  addAutoCompleteProvider(provider: AutoCompleteProvider): void {
    // Replace existing provider with same id
    this.autoCompleteProviders = this.autoCompleteProviders.filter(p => p.id !== provider.id);
    this.autoCompleteProviders.push(provider);
  }

  /** Remove a previously-registered autocomplete provider by id. */
  removeAutoCompleteProvider(id: string): boolean {
    const before = this.autoCompleteProviders.length;
    this.autoCompleteProviders = this.autoCompleteProviders.filter(p => p.id !== id);
    return this.autoCompleteProviders.length < before;
  }

  private async openOrUpdateAutoComplete(blockId: string, query: string, bracketOffset: number): Promise<void> {
    if (!this.autoCompleteMenu) {
      this.autoCompleteMenu = new AutoCompleteMenu(
        (entry) => this.commitAutoComplete(entry),
        () => this.closeAutoComplete(),
      );
      this.root.appendChild(this.autoCompleteMenu.element);
    }

    this.autoCompleteBlockId = blockId;
    this.autoCompleteBracketOffset = bracketOffset;

    // Gather results from all providers
    const allResults: AutoCompleteEntry[] = [];
    for (const provider of this.autoCompleteProviders) {
      const results = await provider.search(query);
      allResults.push(...results);
    }

    // Also search headings in the current document (built-in)
    const docResults = this.searchDocumentHeadings(query);
    // Prepend document results (they have priority)
    const merged = [...docResults, ...allResults];
    // Deduplicate by id
    const seen = new Set<string>();
    const deduped = merged.filter(e => {
      if (seen.has(e.id)) return false;
      seen.add(e.id);
      return true;
    });

    this.autoCompleteMenu.updateResults(deduped.slice(0, 12));

    const ctrl = this.controllerMap.get(blockId);
    if (!ctrl) return;

    const rect = ctrl.getCaretRect() ?? ctrl.container.getBoundingClientRect();
    if (!this.autoCompleteMenu.visible) {
      this.autoCompleteMenu.show(rect);

      // Register with floating scroll manager
      this.floatingScroll.register({
        key: "autocomplete-menu",
        anchorEl: ctrl.container,
        onReposition: () => {
          const c = this.controllerMap.get(this.autoCompleteBlockId!);
          if (!c) return;
          const r = c.getCaretRect() ?? c.container.getBoundingClientRect();
          this.autoCompleteMenu!.reposition(r);
        },
        onScrollOut: () => this.closeAutoComplete(),
        onScrollIn: () => {},
      });
    } else {
      // Reposition on every keystroke so the menu tracks the caret
      this.autoCompleteMenu.reposition(rect);
    }

    // Install capture-phase keydown handler (only once)
    if (!this.autoCompleteKeyHandler) {
      this.autoCompleteKeyHandler = (e: KeyboardEvent) => {
        if (!this.autoCompleteMenu?.visible) return;
        const consumed = this.autoCompleteMenu.handleKeyDown(e);
        if (consumed) {
          e.stopPropagation();
          e.preventDefault();
        }
      };
      document.addEventListener("keydown", this.autoCompleteKeyHandler, true);
    }
  }

  /** Search headings in the current document. */
  private searchDocumentHeadings(query: string): AutoCompleteEntry[] {
    const q = query.toLowerCase().trim();
    const results: AutoCompleteEntry[] = [];

    for (const block of this.getBlocks()) {
      if (block.type !== "heading") continue;
      const text = block.content.text;
      if (!text) continue;
      if (q && !text.toLowerCase().includes(q)) continue;
      const level = typeof block.metadata.level === "number" ? block.metadata.level : 1;
      results.push({
        id: block.id,
        label: text,
        description: `Heading ${level}`,
        icon: Editor.convertTargetIcon("heading", { level }) ?? iconHtml(Heading1, 14),
        insertText: text,
        attributes: { blockRef: `@:${block.id}` },
      });
    }

    return results;
  }

  private commitAutoComplete(entry: AutoCompleteEntry): void {
    const blockId = this.autoCompleteBlockId;
    const bracketOffset = this.autoCompleteBracketOffset;
    this.closeAutoComplete();

    if (!blockId || bracketOffset === null) return;

    const ctrl = this.controllerMap.get(blockId);
    if (!ctrl) return;

    const cursorOffset = ctrl.getCursorOffset() ?? ctrl.getBlock().content.length;
    const insertText = entry.insertText ?? entry.label;
    const attrs = entry.attributes ?? {};

    // Delete the `[[query` range and insert the reference text.
    const tx = new Transaction(blockId)
      .deleteRange(bracketOffset, cursorOffset)
      .insertText(bracketOffset, insertText, attrs);
    ctrl.applyTransaction(tx);
    ctrl.focus(bracketOffset + insertText.length);

    // One-shot attribute override: the next character typed will get
    // empty attributes, preventing inheritance of the pill's blockRef
    // (same pattern used by inline markdown shortcuts like **bold**).
    ctrl.setNextInsertAttrs({});
  }

  private closeAutoComplete(): void {
    this.floatingScroll.unregister("autocomplete-menu");
    this.autoCompleteMenu?.hide();
    // Clear autocomplete state on the block controller
    if (this.autoCompleteBlockId) {
      const ctrl = this.controllerMap.get(this.autoCompleteBlockId);
      ctrl?.clearAutoCompleteState();
    }
    this.autoCompleteBlockId = null;
    this.autoCompleteBracketOffset = null;

    if (this.autoCompleteKeyHandler) {
      document.removeEventListener("keydown", this.autoCompleteKeyHandler, true);
      this.autoCompleteKeyHandler = null;
    }
  }

  // ── Link & blockRef click handling ─────────────────────────

  private linkClickHandler = (e: MouseEvent): void => {
    const target = e.target as HTMLElement;

    // ── blockRef pill click ──
    const refEl = target.closest<HTMLElement>(".blx-block-ref");
    if (refEl?.dataset.blockRef) {
      this.activateBlockRef(refEl.dataset.blockRef, e);
      return;
    }

    // ── Link activation ──
    // Desktop: Cmd/Ctrl+Click.  Mobile: double-tap.
    const linkEl = target.closest<HTMLAnchorElement>("a.blx-link");
    if (!linkEl) return;

    const isMod = e.metaKey || e.ctrlKey;
    const isDoubleTap = this.isDoubleTap(target);
    if (isMod || isDoubleTap) {
      const rawHref = linkEl.getAttribute("href") ?? "";
      this.activateLink(rawHref, e);
    }
  };

  private touchEndHandler = (e: TouchEvent): void => {
    const target = e.target as HTMLElement;
    // Track taps for double-tap detection on links
    this.lastTapTarget = target;
    this.lastTapTime = Date.now();
  };

  private blockRefHoverHandler = (e: MouseEvent): void => {
    const target = e.target as HTMLElement;
    const refEl = target.closest<HTMLElement>(".blx-block-ref");
    if (refEl?.dataset.blockRef) {
      this.bus.emit("blockRef:hover", {
        blockId: refEl.dataset.blockRef,
        element: refEl,
        originalEvent: e,
      });
    }
  };

  private blockRefHoverEndHandler = (e: MouseEvent): void => {
    const target = e.target as HTMLElement;
    const refEl = target.closest<HTMLElement>(".blx-block-ref");
    if (refEl?.dataset.blockRef) {
      this.bus.emit("blockRef:hoverEnd", { blockId: refEl.dataset.blockRef });
    }
  };

  private setupLinkClickHandler(): void {
    this.root.addEventListener("click", this.linkClickHandler);
    this.root.addEventListener("touchend", this.touchEndHandler);
    this.root.addEventListener("mouseenter", this.blockRefHoverHandler, true);
    this.root.addEventListener("mouseleave", this.blockRefHoverEndHandler, true);
  }

  private teardownLinkClickHandler(): void {
    this.root.removeEventListener("click", this.linkClickHandler);
    this.root.removeEventListener("touchend", this.touchEndHandler);
    this.root.removeEventListener("mouseenter", this.blockRefHoverHandler, true);
    this.root.removeEventListener("mouseleave", this.blockRefHoverEndHandler, true);
  }

  /**
   * Open a link, delegating to the consumer's `onLinkClick` callback if set.
   * Falls back to `window.open()` in a new tab.
   */
  private activateLink(rawHref: string, event: MouseEvent): void {
    const resolved = resolveUrl(rawHref);
    this.bus.emit("link:click", { href: rawHref, resolvedHref: resolved, originalEvent: event });

    const handled = this.options?.onLinkClick?.(rawHref, resolved, event);
    if (!handled) {
      window.open(resolved, "_blank", "noopener,noreferrer");
    }
  }

  /**
   * Handle a click on a blockRef pill.
   * Scrolls to the referenced block by default.
   * Emits `blockRef:click` so external consumers can also react.
   */
  private activateBlockRef(blockId: string, event: MouseEvent): void {
    this.bus.emit("blockRef:click", { blockId, originalEvent: event });
    // For same-page refs (@:blockId), extract the block ID for scrolling
    const scrollTarget = blockId.startsWith("@:") ? blockId.slice(2) : blockId;
    this.scrollToBlock(scrollTarget, true);
  }

  /** Returns true when two taps on the same element occur within 400ms. */
  private isDoubleTap(target: HTMLElement): boolean {
    const now = Date.now();
    const dt = now - this.lastTapTime;
    const same = this.lastTapTarget === target;
    // Reset after reading so triple-tap doesn't re-trigger
    this.lastTapTarget = null;
    this.lastTapTime = 0;
    return same && dt < 400;
  }

  // ── Inline toolbar ──────────────────────────────────────────

  private setupInlineToolbar(): void {
    this.inlineToolbar = new InlineToolbar((attribute, active) => {
      this.applyInlineFormat(attribute, active);
    });
    this.root.appendChild(this.inlineToolbar.element);

    // Add link button to the toolbar
    this.setupLinkButton();

    // Add highlight button to the toolbar
    this.setupHighlightButton();

    // Track mouse state so toolbar only appears after mouseup
    this._onMouseDown = () => {
      this._mouseDown = true;
      // Clicking clears pending marks (cursor is moving to a new position)
      this.clearPendingMarks();
    };
    this._onMouseUp = () => {
      this._mouseDown = false;
      this.handleSelectionChange();
    };
    document.addEventListener("mousedown", this._onMouseDown);
    document.addEventListener("mouseup", this._onMouseUp);

    // Listen for selection changes to show/hide toolbar
    this.selectionChangeHandler = () => this.handleSelectionChange();
    document.addEventListener("selectionchange", this.selectionChangeHandler);

    // Keyboard shortcuts for formatting (Cmd/Ctrl + B/I/U/K) and
    // clearing pending marks on navigation keys
    this.formatKeyHandler = (e: KeyboardEvent) => {
      // Navigation keys clear pending marks (cursor is moving)
      if (this._pendingMarksCtrl && !e.metaKey && !e.ctrlKey) {
        const nav = e.key === "ArrowLeft" || e.key === "ArrowRight" ||
          e.key === "ArrowUp" || e.key === "ArrowDown" ||
          e.key === "Home" || e.key === "End" ||
          e.key === "PageUp" || e.key === "PageDown" ||
          e.key === "Escape" || e.key === "Tab";
        if (nav) {
          this.clearPendingMarks();
        }
      }
      this.handleFormatKeyDown(e);
    };
    this.root.addEventListener("keydown", this.formatKeyHandler);
  }

  private setupLinkButton(): void {
    this.linkPopover = new LinkPopover(
      (url) => this.applyLinkToSelection(url),
      () => this.removeLinkFromSelection(),
      () => {
        this.floatingScroll.unregister("link-popover");
        this.restoreOverlayCursor();
      },
    );
    this.root.appendChild(this.linkPopover.element);

    this.inlineToolbar?.addButton({
      key: "link",
      label: "Link",
      icon: (container) => {
        container.innerHTML = iconHtml(LinkIcon, 14, { "stroke-width": "2.5" });
      },
      onAction: (ctx) => {
        this.showLinkPopover(ctx);
      },
      isActive: (ctx) => !!ctx.activeAttributes.href,
    });
  }

  private showLinkPopover(ctx: ToolbarActionContext): void {
    if (!this.linkPopover) return;

    this.saveOverlayCursor();

    // Save the selection context for when the popover is submitted
    this._linkContext = ctx;

    // Get existing href if the selection already has one
    const existingUrl = typeof ctx.activeAttributes.href === "string"
      ? ctx.activeAttributes.href
      : undefined;

    // Use the toolbar element position or selection rect
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0) return;
    const selectionRect = sel.getRangeAt(0).getBoundingClientRect();

    this.linkPopover.show(selectionRect, existingUrl);

    // Register with floating scroll manager
    const ctrl = this.controllerMap.get(ctx.blockId);
    if (ctrl) {
      this.floatingScroll.register({
        key: "link-popover",
        anchorEl: ctrl.container,
        onReposition: () => {
          // Link popover focuses its input — just close on scroll
          this.linkPopover?.hide();
        },
        onScrollOut: () => this.linkPopover?.hide(),
        onScrollIn: () => {},
      });
    }
  }

  private _linkContext: ToolbarActionContext | null = null;

  private applyLinkToSelection(url: string): void {
    const ctx = this._linkContext;
    this._linkContext = null;
    this._preOverlayCursor = null; // applied — don't restore old position
    if (!ctx) return;

    const ctrl = this.controllerMap.get(ctx.blockId);
    if (!ctrl) return;

    const tx = new Transaction(ctrl.blockId)
      .applyAttributes(ctx.start, ctx.end, { href: url });
    ctrl.applyTransaction(tx);
    this.restoreSelection(ctrl, ctx.start, ctx.end);
  }

  private removeLinkFromSelection(): void {
    const ctx = this._linkContext;
    this._linkContext = null;
    this._preOverlayCursor = null; // applied — don't restore old position
    if (!ctx) return;

    const ctrl = this.controllerMap.get(ctx.blockId);
    if (!ctrl) return;

    const tx = new Transaction(ctrl.blockId)
      .removeAttributes(ctx.start, ctx.end, ["href"]);
    ctrl.applyTransaction(tx);
    this.restoreSelection(ctrl, ctx.start, ctx.end);
  }

  // ── Highlight picker ──────────────────────────────────────────

  private _highlightContext: ToolbarActionContext | null = null;

  private setupHighlightButton(): void {
    this.highlightPicker = new HighlightPicker(
      (color) => this.applyHighlightToSelection(color),
      () => this.removeHighlightFromSelection(),
      () => {
        this.floatingScroll.unregister("highlight-picker");
        this.restoreOverlayCursor();
      },
    );
    this.root.appendChild(this.highlightPicker.element);

    this.inlineToolbar?.addButton({
      key: "highlight",
      label: "Highlight",
      icon: (container) => {
        container.innerHTML = iconHtml(Pencil, 14);
      },
      onAction: (ctx) => {
        this.showHighlightPicker(ctx);
      },
      isActive: (ctx) => !!ctx.activeAttributes.backgroundColor,
    });
  }

  private showHighlightPicker(ctx: ToolbarActionContext): void {
    if (!this.highlightPicker) return;

    this.saveOverlayCursor();
    this._highlightContext = ctx;

    const activeColor = typeof ctx.activeAttributes.backgroundColor === "string"
      ? ctx.activeAttributes.backgroundColor
      : undefined;

    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0) return;
    const selectionRect = sel.getRangeAt(0).getBoundingClientRect();

    this.highlightPicker.show(selectionRect, activeColor);

    // Register with floating scroll manager
    const ctrl = this.controllerMap.get(ctx.blockId);
    if (ctrl) {
      this.floatingScroll.register({
        key: "highlight-picker",
        anchorEl: ctrl.container,
        onReposition: () => this.highlightPicker?.hide(),
        onScrollOut: () => this.highlightPicker?.hide(),
        onScrollIn: () => {},
      });
    }
  }

  private applyHighlightToSelection(color: string): void {
    const ctx = this._highlightContext;
    this._highlightContext = null;
    this._preOverlayCursor = null;
    if (!ctx) return;

    const ctrl = this.controllerMap.get(ctx.blockId);
    if (!ctrl) return;

    const tx = new Transaction(ctrl.blockId)
      .applyAttributes(ctx.start, ctx.end, { backgroundColor: color });
    ctrl.applyTransaction(tx);
    this.restoreSelection(ctrl, ctx.start, ctx.end);
  }

  private removeHighlightFromSelection(): void {
    const ctx = this._highlightContext;
    this._highlightContext = null;
    this._preOverlayCursor = null;
    if (!ctx) return;

    const ctrl = this.controllerMap.get(ctx.blockId);
    if (!ctrl) return;

    const tx = new Transaction(ctrl.blockId)
      .removeAttributes(ctx.start, ctx.end, ["backgroundColor"]);
    ctrl.applyTransaction(tx);
    this.restoreSelection(ctrl, ctx.start, ctx.end);
  }

  private teardownInlineToolbar(): void {
    if (this._toolbarDebounceTimer !== null) {
      clearTimeout(this._toolbarDebounceTimer);
      this._toolbarDebounceTimer = null;
    }
    if (this.inlineToolbar) {
      this.inlineToolbar.destroy();
      this.inlineToolbar = null;
    }
    if (this.linkPopover) {
      this.linkPopover.destroy();
      this.linkPopover = null;
    }
    if (this.highlightPicker) {
      this.highlightPicker.destroy();
      this.highlightPicker = null;
    }
    if (this.selectionChangeHandler) {
      document.removeEventListener("selectionchange", this.selectionChangeHandler);
      this.selectionChangeHandler = null;
    }
    if (this._onMouseDown) {
      document.removeEventListener("mousedown", this._onMouseDown);
      this._onMouseDown = null;
    }
    if (this._onMouseUp) {
      document.removeEventListener("mouseup", this._onMouseUp);
      this._onMouseUp = null;
    }
    this._mouseDown = false;
    this.selectionForceMountedId = null;
    if (this.formatKeyHandler) {
      this.root.removeEventListener("keydown", this.formatKeyHandler);
      this.formatKeyHandler = null;
    }
    this.floatingScroll.unregister("inline-toolbar");
  }

  private handleSelectionChange(): void {
    // Keep the block with the active selection force-mounted so the
    // viewport never unloads it while the user has a selection there.
    this.updateSelectionForceMount();

    // Let the controller with pending marks know the selection changed,
    // so it can clear them unless the change was caused by text insertion.
    if (this._pendingMarksCtrl) {
      const selNode = window.getSelection()?.anchorNode;
      const selCtrl = selNode ? this.findControllerForNode(selNode) : null;
      if (selCtrl !== this._pendingMarksCtrl) {
        // Focus moved to a different block — force clear
        this._pendingMarksCtrl.clearPendingMarks();
        this._pendingMarksCtrl = null;
      } else {
        this._pendingMarksCtrl.selectionDidChange();
        if (!this._pendingMarksCtrl.getPendingMarks()) {
          this._pendingMarksCtrl = null;
        }
      }
    }

    if (!this.inlineToolbar) return;
    if (this.editorMode !== "insert") {
      this.inlineToolbar.hide();
      this.floatingScroll.unregister("inline-toolbar");
      return;
    }

    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || sel.rangeCount === 0) {
      this.inlineToolbar.hide();
      this.floatingScroll.unregister("inline-toolbar");
      return;
    }

    const range = sel.getRangeAt(0);

    // Only show when selection is within the editor
    if (!this.root.contains(range.commonAncestorContainer)) {
      this.inlineToolbar.hide();
      this.floatingScroll.unregister("inline-toolbar");
      return;
    }

    // Find the block controller that contains the selection
    const ctrl = this.findControllerForNode(range.startContainer);
    if (!ctrl) {
      this.inlineToolbar.hide();
      this.floatingScroll.unregister("inline-toolbar");
      return;
    }

    const block = ctrl.getBlock();
    const plugin = this.getPlugin(block.type);

    // Don't show for non-text blocks or code blocks (code has its own styling)
    // Exception: table cells are contenteditable and support inline formatting
    const isTableCell = block.type === "table" && range.startContainer.parentElement?.closest(".blx-table-cell") != null;
    if ((!plugin.hasTextContent && !isTableCell) || block.type === "code" || (Array.isArray(plugin.allowedAttributes) && plugin.allowedAttributes.length === 0)) {
      this.inlineToolbar.hide();
      this.floatingScroll.unregister("inline-toolbar");
      return;
    }

    // Position at focus (head of selection), not at full selection bounding rect
    let positionRect: DOMRect = range.getBoundingClientRect();
    if (sel.focusNode) {
      try {
        const focusRange = document.createRange();
        focusRange.setStart(sel.focusNode, sel.focusOffset);
        focusRange.collapse(true);
        const r = focusRange.getBoundingClientRect();
        if (r.height > 0) positionRect = r;
      } catch {
        // fall through to full selection rect
      }
    }
    // Guard against zero-size rects (jsdom or collapsed selections)
    if (positionRect.width === 0 && positionRect.height === 0) {
      this.inlineToolbar.hide();
      this.floatingScroll.unregister("inline-toolbar");
      return;
    }

    // Determine which attributes are active across the selection
    let start: number;
    let end: number;
    let activeAttrs: Attributes;
    let applyAttributeFn: (attribute: string, active: boolean) => void;

    if (isTableCell) {
      // Table cell: compute selection relative to the <td>, use cell's AttributedString
      const td = range.startContainer.parentElement?.closest(".blx-table-cell") as HTMLElement | null
        ?? (range.startContainer.nodeType === Node.ELEMENT_NODE
          ? (range.startContainer as HTMLElement).closest(".blx-table-cell") as HTMLElement | null
          : null);
      if (!td) {
        this.inlineToolbar.hide();
        this.floatingScroll.unregister("inline-toolbar");
        return;
      }
      const rowIdx = parseInt(td.getAttribute("data-row") || "0", 10);
      const colIdx = parseInt(td.getAttribute("data-col") || "0", 10);

      // Compute selection range relative to the <td>
      const startRange = document.createRange();
      startRange.selectNodeContents(td);
      startRange.setEnd(range.startContainer, range.startOffset);
      const rawStart = startRange.toString().length;
      const endRange = document.createRange();
      endRange.selectNodeContents(td);
      endRange.setEnd(range.endContainer, range.endOffset);
      const rawEnd = endRange.toString().length;
      start = Math.min(rawStart, rawEnd);
      end = Math.max(rawStart, rawEnd);

      // Get active attributes from the cell's AttributedString spans
      const meta = block.metadata;
      const headerArr = meta.header as (AttributedString | Span[])[];
      const bodyRows = meta.rows as (AttributedString | Span[])[][];
      const rawCell = rowIdx === 0 ? headerArr[colIdx] : bodyRows[rowIdx - 1]?.[colIdx];
      const cell = rawCell instanceof AttributedString ? rawCell
        : Array.isArray(rawCell) ? AttributedString.fromSpans(rawCell as Span[])
        : null;

      if (cell && start < end) {
        activeAttrs = this.getAttributesFromSpans(cell.spans, start, end);
      } else {
        activeAttrs = {};
      }

      applyAttributeFn = (attribute: string, active: boolean) => {
        const currentBlock = ctrl.getBlock();
        const currentMeta = currentBlock.metadata;
        const toAS2 = (v: unknown): AttributedString =>
          v instanceof AttributedString ? v
          : Array.isArray(v) ? AttributedString.fromSpans(v as Span[])
          : AttributedString.empty();
        const currentHeader = (currentMeta.header as unknown[]).map(toAS2);
        const currentBodyRows = (currentMeta.rows as unknown[][]).map(r => r.map(toAS2));
        const currentCell = rowIdx === 0 ? currentHeader[colIdx] : currentBodyRows[rowIdx - 1]?.[colIdx];
        if (!currentCell) return;

        const newCell = active
          ? currentCell.applyAttributes(start, end, { [attribute]: true })
          : currentCell.removeAttributes(start, end, [attribute]);

        if (rowIdx === 0) {
          currentHeader[colIdx] = newCell;
        } else {
          currentBodyRows[rowIdx - 1][colIdx] = newCell;
        }

        const tx = new Transaction(ctrl.blockId)
          .setMetadata("header", currentHeader)
          .setMetadata("rows", currentBodyRows);
        ctrl.applyTransaction(tx);

        // Re-render the block
        const updated = ctrl.getBlock();
        this.getPlugin(updated.type).render(ctrl.container, updated.content, updated.metadata);

        // Restore selection in the re-rendered cell
        this.restoreTableCellSelection(ctrl, rowIdx, colIdx, start, end);
      };
    } else {
      ({ start, end } = this.getControllerSelectionRange(ctrl));
      activeAttrs = this.getSelectionAttributes(ctrl, start, end);
      applyAttributeFn = (attribute: string, active: boolean) => {
        this.applyFormatToController(ctrl, attribute, active, start, end);
      };
    }

    const context: ToolbarActionContext = {
      blockId: ctrl.blockId,
      start,
      end,
      activeAttributes: activeAttrs,
      applyAttribute: applyAttributeFn,
    };

    const registerFloatingScroll = () => {
      this.floatingScroll.register({
        key: "inline-toolbar",
        anchorEl: ctrl.container,
        onReposition: () => {
          const s = window.getSelection();
          if (!s || s.isCollapsed || s.rangeCount === 0) {
            this.inlineToolbar!.hide();
            this.floatingScroll.unregister("inline-toolbar");
            return;
          }
          const rect = s.getRangeAt(0).getBoundingClientRect();
          if (rect.width === 0 && rect.height === 0) {
            this.inlineToolbar!.hide();
            this.floatingScroll.unregister("inline-toolbar");
            return;
          }
          if (this.inlineToolbar!.visible) {
            this.inlineToolbar!.reposition(rect);
          } else {
            this.handleSelectionChange();
          }
        },
        onScrollOut: () => this.inlineToolbar!.hide(),
        onScrollIn: () => this.handleSelectionChange(),
      });
    };

    if (this.inlineToolbar.visible) {
      // Already showing — update button states immediately, no reposition
      this.inlineToolbar.updateActiveAttributes(activeAttrs, context);
      registerFloatingScroll();
    } else if (!this._mouseDown) {
      // Not yet showing and mouse is up — debounce to confirm stability
      if (this._toolbarDebounceTimer !== null) {
        clearTimeout(this._toolbarDebounceTimer);
      }
      this._toolbarDebounceTimer = setTimeout(() => {
        this._toolbarDebounceTimer = null;
        const s = window.getSelection();
        if (!s || s.isCollapsed || s.rangeCount === 0) return;
        // Recompute position from current focus
        let freshRect = positionRect;
        try {
          const fr = document.createRange();
          fr.setStart(s.focusNode!, s.focusOffset);
          fr.collapse(true);
          const r = fr.getBoundingClientRect();
          if (r.height > 0) freshRect = r;
        } catch {
          // use captured positionRect
        }
        if (freshRect.width === 0 && freshRect.height === 0) return;
        this.inlineToolbar!.show(freshRect, activeAttrs, context);
        registerFloatingScroll();
      }, 50);
    }
    // When mouse is down and toolbar not visible: do nothing (wait for mouseup)
  }

  /**
   * Force-mount the block that owns the active text selection so the
   * viewport never unloads it. Release the previous force-mount when
   * the selection moves or collapses.
   */
  private updateSelectionForceMount(): void {
    let newId: string | null = null;

    const sel = window.getSelection();
    if (sel && sel.rangeCount > 0) {
      const range = sel.getRangeAt(0);
      if (this.root.contains(range.commonAncestorContainer)) {
        const ctrl = this.findControllerForNode(range.startContainer);
        if (ctrl) newId = ctrl.blockId;
      }
    }

    if (newId === this.selectionForceMountedId) return;

    // Release previous
    if (this.selectionForceMountedId) {
      this.viewport.releaseForceMounted(this.selectionForceMountedId);
    }
    // Lock new
    if (newId) {
      this.viewport.ensureMounted(newId);
    }
    this.selectionForceMountedId = newId;
  }

  private handleFormatKeyDown(e: KeyboardEvent): void {
    const mod = e.metaKey || e.ctrlKey;
    if (!mod) return;

    // Mod+A: select all toggle — first press selects all text in block,
    // second press (when already fully selected) selects all blocks
    if (e.key.toLowerCase() === "a" && !e.shiftKey) {
      // In normal/visualBlock mode, Mod+A is handled by the keybinding system
      // (setupDocumentKeydown → normalModeActions/visualBlockModeActions)
      // so this handler only fires in insert mode (on this.root).

      // In insert mode, check if current block text is already fully selected
      const sel = window.getSelection();
      if (sel && sel.rangeCount > 0) {
        const ctrl = this.findControllerForNode(sel.getRangeAt(0).startContainer);
        if (ctrl) {
          const block = ctrl.getBlock();
          const { start, end } = this.getControllerSelectionRange(ctrl);
          if (start === 0 && end === block.content.length && block.content.length > 0) {
            // Already fully selected → select all blocks
            e.preventDefault();
            this.selectAllBlocks();
            return;
          }
        }
      }
      // Not fully selected → let browser handle (native select all within block)
      return;
    }

    // Cmd/Ctrl+Shift+Enter: open link at cursor
    if (e.shiftKey && e.key === "Enter") {
      const sel = window.getSelection();
      if (!sel || sel.rangeCount === 0) return;
      const ctrl = this.findControllerForNode(sel.getRangeAt(0).startContainer);
      if (!ctrl) return;
      const block = ctrl.getBlock();
      const plugin = this.getPlugin(block.type);
      if (!plugin.hasTextContent) return;

      const offset = ctrl.getCursorOffset() ?? 0;
      const attrs = block.content.attributesAt(offset > 0 ? offset - 1 : 0);
      if (typeof attrs.href === "string") {
        e.preventDefault();
        this.activateLink(attrs.href, e as unknown as MouseEvent);
      }
      return;
    }

    // Block type conversion shortcuts: Cmd/Ctrl+Shift+0-6
    if (e.shiftKey) {
      const conversionMap: Record<string, { type: string; metadata?: Record<string, unknown> }> = {
        "0": { type: "paragraph" },
        "1": { type: "heading", metadata: { level: 1 } },
        "2": { type: "heading", metadata: { level: 2 } },
        "3": { type: "heading", metadata: { level: 3 } },
        "4": { type: "heading", metadata: { level: 4 } },
        "5": { type: "list", metadata: { ordered: false } },
        "6": { type: "list", metadata: { ordered: true } },
      };

      const conversion = conversionMap[e.key];
      if (conversion) {
        e.preventDefault();
        const blockId = this.getFocusedBlockId();
        if (blockId) {
          this.changeBlockType(blockId, conversion.type, conversion.metadata);
          this.focusBlock(blockId, this.getBlock(blockId)?.content.length ?? 0);
        }
        return;
      }
    }

    // Ctrl/Cmd+Shift+T: cycle heading task status
    if (e.shiftKey && e.key.toLowerCase() === "t") {
      e.preventDefault();
      const blockId = this.getFocusedBlockId();
      if (blockId) this.cycleTaskStatus(blockId);
      return;
    }

    // Ctrl+K: link shortcut
    if (e.key.toLowerCase() === "k" && !e.shiftKey) {
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed || sel.rangeCount === 0) return;
      const ctrl = this.findControllerForNode(sel.getRangeAt(0).startContainer);
      if (!ctrl) return;
      const block = ctrl.getBlock();
      const plugin = this.getPlugin(block.type);
      if (!plugin.hasTextContent || block.type === "code") return;

      e.preventDefault();
      const { start, end } = this.getControllerSelectionRange(ctrl);
      if (start === end) return;

      const activeAttrs = this.getSelectionAttributes(ctrl, start, end);
      const context: ToolbarActionContext = {
        blockId: ctrl.blockId,
        start,
        end,
        activeAttributes: activeAttrs,
        applyAttribute: (attribute, active) => {
          this.applyFormatToController(ctrl, attribute, active, start, end);
        },
      };
      this.showLinkPopover(context);
      return;
    }

    let attribute: string | null = null;

    switch (e.key.toLowerCase()) {
      case "b":
        attribute = "bold";
        break;
      case "i":
        attribute = "italic";
        break;
      case "u":
        attribute = "underline";
        break;
    }

    if (!attribute) return;

    // Find the active block controller
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0) return;

    const ctrl = this.findControllerForNode(sel.getRangeAt(0).startContainer);
    if (!ctrl) return;

    const block = ctrl.getBlock();
    const plugin = this.getPlugin(block.type);
    const isTableCell = block.type === "table";
    if ((!plugin.hasTextContent && !isTableCell) || block.type === "code") return;
    // Block formatting in blocks with no allowed attributes (e.g. title)
    if (Array.isArray(plugin.allowedAttributes) && plugin.allowedAttributes.length === 0) return;

    e.preventDefault();

    // Table cell: use the selection-aware table formatting path with toggle
    if (isTableCell) {
      const range = sel.getRangeAt(0);
      const td = range.startContainer.parentElement?.closest(".blx-table-cell") as HTMLElement | null
        ?? (range.startContainer.nodeType === Node.ELEMENT_NODE
          ? (range.startContainer as HTMLElement).closest(".blx-table-cell") as HTMLElement | null
          : null);
      if (!td) return;
      const rowIdx = parseInt(td.getAttribute("data-row") || "0", 10);
      const colIdx = parseInt(td.getAttribute("data-col") || "0", 10);
      const meta = block.metadata;
      const rawCell = rowIdx === 0
        ? (meta.header as unknown[])[colIdx]
        : (meta.rows as unknown[][])[rowIdx - 1]?.[colIdx];
      const cell = rawCell instanceof AttributedString ? rawCell
        : Array.isArray(rawCell) ? AttributedString.fromSpans(rawCell as Span[])
        : null;
      // Compute selection range relative to <td> to check active state
      const sr = document.createRange();
      sr.selectNodeContents(td);
      sr.setEnd(range.startContainer, range.startOffset);
      const s = sr.toString().length;
      const er = document.createRange();
      er.selectNodeContents(td);
      er.setEnd(range.endContainer, range.endOffset);
      const eLen = er.toString().length;
      const cellStart = Math.min(s, eLen);
      const cellEnd = Math.max(s, eLen);
      const isActive = cell && cellStart < cellEnd
        ? !!this.getAttributesFromSpans(cell.spans, cellStart, cellEnd)[attribute]
        : false;
      this.applyFormatToTableCell(ctrl, range, attribute, !isActive);
      return;
    }

    const { start, end } = this.getControllerSelectionRange(ctrl);

    if (start === end) {
      // Collapsed cursor: toggle a pending mark for future typing
      ctrl.togglePendingMark(attribute, start);
      this._pendingMarksCtrl = ctrl.getPendingMarks() ? ctrl : null;
      return;
    }

    // Check if the attribute is already active
    const activeAttrs = this.getSelectionAttributes(ctrl, start, end);
    const isActive = !!activeAttrs[attribute];

    this.applyFormatToController(ctrl, attribute, !isActive, start, end);
  }

  /** Apply inline formatting to the current selection */
  private applyInlineFormat(attribute: string, active: boolean): void {
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || sel.rangeCount === 0) return;

    const range = sel.getRangeAt(0);
    const ctrl = this.findControllerForNode(range.startContainer);
    if (!ctrl) return;

    const block = ctrl.getBlock();

    // Table cell: format via metadata (cells are contenteditable <td>s, not block content)
    if (block.type === "table") {
      this.applyFormatToTableCell(ctrl, range, attribute, active);
      return;
    }

    const { start, end } = this.getControllerSelectionRange(ctrl);
    if (start === end) return;

    this.applyFormatToController(ctrl, attribute, active, start, end);
  }

  /** Apply inline formatting to a table cell via metadata */
  private applyFormatToTableCell(ctrl: BlockController, range: Range, attribute: string, active: boolean): void {
    const td = range.startContainer.parentElement?.closest(".blx-table-cell") as HTMLElement | null
      ?? (range.startContainer.nodeType === Node.ELEMENT_NODE
        ? (range.startContainer as HTMLElement).closest(".blx-table-cell") as HTMLElement | null
        : null);
    if (!td) return;

    const rowIdx = parseInt(td.getAttribute("data-row") || "0", 10);
    const colIdx = parseInt(td.getAttribute("data-col") || "0", 10);

    // Compute selection range relative to the <td>
    const startRange = document.createRange();
    startRange.selectNodeContents(td);
    startRange.setEnd(range.startContainer, range.startOffset);
    const rawStart = startRange.toString().length;
    const endRange = document.createRange();
    endRange.selectNodeContents(td);
    endRange.setEnd(range.endContainer, range.endOffset);
    const rawEnd = endRange.toString().length;
    const start = Math.min(rawStart, rawEnd);
    const end = Math.max(rawStart, rawEnd);
    if (start === end) return;

    const meta = ctrl.getBlock().metadata;
    const toAS = (v: unknown): AttributedString =>
      v instanceof AttributedString ? v
      : Array.isArray(v) ? AttributedString.fromSpans(v as Span[])
      : AttributedString.empty();
    const header = (meta.header as unknown[]).map(toAS);
    const bodyRows = (meta.rows as unknown[][]).map(r => r.map(toAS));
    const cell = rowIdx === 0 ? header[colIdx] : bodyRows[rowIdx - 1]?.[colIdx];
    if (!cell) return;

    const newCell = active
      ? cell.applyAttributes(start, end, { [attribute]: true })
      : cell.removeAttributes(start, end, [attribute]);

    if (rowIdx === 0) {
      header[colIdx] = newCell;
    } else {
      bodyRows[rowIdx - 1][colIdx] = newCell;
    }

    const tx = new Transaction(ctrl.blockId)
      .setMetadata("header", header)
      .setMetadata("rows", bodyRows);
    ctrl.applyTransaction(tx);

    const updated = ctrl.getBlock();
    this.getPlugin(updated.type).render(ctrl.container, updated.content, updated.metadata);
    this.restoreTableCellSelection(ctrl, rowIdx, colIdx, start, end);
  }

  /** Clear pending marks from the tracked controller */
  private clearPendingMarks(): void {
    if (this._pendingMarksCtrl) {
      this._pendingMarksCtrl.clearPendingMarks();
      this._pendingMarksCtrl = null;
    }
  }

  private applyFormatToController(
    ctrl: BlockController,
    attribute: string,
    active: boolean,
    start: number,
    end: number,
  ): void {
    const tx = new Transaction(ctrl.blockId);
    if (active) {
      tx.applyAttributes(start, end, { [attribute]: true });
    } else {
      tx.removeAttributes(start, end, [attribute]);
    }
    ctrl.applyTransaction(tx);

    // Re-select the formatted range so the user can continue formatting
    this.restoreSelection(ctrl, start, end);
  }

  /**
   * Get the attributes that are common across the entire selection range.
   * An attribute is "active" only if every character in the range has it.
   * Checks all attribute keys used by registered toolbar buttons.
   */
  private getSelectionAttributes(ctrl: BlockController, start: number, end: number): Attributes {
    if (start >= end) return {};

    // Collect all attribute keys from registered toolbar buttons
    const attrKeys = new Set<string>();
    if (this.inlineToolbar) {
      for (const btn of this.inlineToolbar.getButtons()) {
        if (btn.attribute) attrKeys.add(btn.attribute);
      }
    }

    const content = ctrl.getBlock().content;
    const attrs: Record<string, boolean> = {};
    // Track string-valued attributes (like href, backgroundColor) separately
    const STRING_ATTR_KEYS = ["href", "backgroundColor"] as const;
    const stringAttrs: Record<string, string | false> = {};
    let first = true;
    let spanStart = 0;

    for (const span of content.spans) {
      const spanEnd = spanStart + span.text.length;

      // Check if this span overlaps with the selection
      if (spanEnd > start && spanStart < end) {
        if (first) {
          for (const key of attrKeys) {
            attrs[key] = !!span.attributes[key];
          }
          for (const key of STRING_ATTR_KEYS) {
            stringAttrs[key] = typeof span.attributes[key] === "string"
              ? span.attributes[key] as string
              : false;
          }
          first = false;
        } else {
          for (const key of attrKeys) {
            if (attrs[key] && !span.attributes[key]) {
              attrs[key] = false;
            }
          }
          for (const key of STRING_ATTR_KEYS) {
            if (stringAttrs[key] !== false) {
              if (typeof span.attributes[key] !== "string" || span.attributes[key] !== stringAttrs[key]) {
                stringAttrs[key] = false;
              }
            }
          }
        }
      }

      spanStart = spanEnd;
    }

    // Filter to only active attributes
    const result: Attributes = {};
    for (const [key, value] of Object.entries(attrs)) {
      if (value) result[key] = true;
    }
    // Add string attributes
    for (const key of STRING_ATTR_KEYS) {
      if (typeof stringAttrs[key] === "string") {
        result[key] = stringAttrs[key] as string;
      }
    }
    return result;
  }

  /** Get the selection range (start, end) within a block controller's content */
  private getControllerSelectionRange(ctrl: BlockController): { start: number; end: number } {
    const ce = ctrl.contentEditable;
    if (!ce) return { start: 0, end: 0 };

    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0) return { start: 0, end: 0 };

    const range = sel.getRangeAt(0);
    if (!ce.contains(range.startContainer) && !ce.contains(range.endContainer)) {
      return { start: 0, end: 0 };
    }

    const startRange = document.createRange();
    startRange.selectNodeContents(ce);
    startRange.setEnd(range.startContainer, range.startOffset);
    const start = startRange.toString().length;

    const endRange = document.createRange();
    endRange.selectNodeContents(ce);
    endRange.setEnd(range.endContainer, range.endOffset);
    const end = endRange.toString().length;

    return { start: Math.min(start, end), end: Math.max(start, end) };
  }

  /** Restore a text selection after re-rendering */
  private restoreSelection(ctrl: BlockController, start: number, end: number): void {
    const ce = ctrl.contentEditable;
    if (!ce) return;

    const findPos = (offset: number): { node: Node; offset: number } | null => {
      const walker = document.createTreeWalker(ce, NodeFilter.SHOW_TEXT);
      let remaining = offset;
      let node = walker.nextNode();
      while (node) {
        const len = node.textContent?.length ?? 0;
        if (remaining <= len) {
          return { node, offset: remaining };
        }
        remaining -= len;
        node = walker.nextNode();
      }
      // Past end — position at end of last text node
      const lastChild = ce.lastChild;
      if (lastChild?.nodeType === Node.TEXT_NODE) {
        return { node: lastChild, offset: lastChild.textContent?.length ?? 0 };
      }
      return null;
    };

    const startPos = findPos(start);
    const endPos = findPos(end);
    if (!startPos || !endPos) return;

    const sel = window.getSelection();
    if (!sel) return;

    const range = document.createRange();
    range.setStart(startPos.node, startPos.offset);
    range.setEnd(endPos.node, endPos.offset);
    sel.removeAllRanges();
    sel.addRange(range);
  }

  /**
   * Get attributes common across a selection range within an array of spans.
   * Used for table cells where content is in metadata, not block content.
   */
  private getAttributesFromSpans(spans: ReadonlyArray<{ text: string; attributes: Record<string, string | number | boolean> }>, start: number, end: number): Attributes {
    if (start >= end) return {};
    const attrKeys = new Set<string>();
    if (this.inlineToolbar) {
      for (const btn of this.inlineToolbar.getButtons()) {
        if (btn.attribute) attrKeys.add(btn.attribute);
      }
    }
    const attrs: Record<string, boolean> = {};
    let first = true;
    let spanStart = 0;
    for (const span of spans) {
      const spanEnd = spanStart + span.text.length;
      if (spanEnd > start && spanStart < end) {
        if (first) {
          for (const key of attrKeys) {
            attrs[key] = !!span.attributes[key];
          }
          first = false;
        } else {
          for (const key of attrKeys) {
            if (attrs[key] && !span.attributes[key]) {
              attrs[key] = false;
            }
          }
        }
      }
      spanStart = spanEnd;
    }
    const result: Attributes = {};
    for (const [key, value] of Object.entries(attrs)) {
      if (value) result[key] = true;
    }
    return result;
  }

  /** Restore selection in a table cell after re-render */
  private restoreTableCellSelection(ctrl: BlockController, row: number, col: number, start: number, end: number): void {
    const td = ctrl.container.querySelector<HTMLElement>(`[data-row="${row}"][data-col="${col}"]`);
    if (!td) return;

    const findPos = (root: HTMLElement, offset: number): { node: Node; offset: number } | null => {
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      let remaining = offset;
      let node = walker.nextNode();
      while (node) {
        const len = node.textContent?.length ?? 0;
        if (remaining <= len) {
          return { node, offset: remaining };
        }
        remaining -= len;
        node = walker.nextNode();
      }
      const lastChild = root.lastChild;
      if (lastChild?.nodeType === Node.TEXT_NODE) {
        return { node: lastChild, offset: lastChild.textContent?.length ?? 0 };
      }
      return null;
    };

    const startPos = findPos(td, start);
    const endPos = findPos(td, end);
    if (!startPos || !endPos) return;

    const sel = window.getSelection();
    if (!sel) return;
    const range = document.createRange();
    range.setStart(startPos.node, startPos.offset);
    range.setEnd(endPos.node, endPos.offset);
    sel.removeAllRanges();
    sel.addRange(range);
  }

  /** Get the block ID of the currently focused block, or null */
  private getFocusedBlockId(): string | null {
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0) return null;
    const ctrl = this.findControllerForNode(sel.getRangeAt(0).startContainer);
    return ctrl?.blockId ?? null;
  }

  /** Find the BlockController that contains the given DOM node */
  private findControllerForNode(node: Node): BlockController | null {
    let current: Node | null = node;
    while (current && current !== this.root) {
      if (current instanceof HTMLElement && current.classList.contains("blx-block")) {
        const blockId = current.dataset.blockId;
        if (blockId) {
          return this.controllerMap.get(blockId) ?? null;
        }
      }
      current = current.parentNode;
    }
    return null;
  }

  // ── Block action menu helpers ─────────────────────────────────

  private getActionTargetBlockIds(): string[] {
    if (this.editorMode !== "insert" && this.blockSelectAnchor && this.blockSelectFocus) {
      const anchorIdx = this.getBlockIndex(this.blockSelectAnchor);
      const focusIdx = this.getBlockIndex(this.blockSelectFocus);
      const first = Math.min(anchorIdx, focusIdx);
      const last = Math.max(anchorIdx, focusIdx);
      return this.controllers.slice(first, last + 1).map((c) => c.getBlock().id);
    }
    const hovered = this.blockActionMenu?.hoveredBlockId;
    return hovered ? [hovered] : [];
  }

  /** Map a conversion target (type + metadata) to a lucide icon HTML string */
  private static convertTargetIcon(type: string, metadata?: Record<string, unknown>): string | undefined {
    switch (type) {
      case "paragraph": return iconHtml(Pilcrow, 14);
      case "heading": {
        const level = metadata?.level;
        if (level === 1) return iconHtml(Heading1, 14);
        if (level === 2) return iconHtml(Heading2, 14);
        if (level === 3) return iconHtml(Heading3, 14);
        if (level === 4) return iconHtml(Heading4, 14);
        return iconHtml(Heading1, 14);
      }
      case "list":
        return metadata?.ordered ? iconHtml(ListOrdered, 14) : iconHtml(ListIcon, 14);
      case "checklist": return iconHtml(ListChecks, 14);
      case "blockquote": return iconHtml(TextQuote, 14);
      case "code": return iconHtml(CodeIcon, 14);
      default: return undefined;
    }
  }

  /** Returns true if a key descriptor is a non-vim binding (modifier combos or named keys). */
  private static isNonVimKey(descriptor: string): boolean {
    if (/^(ctrl|meta|shift|alt)\+/.test(descriptor)) return true;
    const named = new Set([
      "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight",
      "Delete", "Backspace", "Enter", "Escape", "Tab",
      "Home", "End", "PageUp", "PageDown",
      "F1", "F2", "F3", "F4", "F5", "F6",
      "F7", "F8", "F9", "F10", "F11", "F12",
    ]);
    return named.has(descriptor);
  }

  /** Format a key descriptor as a human-readable OS-aware hint string. */
  private static formatKeyHint(descriptor: string): string {
    const isMac = /Mac|iPhone|iPad|iPod/i.test(navigator.platform);
    const parts = descriptor.split("+");
    const key = parts[parts.length - 1];
    const modifiers = parts.slice(0, -1);

    if (isMac) {
      const modMap: Record<string, string> = { ctrl: "⌃", meta: "⌘", shift: "⇧", alt: "⌥" };
      const keyMap: Record<string, string> = {
        Delete: "⌦", Backspace: "⌫", Enter: "↩", Tab: "⇥", Escape: "⎋",
        ArrowUp: "↑", ArrowDown: "↓", ArrowLeft: "←", ArrowRight: "→",
      };
      return modifiers.map((m) => modMap[m] ?? m).join("") + (keyMap[key] ?? key);
    } else {
      const modMap: Record<string, string> = { ctrl: "Ctrl", shift: "Shift", alt: "Alt", meta: "Win" };
      const keyMap: Record<string, string> = { Delete: "Del", Escape: "Esc" };
      const modStr = modifiers.length > 0
        ? modifiers.map((m) => modMap[m] ?? m).join("+") + "+"
        : "";
      return modStr + (keyMap[key] ?? key);
    }
  }

  /** Return the display hint for the first non-vim keybinding for a command, or undefined. */
  private getKeybindingHint(commandName: string): string | undefined {
    const isMac = /Mac|iPhone|iPad|iPod/i.test(navigator.platform);

    const candidates: string[] = [];
    for (const [key, cmd] of Object.entries(this.keybindings.normal)) {
      if (cmd === commandName && Editor.isNonVimKey(key)) {
        candidates.push(key);
      }
    }

    if (candidates.length === 0) return undefined;

    let preferred: string | undefined;
    if (isMac) {
      preferred =
        candidates.find((k) => k.startsWith("meta+")) ??
        candidates.find((k) => !k.startsWith("ctrl+")) ??
        candidates[0];
    } else {
      const nonMeta = candidates.filter((k) => !k.startsWith("meta+"));
      preferred = nonMeta[0] ?? candidates[0];
    }

    return preferred ? Editor.formatKeyHint(preferred) : undefined;
  }

  private buildActionMenuItems(): BlockActionMenuEntry[] {
    const blockIds = this.getActionTargetBlockIds();
    if (blockIds.length === 0) return [];

    const blocks = blockIds.map((id) => this.getBlock(id)).filter(Boolean) as import("./types").Block[];

    // If all target blocks are both immovable AND inconvertible, hide entire menu
    if (blocks.every((b) => {
      const p = this.getPlugin(b.type);
      return p.immovable && p.inconvertible;
    })) return [];

    const items: BlockActionMenuEntry[] = [];

    // ── Convert section ──

    const makeTargetKey = (type: string, metadata?: Record<string, unknown>) =>
      metadata ? `${type}:${JSON.stringify(metadata)}` : type;

    /** Check if a block already matches a conversion target */
    const blockMatchesTarget = (block: import("./types").Block, targetType: string, targetMeta?: Record<string, unknown>) => {
      if (block.type !== targetType) return false;
      if (!targetMeta) return true;
      // Check that all keys in targetMeta match the block's metadata
      return Object.entries(targetMeta).every(([k, v]) => block.metadata[k] === v);
    };

    // Get conversion targets for each block, intersect to find common targets
    const targetSets = blocks.map((block) =>
      this.schema.getConversionTargets(block.type),
    );

    // Union of all target types (show all possible), mark disabled if not in intersection
    const allTargetKeys = new Map<string, { type: string; label: string; metadata?: Record<string, unknown> }>();
    for (const targets of targetSets) {
      for (const t of targets) {
        const key = makeTargetKey(t.type, t.metadata as Record<string, unknown> | undefined);
        if (!allTargetKeys.has(key)) {
          allTargetKeys.set(key, t);
        }
      }
    }

    // Check which targets are available for ALL blocks
    for (const [key, target] of allTargetKeys) {
      // Skip if ALL blocks already match this target
      const allAlready = blocks.every((b) =>
        blockMatchesTarget(b, target.type, target.metadata as Record<string, unknown> | undefined),
      );
      if (allAlready) continue;

      const availableForAll = targetSets.every((targets) =>
        targets.some((t) => {
          const tKey = makeTargetKey(t.type, t.metadata as Record<string, unknown> | undefined);
          return tKey === key;
        }),
      );

      items.push({
        key: `convert:${key}`,
        label: target.label,
        icon: Editor.convertTargetIcon(target.type, target.metadata as Record<string, unknown> | undefined),
        section: "convert",
        disabled: !availableForAll,
        onAction: (ids) => {
          // Code block special case: merge all selected blocks into one
          // code block with their content exported as markdown.
          if (target.type === "code" && ids.length > 1) {
            const jsonBlocks = ids
              .map((id) => this.getBlock(id))
              .filter(Boolean)
              .map((b) => blockToJSON(b!));
            const md = blocksToMarkdown(jsonBlocks);
            const firstId = ids[0];
            // Remove all blocks except the first
            for (let i = ids.length - 1; i >= 1; i--) {
              this.removeBlock(ids[i]);
            }
            this.changeBlockType(firstId, "code", { language: "markdown" });
            const ctrl = this.controllerMap.get(firstId);
            if (ctrl) {
              const newContent = AttributedString.fromPlain(md.trimEnd());
              ctrl.updateBlock({ content: newContent });
              ctrl.rerender();

              // Emit contentChanged so AutomergeSync propagates the new code content
              this.bus.emit("block:contentChanged", {
                blockId: firstId,
                content: newContent,
                metadata: { language: "markdown" },
              });
            }
            this.focusBlock(firstId, 0);
            return;
          }

          for (const id of ids) {
            this.changeBlockType(id, target.type, target.metadata as Record<string, unknown> | undefined);
          }
          // Focus the first block after conversion
          if (ids.length > 0) {
            this.focusBlock(ids[0], 0);
          }
        },
      });
    }

    // ── Action section ──
    items.push({
      key: "refine-ai",
      label: "Refine with AI",
      icon: iconHtml(Sparkles, 14),
      section: "action",
      onAction: (ids) => {
        this.bus.emit("block:refineWithAI", { blockIds: ids });
      },
    });

    items.push({
      key: "copy-link",
      label: "Copy Link To",
      icon: iconHtml(CopyIcon, 14),
      section: "action",
      disabled: blockIds.length > 1,
      onAction: (ids) => {
        if (ids.length === 1) {
          const url = `${window.location.origin}${window.location.pathname}#block-${ids[0]}`;
          navigator.clipboard?.writeText(url).then(() => {
            Toast.show("Link copied!", { type: "success", duration: 2500 });
          }).catch(() => {
            Toast.show("Failed to copy link", { type: "error" });
          });
        }
      },
    });

    // ── Heading task status ──
    const headingBlocks = blocks.filter((b) => b.type === "heading");
    if (headingBlocks.length > 0 && headingBlocks.length === blocks.length) {
      const currentStatus = headingBlocks.length === 1
        ? (headingBlocks[0].metadata.taskStatus as string | undefined)
        : undefined;
      const hasAnyStatus = headingBlocks.some((b) => b.metadata.taskStatus);

      if (!hasAnyStatus) {
        items.push({
          key: "task-make",
          label: "Make task",
          icon: iconHtml(CircleCheckBig, 14),
          section: "task",
          onAction: (ids) => {
            for (const id of ids) {
              const ctrl = this.controllerMap.get(id);
              if (!ctrl) continue;
              const tx = new Transaction(id).setMetadata("taskStatus", "todo");
              ctrl.applyTransaction(tx);
            }
          },
        });
      } else {
        const statuses: Array<{ key: string; label: string; value: string }> = [
          { key: "task-todo", label: "Todo", value: "todo" },
          { key: "task-in-progress", label: "In Progress", value: "in-progress" },
          { key: "task-done", label: "Done", value: "done" },
        ];

        for (const s of statuses) {
          if (s.value === currentStatus) continue;
          items.push({
            key: s.key,
            label: s.label,
            icon: iconHtml(CircleCheckBig, 14),
            section: "task",
            onAction: (ids) => {
              for (const id of ids) {
                const ctrl = this.controllerMap.get(id);
                if (!ctrl) continue;
                const tx = new Transaction(id).setMetadata("taskStatus", s.value);
                ctrl.applyTransaction(tx);
              }
            },
          });
        }

        items.push({
          key: "task-remove",
          label: "Remove task status",
          icon: iconHtml(CircleCheckBig, 14),
          section: "task",
          onAction: (ids) => {
            for (const id of ids) {
              const ctrl = this.controllerMap.get(id);
              if (!ctrl) continue;
              const tx = new Transaction(id).setMetadata("taskStatus", undefined);
              ctrl.applyTransaction(tx);
            }
          },
        });
      }
    }

    // ── Agenda items (available on all blocks except code) ──
    const agendaBlocks = blocks.filter((b) => b.type !== "code");
    if (agendaBlocks.length > 0 && agendaBlocks.length === blocks.length) {
      const hasAgendaDate = agendaBlocks.some((b) =>
        b.metadata.dueDate || b.metadata.scheduledDate || b.metadata.eventDate || b.metadata.agendaDate,
      );
      if (hasAgendaDate) {
        items.push({
          key: "agenda-edit",
          label: "Change agenda item",
          icon: iconHtml(History, 14),
          section: "task",
          onAction: (ids) => {
            const id = ids[0];
            const block = this.getBlock(id);
            if (!block) return;
            // Resolve the active date and role
            const dateInfo = resolveBlockDisplayDate(block);
            if (dateInfo) {
              this.bus.emit("block:agendaEdit", {
                blockId: id,
                role: dateInfo.role,
                date: dateInfo.date,
              });
            }
          },
        });
        items.push({
          key: "agenda-remove",
          label: "Remove agenda item",
          icon: iconHtml(ClockFading, 14),
          section: "task",
          onAction: (ids) => {
            for (const id of ids) {
              const block = this.getBlock(id);
              if (!block) continue;
              // Remove all date roles
              const ctrl = this.controllerMap.get(id);
              if (!ctrl) continue;
              const tx = new Transaction(id)
                .setMetadata("dueDate", undefined)
                .setMetadata("scheduledDate", undefined)
                .setMetadata("eventDate", undefined)
                .setMetadata("recurrence", undefined)
                .setMetadata("agendaDate", undefined);
              ctrl.applyTransaction(tx);
            }
          },
        });
      } else {
        items.push({
          key: "agenda-set",
          label: "Set agenda item",
          icon: iconHtml(ClockPlus, 14),
          section: "task",
          onAction: (ids) => {
            // Open date picker for the first block
            const id = ids[0];
            this.openAgendaPickerForEdit(id, "");
          },
        });
      }
    }

    // ── Custom (plugin) items ──
    for (const custom of this.customActionItems) {
      items.push({
        ...custom,
        section: custom.section ?? "action",
        disabled: custom.disabled ?? (custom.isDisabled ? custom.isDisabled(blockIds) : false),
      } as BlockActionMenuEntry);
    }

    // ── Danger section (separated) ──
    const hasImmovable = blocks.some((b) => this.getPlugin(b.type).immovable);
    if (!hasImmovable) {
      items.push({
        key: "delete",
        label: "Delete",
        icon: iconHtml(Trash2, 14),
        section: "danger",
        danger: true,
        commandName: "deleteBlock",
        hint: this.getKeybindingHint("deleteBlock"),
        onAction: (ids) => {
          if (this.editorMode !== "insert") {
            this.deleteBlockSelection();
          } else {
            for (const id of ids) {
              this.removeBlock(id);
            }
            // Ensure at least one block exists
            if (this.controllers.length === 0) {
              const newBlock = this.addBlock("paragraph");
              this.focusBlock(newBlock.id, 0);
            }
          }
        },
      });
    }

    return items;
  }

  // ── Right-click context menu ──────────────────────────────────

  /**
   * Resolve block IDs for right-click context menu.
   * If blocks are selected and the click is on a selected block, use the selection.
   * Otherwise, use the single block under the click.
   */
  private resolveContextMenuBlockIds(e: MouseEvent): string[] {
    const target = e.target as HTMLElement;
    const blockEl = target.closest?.(".blx-block") as HTMLElement | null;
    if (!blockEl || !this.root.contains(blockEl)) return [];

    const clickedBlockId = blockEl.dataset.blockId;
    if (!clickedBlockId) return [];

    // If we have a block selection and the clicked block is within it, use the selection
    const selectedIds = this.getSelectedBlockIds();
    if (selectedIds && selectedIds.includes(clickedBlockId)) {
      return selectedIds;
    }

    return [clickedBlockId];
  }

  /** Build context menu items for given block IDs */
  private buildContextMenuItems(blockIds: string[]): BlockContextMenuEntry[] {
    const items: BlockContextMenuEntry[] = [];

    // ── Clipboard section ──
    items.push({
      key: "copy",
      label: "Copy",
      icon: iconHtml(CopyIcon, 14),
      section: "clipboard",
      onAction: (ids) => {
        const blocks = ids.map((id) => this.getBlock(id)).filter(Boolean) as Block[];
        if (blocks.length > 0) {
          copyBlocksToClipboard(blocks);
        }
      },
    });

    items.push({
      key: "cut",
      label: "Cut",
      icon: iconHtml(Scissors, 14),
      section: "clipboard",
      onAction: (ids) => {
        const blocks = ids.map((id) => this.getBlock(id)).filter(Boolean) as Block[];
        if (blocks.length > 0) {
          copyBlocksToClipboard(blocks);
          // Delete the blocks
          if (this.editorMode !== "insert" && this.getSelectedBlockIds()?.length) {
            this.deleteBlockSelection();
          } else {
            for (const id of ids) {
              this.removeBlock(id);
            }
            if (this.controllers.length === 0) {
              const newBlock = this.addBlock("paragraph");
              this.focusBlock(newBlock.id, 0);
            }
          }
        }
      },
    });

    items.push({
      key: "paste",
      label: "Paste",
      icon: iconHtml(ClipboardPasteIcon, 14),
      section: "clipboard",
      onAction: (ids) => {
        readBlocksFromClipboard().then((clipboardBlocks) => {
          if (clipboardBlocks && clipboardBlocks.length > 0) {
            // Assign fresh IDs to avoid duplicates
            for (const b of clipboardBlocks) {
              b.id = generateId();
            }
            // If in block selection mode, delete first, then paste
            if (this.editorMode !== "insert" && this.getSelectedBlockIds()?.length) {
              const nextId = this.deleteBlockSelection();
              this.exitToInsertMode(nextId);
              this.pasteBlocks(clipboardBlocks);
            } else {
              // Insert after the last target block
              const lastId = ids[ids.length - 1];
              const lastIdx = this.getBlockIndex(lastId);
              if (lastIdx >= 0) {
                this.focusBlock(lastId, this.getBlock(lastId)?.content.length ?? 0);
              }
              this.pasteBlocks(clipboardBlocks);
            }
          }
        });
      },
    });

    // ── Danger section ──
    items.push({
      key: "delete",
      label: "Delete",
      icon: iconHtml(Trash2, 14),
      section: "danger",
      danger: true,
      onAction: (ids) => {
        if (this.editorMode !== "insert" && this.getSelectedBlockIds()?.length) {
          this.deleteBlockSelection();
        } else {
          for (const id of ids) {
            this.removeBlock(id);
          }
          if (this.controllers.length === 0) {
            const newBlock = this.addBlock("paragraph");
            this.focusBlock(newBlock.id, 0);
          }
        }
      },
    });

    // ── Custom items ──
    for (const custom of this.customContextItems) {
      items.push({ ...custom });
    }

    return items;
  }

  /** Add a custom item to the right-click context menu */
  addContextMenuItem(entry: BlockContextMenuEntry): void {
    this.customContextItems.push(entry);
  }

  /** Remove a custom item from the right-click context menu */
  removeContextMenuItem(key: string): void {
    const idx = this.customContextItems.findIndex((e) => e.key === key);
    if (idx >= 0) this.customContextItems.splice(idx, 1);
  }

  // ── Clipboard keyboard shortcuts ────────────────────────────────

  private clipboardKeyHandler: ((e: KeyboardEvent) => void) | null = null;

  private setupClipboardShortcuts(): void {
    this.clipboardKeyHandler = (e: KeyboardEvent) => {
      // Don't intercept when focus is in a native input
      const tag = document.activeElement?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;

      const mod = e.metaKey || e.ctrlKey;
      if (!mod) return;

      const key = e.key.toLowerCase();

      // Cmd/Ctrl+C: copy blocks when in block selection mode
      if (key === "c" && !e.shiftKey) {
        const selectedIds = this.getSelectedBlockIds();
        if (selectedIds && selectedIds.length > 0) {
          e.preventDefault();
          const blocks = selectedIds.map((id) => this.getBlock(id)).filter(Boolean) as Block[];
          copyBlocksToClipboard(blocks);
          return;
        }
      }

      // Cmd/Ctrl+X: cut blocks when in block selection mode
      if (key === "x" && !e.shiftKey) {
        const selectedIds = this.getSelectedBlockIds();
        if (selectedIds && selectedIds.length > 0) {
          e.preventDefault();
          const blocks = selectedIds.map((id) => this.getBlock(id)).filter(Boolean) as Block[];
          copyBlocksToClipboard(blocks);
          this.deleteBlockSelection();
          return;
        }
      }

      // Cmd/Ctrl+V: paste blocks from clipboard (when in block selection mode)
      if (key === "v" && !e.shiftKey) {
        if (this.editorMode !== "insert") {
          e.preventDefault();
          this.pasteBlocksFromClipboard();
          return;
        }
      }
    };

    document.addEventListener("keydown", this.clipboardKeyHandler);
  }

  /**
   * Read blocks from clipboard and paste AFTER the focused block as discrete
   * new blocks (no content merging). Used by `p` in normal/visual modes.
   */
  private async pasteBlocksFromClipboard(): Promise<void> {
    const clipboardBlocks = await readBlocksFromClipboard();
    if (!clipboardBlocks || clipboardBlocks.length === 0) return;

    // Assign fresh IDs to avoid duplicates
    for (const b of clipboardBlocks) {
      b.id = generateId();
    }

    const focusId = this.blockSelectFocus;
    if (!focusId) return;
    const focusIdx = this.getBlockIndex(focusId);
    if (focusIdx < 0) return;

    const cursor: CursorState = { blockId: focusId, offset: 0 };
    this.undoManager.beginGroup(cursor);
    this.crdtLog?.beginGroup(cursor);

    const created: Block[] = [];
    try {
      let insertIndex = focusIdx + 1;
      for (const json of clipboardBlocks) {
        created.push(this.addBlock(blockFromJSON(json), insertIndex++));
      }
    } finally {
      const endCursor = created.length > 0
        ? { blockId: created[created.length - 1].id, offset: 0 }
        : cursor;
      this.undoManager.endGroup(endCursor);
      this.crdtLog?.endGroup(endCursor);
    }

    // Move focus to last pasted block
    if (created.length > 0) {
      const lastId = created[created.length - 1].id;
      this.blockSelectAnchor = lastId;
      this.blockSelectFocus = lastId;
      this.bus.emit("selection:blockSelect", { state: this.buildMultiBlockSelection() });
    }

    this.recomputeListIndices();
    this.applyBlockSelectionCSS();
  }

  /**
   * Read blocks from clipboard and paste BEFORE the focused block as discrete
   * new blocks. Used by `P` in normal/visual modes.
   */
  private async pasteBlocksBeforeFromClipboard(): Promise<void> {
    const clipboardBlocks = await readBlocksFromClipboard();
    if (!clipboardBlocks || clipboardBlocks.length === 0) return;

    // Assign fresh IDs to avoid duplicates
    for (const b of clipboardBlocks) {
      b.id = generateId();
    }

    const focusId = this.blockSelectFocus;
    if (!focusId) return;
    const focusIdx = this.getBlockIndex(focusId);
    if (focusIdx < 0) return;

    const cursor: CursorState = { blockId: focusId, offset: 0 };
    this.undoManager.beginGroup(cursor);
    this.crdtLog?.beginGroup(cursor);

    const created: Block[] = [];
    try {
      let insertIndex = focusIdx;
      for (const json of clipboardBlocks) {
        created.push(this.addBlock(blockFromJSON(json), insertIndex++));
      }
    } finally {
      const endCursor = created.length > 0
        ? { blockId: created[created.length - 1].id, offset: 0 }
        : cursor;
      this.undoManager.endGroup(endCursor);
      this.crdtLog?.endGroup(endCursor);
    }

    // Move focus to last pasted block
    if (created.length > 0) {
      const lastId = created[created.length - 1].id;
      this.blockSelectAnchor = lastId;
      this.blockSelectFocus = lastId;
      this.bus.emit("selection:blockSelect", { state: this.buildMultiBlockSelection() });
    }

    this.recomputeListIndices();
    this.applyBlockSelectionCSS();
  }

  // ── Ordered list index recomputation ─────────────────────────

  /**
   * Walk all blocks and set `<ol start="N">` on consecutive ordered list
   * blocks at the same indent level.  Non-list blocks or a change in
   * indent level reset the counter.
   */
  private recomputeListIndices(): void {
    // Track running counters per indent level.
    // When we encounter a non-ordered-list block or the indent level
    // changes, we reset counters at that level and deeper.
    const counters = new Map<number, number>();

    for (const ctrl of this.controllers) {
      const block = ctrl.getBlock();
      const indentLevel = typeof block.metadata.indentLevel === "number"
        ? block.metadata.indentLevel
        : 0;
      const isOrderedList = block.type === "list" && block.metadata.ordered === true;

      if (!isOrderedList) {
        // Non-ordered-list block resets counter at its indent level and deeper
        counters.delete(indentLevel);
        // Also reset deeper levels
        for (const key of counters.keys()) {
          if (key >= indentLevel) counters.delete(key);
        }
        continue;
      }

      // Ordered list: get or initialize counter at this indent level
      const currentCount = counters.get(indentLevel) ?? 0;
      const startValue = currentCount + 1;
      counters.set(indentLevel, startValue);

      // Set the `start` attribute on the <ol> element
      const ol = ctrl.container.querySelector("ol");
      if (ol) {
        ol.setAttribute("start", String(startValue));
      }
    }
  }

  private scheduleListIndexRecompute(): void {
    if (this.listIndexRecomputeScheduled) return;
    this.listIndexRecomputeScheduled = true;
    queueMicrotask(() => {
      this.listIndexRecomputeScheduled = false;
      this.recomputeListIndices();
    });
  }

  /**
   * Focus a table block's cell directly, bypassing block-level focus.
   * @param direction "down" focuses first row, "up" focuses last row.
   */
  private focusTableCell(
    blockId: string,
    direction: "up" | "down",
  ): void {
    this.blurNonTextBlock();
    const ctrl = this.controllerMap.get(blockId);
    if (!ctrl) return;

    this.viewport.ensureMounted(blockId);
    const block = ctrl.getBlock();
    const bodyRows = block.metadata.rows as unknown[];
    const totalRows = 1 + (Array.isArray(bodyRows) ? bodyRows.length : 0);
    const row = direction === "down" ? 0 : totalRows - 1;
    const cell = ctrl.container.querySelector<HTMLElement>(
      `[data-row="${row}"][data-col="0"]`,
    );
    if (cell) {
      cell.focus();
      this._lastFocusedBlockId = blockId;
    } else {
      // Fallback to block-level focus
      this.focusNonTextBlock(blockId);
    }
  }

  // ── Non-text block focus (Image, YouTube, HR) ──────────────────

  private focusNonTextBlock(blockId: string): void {
    // Clear any existing non-text focus
    this.blurNonTextBlock();

    const ctrl = this.controllerMap.get(blockId);
    if (!ctrl) return;

    // Ensure block content is rendered before focusing
    this.viewport.ensureMounted(blockId);
    this.focusedNonTextBlockId = blockId;
    ctrl.container.classList.add("blx-block-focused");
    ctrl.container.scrollIntoView({ behavior: "smooth", block: "nearest" });

    // Blur any focused contenteditable to ensure keydown goes to document
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }

    // Hide custom caret — non-text blocks use a focus ring instead
    this.customCaret?.hide();

    // Install capture-phase keydown handler
    this.nonTextKeyHandler = (e: KeyboardEvent) => {
      if (!this.focusedNonTextBlockId) return;
      const id = this.focusedNonTextBlockId;
      const idx = this.getBlockIndex(id);

      // If focus is inside an input/textarea in the block, let keys pass through
      // (except Escape, which returns to block-level focus)
      const active = document.activeElement;
      const blockCtrl = this.controllerMap.get(id);
      if (
        active &&
        blockCtrl?.container.contains(active) &&
        (active.tagName === "INPUT" || active.tagName === "TEXTAREA")
      ) {
        if (e.key === "Escape") {
          e.preventDefault();
          (active as HTMLElement).blur();
        }
        return;
      }

      // Alt+Arrow: block reordering (same as text blocks)
      if (e.altKey && !e.shiftKey && !e.ctrlKey && !e.metaKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
        e.preventDefault();
        this.bus.emit(e.key === "ArrowUp" ? "block:moveUp" : "block:moveDown", { blockId: id });
        return;
      }

      if (e.key === "ArrowDown" || e.key === "ArrowRight") {
        e.preventDefault();
        this.blurNonTextBlock();
        // Move to next block
        for (let i = idx + 1; i < this.controllers.length; i++) {
          const c = this.controllers[i];
          const p = this.getPlugin(c.getBlock().type);
          if (p.hasTextContent) {
            this.focusBlock(c.getBlock().id, 0);
            return;
          } else {
            this.focusNonTextBlock(c.getBlock().id);
            return;
          }
        }
        // No next block found — create a new paragraph at the end
        const newBlock = this.addBlock("paragraph", idx + 1);
        this.focusBlock(newBlock.id, 0);
      } else if (e.key === "ArrowUp" || e.key === "ArrowLeft") {
        e.preventDefault();
        this.blurNonTextBlock();
        // Move to previous block
        for (let i = idx - 1; i >= 0; i--) {
          const c = this.controllers[i];
          const p = this.getPlugin(c.getBlock().type);
          if (p.hasTextContent) {
            const block = c.getBlock();
            this.focusBlock(block.id, block.content.length);
            return;
          } else {
            this.focusNonTextBlock(c.getBlock().id);
            return;
          }
        }
      } else if (e.key === "Backspace" || e.key === "Delete") {
        e.preventDefault();
        this.blurNonTextBlock();
        // Focus neighbor before removing
        const prevTextIdx = this.findTextBlockIndex(idx, -1);
        const nextTextIdx = this.findTextBlockIndex(idx, 1);
        this.removeBlock(id);
        if (nextTextIdx !== -1 && nextTextIdx - 1 < this.controllers.length) {
          // After removal, the block that was at nextTextIdx is now at nextTextIdx - 1
          const c = this.controllers[nextTextIdx - 1];
          if (c) this.focusBlock(c.getBlock().id, 0);
        } else if (prevTextIdx !== -1) {
          const c = this.controllers[prevTextIdx];
          if (c) {
            const b = c.getBlock();
            this.focusBlock(b.id, b.content.length);
          }
        } else if (this.controllers.length === 0) {
          this.addBlock("paragraph");
          this.focusBlock(this.controllers[0].getBlock().id, 0);
        }
      } else if (e.key === "Enter") {
        e.preventDefault();
        // Table blocks: Enter focuses the first cell for editing
        const blockCtrl2 = this.controllerMap.get(id);
        if (blockCtrl2 && blockCtrl2.getBlock().type === "table") {
          this.blurNonTextBlock();
          const firstCell = blockCtrl2.container.querySelector<HTMLElement>(
            '[data-row="0"][data-col="0"]',
          );
          if (firstCell) {
            firstCell.focus();
          }
          return;
        }
        // Excalidraw blocks: Enter opens the editor modal
        if (blockCtrl2 && blockCtrl2.getBlock().type === "excalidraw") {
          this.blurNonTextBlock();
          blockCtrl2.container.dispatchEvent(
            new CustomEvent("blx-excalidraw-open", { bubbles: true }),
          );
          return;
        }
        this.blurNonTextBlock();
        const newBlock = this.addBlock("paragraph", idx + 1);
        this.focusBlock(newBlock.id, 0);
      } else if (e.key === " ") {
        e.preventDefault();
        // Excalidraw blocks: Space opens the editor modal
        const blockCtrl3 = this.controllerMap.get(id);
        if (blockCtrl3 && blockCtrl3.getBlock().type === "excalidraw") {
          this.blurNonTextBlock();
          blockCtrl3.container.dispatchEvent(
            new CustomEvent("blx-excalidraw-open", { bubbles: true }),
          );
        }
      } else if (e.key === "Escape") {
        e.preventDefault();
        this.blurNonTextBlock();
      }
    };
    document.addEventListener("keydown", this.nonTextKeyHandler, true);
  }

  private blurNonTextBlock(): void {
    if (this.focusedNonTextBlockId) {
      const ctrl = this.controllerMap.get(this.focusedNonTextBlockId);
      if (ctrl) {
        ctrl.container.classList.remove("blx-block-focused");
      }
      this.focusedNonTextBlockId = null;
    }
    if (this.nonTextKeyHandler) {
      document.removeEventListener("keydown", this.nonTextKeyHandler, true);
      this.nonTextKeyHandler = null;
    }
  }

  /** Find the nearest text block index in the given direction (-1 or 1). */
  private findTextBlockIndex(fromIndex: number, direction: -1 | 1): number {
    const start = fromIndex + direction;
    const end = direction === 1 ? this.controllers.length : -1;
    for (let i = start; i !== end; i += direction) {
      if (this.getPlugin(this.controllers[i].getBlock().type).hasTextContent) {
        return i;
      }
    }
    return -1;
  }

  // ── Media block handlers (YouTube, Image) ──────────────────────

  private removeImageDropZone(): void {
    if (this.imageDropZone?.parentNode) {
      this.imageDropZone.remove();
    }
  }

  private showDropRejectOverlay(): void {
    if (!this.dropRejectOverlay) {
      this.dropRejectOverlay = document.createElement("div");
      this.dropRejectOverlay.classList.add("blx-drop-reject-overlay");
      this.dropRejectOverlay.innerHTML =
        `<span class="blx-drop-reject-nudge">${iconHtml(ChevronsLeft, 28)}</span>` +
        `<span class="blx-drop-reject-msg">Drop on sidebar to import</span>`;
    }
    if (!this.dropRejectOverlay.parentNode) {
      this.root.appendChild(this.dropRejectOverlay);
    }
  }

  private removeDropRejectOverlay(): void {
    if (this.dropRejectOverlay?.parentNode) {
      this.dropRejectOverlay.remove();
    }
  }

  private setupMediaBlockHandlers(): void {
    // YouTube: listen for blx-youtube-commit custom events bubbling up
    this.root.addEventListener("blx-youtube-commit", ((e: CustomEvent) => {
      const detail = e.detail as { videoId: string; startTime?: number };
      const container = (e.target as HTMLElement).closest("[data-block-id]");
      if (!container) return;
      const blockId = container.getAttribute("data-block-id");
      if (!blockId) return;
      const ctrl = this.controllerMap.get(blockId);
      if (!ctrl) return;
      const tx = new Transaction(blockId)
        .setMetadata("videoId", detail.videoId);
      if (detail.startTime !== undefined) {
        tx.setMetadata("startTime", detail.startTime);
      }
      ctrl.applyTransaction(tx);
    }) as EventListener);

    // Image: listen for blx-image-commit custom events
    this.root.addEventListener("blx-image-commit", ((e: CustomEvent) => {
      const detail = e.detail as { src: string };
      const container = (e.target as HTMLElement).closest("[data-block-id]");
      if (!container) return;
      const blockId = container.getAttribute("data-block-id");
      if (!blockId) return;
      const ctrl = this.controllerMap.get(blockId);
      if (!ctrl) return;
      const tx = new Transaction(blockId).setMetadata("src", detail.src);
      ctrl.applyTransaction(tx);
    }) as EventListener);

    // Image: persist intrinsic dimensions on first load so subsequent
    // renders can reserve the correct aspect-ratio space, preventing CLS.
    this.root.addEventListener("blx-image-dimensions", ((e: CustomEvent) => {
      const detail = e.detail as { naturalWidth: number; naturalHeight: number };
      const container = (e.target as HTMLElement).closest("[data-block-id]");
      if (!container) return;
      const blockId = container.getAttribute("data-block-id");
      if (!blockId) return;
      const ctrl = this.controllerMap.get(blockId);
      if (!ctrl) return;
      const tx = new Transaction(blockId)
        .setMetadata("naturalWidth", detail.naturalWidth)
        .setMetadata("naturalHeight", detail.naturalHeight);
      ctrl.applyTransaction(tx);
    }) as EventListener);

    // Image: resize events
    this.root.addEventListener("blx-image-resize", ((e: CustomEvent) => {
      const detail = e.detail as { width: number };
      const container = (e.target as HTMLElement).closest("[data-block-id]");
      if (!container) return;
      const blockId = container.getAttribute("data-block-id");
      if (!blockId) return;
      const ctrl = this.controllerMap.get(blockId);
      if (!ctrl) return;
      const tx = new Transaction(blockId).setMetadata("width", detail.width);
      ctrl.applyTransaction(tx);
    }) as EventListener);

    // Image: caption change events
    this.root.addEventListener("blx-image-caption-change", ((e: CustomEvent) => {
      const detail = e.detail as { caption: string };
      const container = (e.target as HTMLElement).closest("[data-block-id]");
      if (!container) return;
      const blockId = container.getAttribute("data-block-id");
      if (!blockId) return;
      const ctrl = this.controllerMap.get(blockId);
      if (!ctrl) return;
      const tx = new Transaction(blockId).setMetadata("caption", detail.caption);
      ctrl.applyTransaction(tx);
    }) as EventListener);

    // ── Table events ──────────────────────────────────────────────

    // Helper functions for Format A table operations
    // Cells may be AttributedString instances or raw Span[] after Automerge sync
    const toAS = (v: unknown): AttributedString =>
      v instanceof AttributedString ? v
      : Array.isArray(v) ? AttributedString.fromSpans(v as Span[])
      : AttributedString.empty();

    function getTableAllRows(meta: Record<string, unknown>): AttributedString[][] {
      const header = meta.header as unknown[];
      const bodyRows = meta.rows as unknown[][];
      return [header.map(toAS), ...bodyRows.map((r) => r.map(toAS))];
    }

    function splitTableAllRows(allRows: AttributedString[][]): { header: AttributedString[]; rows: AttributedString[][] } {
      return { header: allRows[0] || [], rows: allRows.slice(1) };
    }

    function emptyTableRow(numCols: number): AttributedString[] {
      return Array.from({ length: numCols }, () => AttributedString.empty());
    }

    function getTableNumCols(meta: Record<string, unknown>): number {
      return (meta.header as AttributedString[]).length;
    }

    // Table: cell content edit
    this.root.addEventListener("blx:tableCellEdit", ((e: CustomEvent) => {
      const detail = e.detail as { row: number; col: number; value: string };
      const container = (e.target as HTMLElement).closest("[data-block-id]");
      if (!container) return;
      const blockId = container.getAttribute("data-block-id");
      if (!blockId) return;
      const ctrl = this.controllerMap.get(blockId);
      if (!ctrl) return;
      const block = ctrl.getBlock();
      const allRows = getTableAllRows(block.metadata);
      if (detail.value) {
        allRows[detail.row][detail.col] = AttributedString.fromPlain(detail.value);
      } else {
        allRows[detail.row][detail.col] = AttributedString.empty();
      }
      const { header, rows } = splitTableAllRows(allRows);
      const tx = new Transaction(blockId)
        .setMetadata("header", header)
        .setMetadata("rows", rows);
      ctrl.applyTransaction(tx);
      this.bus.emit("table:cellEdit", { blockId, row: detail.row, col: detail.col, value: detail.value });
    }) as EventListener);

    // Table: bulk clear selected cells
    this.root.addEventListener("blx:tableBulkClear", ((e: CustomEvent) => {
      const detail = e.detail as { keys: string[] };
      const container = (e.target as HTMLElement).closest("[data-block-id]");
      if (!container) return;
      const blockId = container.getAttribute("data-block-id");
      if (!blockId) return;
      const ctrl = this.controllerMap.get(blockId);
      if (!ctrl) return;
      const block = ctrl.getBlock();
      const allRows = getTableAllRows(block.metadata);
      for (const key of detail.keys) {
        const [rStr, cStr] = key.split(",");
        const r = parseInt(rStr, 10);
        const c = parseInt(cStr, 10);
        if (allRows[r]) allRows[r][c] = AttributedString.empty();
      }
      const { header, rows } = splitTableAllRows(allRows);
      const tx = new Transaction(blockId)
        .setMetadata("header", header)
        .setMetadata("rows", rows);
      ctrl.applyTransaction(tx);
      this.bus.emit("table:bulkClear", { blockId, keys: detail.keys });
    }) as EventListener);

    // Table: create row below
    this.root.addEventListener("blx:tableCreateRowBelow", ((e: CustomEvent) => {
      const detail = e.detail as { row: number };
      const container = (e.target as HTMLElement).closest("[data-block-id]");
      if (!container) return;
      const blockId = container.getAttribute("data-block-id");
      if (!blockId) return;
      const ctrl = this.controllerMap.get(blockId);
      if (!ctrl) return;
      const block = ctrl.getBlock();
      const numCols = getTableNumCols(block.metadata);
      const allRows = getTableAllRows(block.metadata);
      allRows.splice(detail.row + 1, 0, emptyTableRow(numCols));
      const { header, rows } = splitTableAllRows(allRows);

      const tx = new Transaction(blockId)
        .setMetadata("header", header)
        .setMetadata("rows", rows);
      ctrl.applyTransaction(tx);

      // applyTransaction skips DOM re-render for non-text blocks when
      // focus is inside the container.  Force a rebuild for structural
      // changes so the new row appears.
      const updated = ctrl.getBlock();
      this.getPlugin(updated.type).render(
        ctrl.container,
        updated.content,
        updated.metadata,
      );
      this.bus.emit("table:createRowBelow", { blockId, row: detail.row });

      // Focus the first cell of the new row
      const newRow = detail.row + 1;
      const cell = ctrl.container.querySelector<HTMLElement>(
        `[data-row="${newRow}"][data-col="0"]`,
      );
      if (cell) cell.focus();
    }) as EventListener);

    // Table: delete row
    this.root.addEventListener("blx:tableDeleteRow", ((e: CustomEvent) => {
      const detail = e.detail as { row: number };
      const container = (e.target as HTMLElement).closest("[data-block-id]");
      if (!container) return;
      const blockId = container.getAttribute("data-block-id");
      if (!blockId) return;
      const ctrl = this.controllerMap.get(blockId);
      if (!ctrl) return;
      const block = ctrl.getBlock();
      const allRows = getTableAllRows(block.metadata);
      if (allRows.length <= 1) return; // Don't delete the last row
      allRows.splice(detail.row, 1);
      const { header, rows } = splitTableAllRows(allRows);

      const tx = new Transaction(blockId)
        .setMetadata("header", header)
        .setMetadata("rows", rows);
      ctrl.applyTransaction(tx);

      // Force DOM rebuild (applyTransaction skips for focused non-text blocks)
      const updated = ctrl.getBlock();
      this.getPlugin(updated.type).render(
        ctrl.container,
        updated.content,
        updated.metadata,
      );
      this.bus.emit("table:deleteRow", { blockId, row: detail.row });
    }) as EventListener);

    // Table: add column
    this.root.addEventListener("blx:tableAddColumn", ((e: CustomEvent) => {
      const detail = e.detail as { col: number };
      const container = (e.target as HTMLElement).closest("[data-block-id]");
      if (!container) return;
      const blockId = container.getAttribute("data-block-id");
      if (!blockId) return;
      const ctrl = this.controllerMap.get(blockId);
      if (!ctrl) return;
      const block = ctrl.getBlock();
      const allRows = getTableAllRows(block.metadata);
      for (const row of allRows) {
        row.splice(detail.col, 0, AttributedString.empty());
      }
      const { header, rows } = splitTableAllRows(allRows);

      // Adjust columnAlignments if present
      const meta = block.metadata;
      const tx = new Transaction(blockId)
        .setMetadata("header", header)
        .setMetadata("rows", rows);
      if (Array.isArray(meta.columnAlignments)) {
        const aligns = [...(meta.columnAlignments as string[])];
        aligns.splice(detail.col, 0, "none");
        tx.setMetadata("columnAlignments", aligns);
      }
      if (block.metadata.columnWidths) {
        const widths = [...(block.metadata.columnWidths as number[])];
        const splitIdx = detail.col > 0 ? detail.col - 1 : 0;
        const splitWidth = widths[splitIdx] / 2;
        widths[splitIdx] = splitWidth;
        widths.splice(detail.col, 0, splitWidth);
        tx.setMetadata("columnWidths", widths);
      }
      ctrl.applyTransaction(tx);

      // Force DOM rebuild
      const updated = ctrl.getBlock();
      this.getPlugin(updated.type).render(
        ctrl.container,
        updated.content,
        updated.metadata,
      );

      // Focus the first cell of the new column
      const cell = ctrl.container.querySelector<HTMLElement>(
        `[data-row="0"][data-col="${detail.col}"]`,
      );
      if (cell) cell.focus();

      this.bus.emit("table:addColumn", { blockId, col: detail.col });
    }) as EventListener);

    // Table: delete column
    this.root.addEventListener("blx:tableDeleteColumn", ((e: CustomEvent) => {
      const detail = e.detail as { col: number };
      const container = (e.target as HTMLElement).closest("[data-block-id]");
      if (!container) return;
      const blockId = container.getAttribute("data-block-id");
      if (!blockId) return;
      const ctrl = this.controllerMap.get(blockId);
      if (!ctrl) return;
      const block = ctrl.getBlock();
      const numCols = getTableNumCols(block.metadata);
      if (numCols <= 1) return; // Don't delete the last column
      const allRows = getTableAllRows(block.metadata);
      for (const row of allRows) {
        row.splice(detail.col, 1);
      }
      const { header, rows } = splitTableAllRows(allRows);

      const meta = block.metadata;
      const tx = new Transaction(blockId)
        .setMetadata("header", header)
        .setMetadata("rows", rows);
      if (Array.isArray(meta.columnAlignments)) {
        const aligns = [...(meta.columnAlignments as string[])];
        aligns.splice(detail.col, 1);
        tx.setMetadata("columnAlignments", aligns);
      }
      if (block.metadata.columnWidths) {
        const widths = [...(block.metadata.columnWidths as number[])];
        widths.splice(detail.col, 1);
        tx.setMetadata("columnWidths", widths);
      }
      ctrl.applyTransaction(tx);

      const updated = ctrl.getBlock();
      this.getPlugin(updated.type).render(
        ctrl.container,
        updated.content,
        updated.metadata,
      );
      this.bus.emit("table:deleteColumn", { blockId, col: detail.col });
    }) as EventListener);

    // Table: move row (reorder)
    this.root.addEventListener("blx:tableMoveRow", ((e: CustomEvent) => {
      const detail = e.detail as { from: number; to: number };
      const container = (e.target as HTMLElement).closest("[data-block-id]");
      if (!container) return;
      const blockId = container.getAttribute("data-block-id");
      if (!blockId) return;
      const ctrl = this.controllerMap.get(blockId);
      if (!ctrl) return;
      const block = ctrl.getBlock();
      const allRows = getTableAllRows(block.metadata);
      if (detail.from < 0 || detail.from >= allRows.length || detail.to < 0 || detail.to >= allRows.length) return;
      const [moved] = allRows.splice(detail.from, 1);
      allRows.splice(detail.to, 0, moved);
      const { header, rows } = splitTableAllRows(allRows);

      const tx = new Transaction(blockId)
        .setMetadata("header", header)
        .setMetadata("rows", rows);
      ctrl.applyTransaction(tx);

      const updated = ctrl.getBlock();
      this.getPlugin(updated.type).render(
        ctrl.container,
        updated.content,
        updated.metadata,
      );
      this.bus.emit("table:moveRow", { blockId, from: detail.from, to: detail.to });
    }) as EventListener);

    // Table: move column (reorder)
    this.root.addEventListener("blx:tableMoveColumn", ((e: CustomEvent) => {
      const detail = e.detail as { from: number; to: number };
      const container = (e.target as HTMLElement).closest("[data-block-id]");
      if (!container) return;
      const blockId = container.getAttribute("data-block-id");
      if (!blockId) return;
      const ctrl = this.controllerMap.get(blockId);
      if (!ctrl) return;
      const block = ctrl.getBlock();
      const numCols = getTableNumCols(block.metadata);
      if (detail.from < 0 || detail.from >= numCols || detail.to < 0 || detail.to >= numCols) return;
      const allRows = getTableAllRows(block.metadata);
      for (const row of allRows) {
        const [m] = row.splice(detail.from, 1);
        row.splice(detail.to, 0, m);
      }
      const { header, rows } = splitTableAllRows(allRows);

      const meta = block.metadata;
      const tx = new Transaction(blockId)
        .setMetadata("header", header)
        .setMetadata("rows", rows);
      if (Array.isArray(meta.columnAlignments)) {
        const aligns = [...(meta.columnAlignments as string[])];
        const [ma] = aligns.splice(detail.from, 1);
        aligns.splice(detail.to, 0, ma);
        tx.setMetadata("columnAlignments", aligns);
      }
      ctrl.applyTransaction(tx);

      const updated = ctrl.getBlock();
      this.getPlugin(updated.type).render(
        ctrl.container,
        updated.content,
        updated.metadata,
      );
      this.bus.emit("table:moveColumn", { blockId, from: detail.from, to: detail.to });
    }) as EventListener);

    // Table: navigate out of table
    this.root.addEventListener("blx:tableNavigateOut", ((e: CustomEvent) => {
      const detail = e.detail as { direction: "up" | "down" };
      const container = (e.target as HTMLElement).closest("[data-block-id]");
      if (!container) return;
      const blockId = container.getAttribute("data-block-id");
      if (!blockId) return;
      const idx = this.getBlockIndex(blockId);

      if (detail.direction === "up") {
        // Focus previous block
        for (let i = idx - 1; i >= 0; i--) {
          const c = this.controllers[i];
          const p = this.getPlugin(c.getBlock().type);
          if (p.hasTextContent) {
            const b = c.getBlock();
            this.focusBlock(b.id, b.content.length);
            return;
          } else if (c.getBlock().type === "table") {
            this.focusTableCell(c.getBlock().id, "up");
            return;
          } else {
            this.focusNonTextBlock(c.getBlock().id);
            return;
          }
        }
      } else {
        // Focus next block
        for (let i = idx + 1; i < this.controllers.length; i++) {
          const c = this.controllers[i];
          const p = this.getPlugin(c.getBlock().type);
          if (p.hasTextContent) {
            this.focusBlock(c.getBlock().id, 0);
            return;
          } else if (c.getBlock().type === "table") {
            this.focusTableCell(c.getBlock().id, "down");
            return;
          }
        }
      }
      this.bus.emit("table:navigateOut", { blockId, direction: detail.direction });
    }) as EventListener);

    // Table: exit (Enter on empty row → new block below)
    // The event may carry `deleteRow` so the empty row is removed atomically
    // before creating the paragraph (avoids dispatching two events where the
    // first force-renders and detaches the wrapper before the second bubbles).
    this.root.addEventListener("blx:tableExit", ((e: CustomEvent) => {
      const detail = (e.detail ?? {}) as { deleteRow?: number };
      const container = (e.target as HTMLElement).closest("[data-block-id]");
      if (!container) return;
      const blockId = container.getAttribute("data-block-id");
      if (!blockId) return;
      const ctrl = this.controllerMap.get(blockId);

      // Delete the empty row that triggered the exit (if specified)
      if (ctrl && detail.deleteRow !== undefined) {
        const block = ctrl.getBlock();
        const allRows = getTableAllRows(block.metadata);
        if (allRows.length > 1) {
          allRows.splice(detail.deleteRow, 1);
          const { header, rows } = splitTableAllRows(allRows);
          const tx = new Transaction(blockId)
            .setMetadata("header", header)
            .setMetadata("rows", rows);
          ctrl.applyTransaction(tx);

          // Force DOM rebuild
          const updated = ctrl.getBlock();
          this.getPlugin(updated.type).render(
            ctrl.container,
            updated.content,
            updated.metadata,
          );
          this.bus.emit("table:deleteRow", { blockId, row: detail.deleteRow });
        }
      }

      const idx = this.getBlockIndex(blockId);
      const newBlock = this.addBlock("paragraph", idx + 1);
      this.focusBlock(newBlock.id, 0);
      this.bus.emit("table:exit", { blockId });
    }) as EventListener);

    // Table: escape (Escape key → enter block-level focus)
    this.root.addEventListener("blx:tableEscape", ((e: CustomEvent) => {
      const container = (e.target as HTMLElement).closest("[data-block-id]");
      if (!container) return;
      const blockId = container.getAttribute("data-block-id");
      if (!blockId) return;
      this.focusNonTextBlock(blockId);
      this.bus.emit("table:escape", { blockId });
    }) as EventListener);

    // Table: insert row above
    this.root.addEventListener("blx:tableInsertRowAbove", ((e: CustomEvent) => {
      const detail = e.detail as { row: number };
      const container = (e.target as HTMLElement).closest("[data-block-id]");
      if (!container) return;
      const blockId = container.getAttribute("data-block-id");
      if (!blockId) return;
      const ctrl = this.controllerMap.get(blockId);
      if (!ctrl) return;
      const block = ctrl.getBlock();
      const numCols = getTableNumCols(block.metadata);
      const allRows = getTableAllRows(block.metadata);
      allRows.splice(detail.row, 0, emptyTableRow(numCols));
      const { header, rows } = splitTableAllRows(allRows);

      const tx = new Transaction(blockId)
        .setMetadata("header", header)
        .setMetadata("rows", rows);
      ctrl.applyTransaction(tx);

      const updated = ctrl.getBlock();
      this.getPlugin(updated.type).render(
        ctrl.container,
        updated.content,
        updated.metadata,
      );
      this.bus.emit("table:insertRowAbove", { blockId, row: detail.row });

      const cell = ctrl.container.querySelector<HTMLElement>(
        `[data-row="${detail.row}"][data-col="0"]`,
      );
      if (cell) cell.focus();
    }) as EventListener);

    // Table: duplicate row(s)
    this.root.addEventListener("blx:tableDuplicateRow", ((e: CustomEvent) => {
      const detail = e.detail as { startRow: number; endRow: number };
      const container = (e.target as HTMLElement).closest("[data-block-id]");
      if (!container) return;
      const blockId = container.getAttribute("data-block-id");
      if (!blockId) return;
      const ctrl = this.controllerMap.get(blockId);
      if (!ctrl) return;
      const block = ctrl.getBlock();
      const allRows = getTableAllRows(block.metadata);
      const copies = allRows.slice(detail.startRow, detail.endRow + 1).map((r) => r.map((c) => c));
      allRows.splice(detail.endRow + 1, 0, ...copies);
      const { header, rows } = splitTableAllRows(allRows);

      const tx = new Transaction(blockId)
        .setMetadata("header", header)
        .setMetadata("rows", rows);
      ctrl.applyTransaction(tx);

      const updated = ctrl.getBlock();
      this.getPlugin(updated.type).render(
        ctrl.container,
        updated.content,
        updated.metadata,
      );
      this.bus.emit("table:duplicateRow", { blockId, startRow: detail.startRow, endRow: detail.endRow });
    }) as EventListener);

    // Table: clear row(s) contents
    this.root.addEventListener("blx:tableClearRow", ((e: CustomEvent) => {
      const detail = e.detail as { startRow: number; endRow: number };
      const container = (e.target as HTMLElement).closest("[data-block-id]");
      if (!container) return;
      const blockId = container.getAttribute("data-block-id");
      if (!blockId) return;
      const ctrl = this.controllerMap.get(blockId);
      if (!ctrl) return;
      const block = ctrl.getBlock();
      const numCols = getTableNumCols(block.metadata);
      const allRows = getTableAllRows(block.metadata);

      for (let r = detail.startRow; r <= detail.endRow; r++) {
        for (let c = 0; c < numCols; c++) {
          allRows[r][c] = AttributedString.empty();
        }
      }

      const { header, rows } = splitTableAllRows(allRows);
      const tx = new Transaction(blockId)
        .setMetadata("header", header)
        .setMetadata("rows", rows);
      ctrl.applyTransaction(tx);

      const updated = ctrl.getBlock();
      this.getPlugin(updated.type).render(
        ctrl.container,
        updated.content,
        updated.metadata,
      );
      this.bus.emit("table:clearRow", { blockId, startRow: detail.startRow, endRow: detail.endRow });
    }) as EventListener);

    // Table: duplicate column(s)
    this.root.addEventListener("blx:tableDuplicateColumn", ((e: CustomEvent) => {
      const detail = e.detail as { startCol: number; endCol: number };
      const container = (e.target as HTMLElement).closest("[data-block-id]");
      if (!container) return;
      const blockId = container.getAttribute("data-block-id");
      if (!blockId) return;
      const ctrl = this.controllerMap.get(blockId);
      if (!ctrl) return;
      const block = ctrl.getBlock();
      const allRows = getTableAllRows(block.metadata);
      for (const row of allRows) {
        const copies = row.slice(detail.startCol, detail.endCol + 1);
        row.splice(detail.endCol + 1, 0, ...copies);
      }
      const { header, rows } = splitTableAllRows(allRows);

      const meta = block.metadata;
      const tx = new Transaction(blockId)
        .setMetadata("header", header)
        .setMetadata("rows", rows);
      if (Array.isArray(meta.columnAlignments)) {
        const aligns = [...(meta.columnAlignments as string[])];
        const copies = aligns.slice(detail.startCol, detail.endCol + 1);
        aligns.splice(detail.endCol + 1, 0, ...copies);
        tx.setMetadata("columnAlignments", aligns);
      }
      ctrl.applyTransaction(tx);

      const updated = ctrl.getBlock();
      this.getPlugin(updated.type).render(
        ctrl.container,
        updated.content,
        updated.metadata,
      );
      this.bus.emit("table:duplicateColumn", { blockId, startCol: detail.startCol, endCol: detail.endCol });
    }) as EventListener);

    // Table: clear column(s) contents
    this.root.addEventListener("blx:tableClearColumn", ((e: CustomEvent) => {
      const detail = e.detail as { startCol: number; endCol: number };
      const container = (e.target as HTMLElement).closest("[data-block-id]");
      if (!container) return;
      const blockId = container.getAttribute("data-block-id");
      if (!blockId) return;
      const ctrl = this.controllerMap.get(blockId);
      if (!ctrl) return;
      const block = ctrl.getBlock();
      const allRows = getTableAllRows(block.metadata);

      for (const row of allRows) {
        for (let c = detail.startCol; c <= detail.endCol; c++) {
          row[c] = AttributedString.empty();
        }
      }

      const { header, rows } = splitTableAllRows(allRows);
      const tx = new Transaction(blockId)
        .setMetadata("header", header)
        .setMetadata("rows", rows);
      ctrl.applyTransaction(tx);

      const updated = ctrl.getBlock();
      this.getPlugin(updated.type).render(
        ctrl.container,
        updated.content,
        updated.metadata,
      );
      this.bus.emit("table:clearColumn", { blockId, startCol: detail.startCol, endCol: detail.endCol });
    }) as EventListener);

    // Table: column widths (from resize handles)
    this.root.addEventListener("blx:tableColumnWidths", ((e: CustomEvent) => {
      const detail = e.detail as { widths: number[] };
      const container = (e.target as HTMLElement).closest("[data-block-id]");
      if (!container) return;
      const blockId = container.getAttribute("data-block-id");
      if (!blockId) return;
      const ctrl = this.controllerMap.get(blockId);
      if (!ctrl) return;
      const tx = new Transaction(blockId).setMetadata("columnWidths", detail.widths);
      ctrl.applyTransaction(tx);
    }) as EventListener);

    // Table: bulk format (bold/italic/underline across multi-cell selection)
    this.root.addEventListener("blx:tableBulkFormat", ((e: CustomEvent) => {
      const detail = e.detail as {
        startRow: number; endRow: number;
        startCol: number; endCol: number;
        attribute: string;
      };
      const container = (e.target as HTMLElement).closest("[data-block-id]");
      if (!container) return;
      const blockId = container.getAttribute("data-block-id");
      if (!blockId) return;
      const ctrl = this.controllerMap.get(blockId);
      if (!ctrl) return;
      const block = ctrl.getBlock();
      const allRows = getTableAllRows(block.metadata);

      // Determine toggle: if ALL selected non-empty cells have the attribute, remove it
      let allHaveAttr = true;
      outer: for (let r = detail.startRow; r <= detail.endRow; r++) {
        for (let c = detail.startCol; c <= detail.endCol; c++) {
          const cell = allRows[r][c];
          if (cell.isEmpty()) continue;
          if (!cell.spans.every((s) => s.attributes?.[detail.attribute])) {
            allHaveAttr = false;
            break outer;
          }
        }
      }

      const shouldApply = !allHaveAttr;
      for (let r = detail.startRow; r <= detail.endRow; r++) {
        for (let c = detail.startCol; c <= detail.endCol; c++) {
          const cell = allRows[r][c];
          if (cell.isEmpty()) continue;
          const newSpans = cell.spans.map((s) => ({
            text: s.text,
            attributes: shouldApply
              ? { ...s.attributes, [detail.attribute]: true }
              : Object.fromEntries(
                  Object.entries(s.attributes).filter(([k]) => k !== detail.attribute),
                ),
          }));
          allRows[r][c] = AttributedString.fromSpans(newSpans);
        }
      }

      const { header, rows } = splitTableAllRows(allRows);
      const tx2 = new Transaction(blockId)
        .setMetadata("header", header)
        .setMetadata("rows", rows);
      ctrl.applyTransaction(tx2);

      const updated = ctrl.getBlock();
      this.getPlugin(updated.type).render(ctrl.container, updated.content, updated.metadata);
      this.bus.emit("table:bulkFormat", { blockId, ...detail, applied: shouldApply });
    }) as EventListener);

    // Table: selection changed
    this.root.addEventListener("blx:tableSelectionChanged", ((e: CustomEvent) => {
      const detail = e.detail as { startRow: number; endRow: number; startCol: number; endCol: number };
      const container = (e.target as HTMLElement).closest("[data-block-id]");
      if (!container) return;
      const blockId = container.getAttribute("data-block-id");
      if (!blockId) return;
      this.bus.emit("table:selectionChanged", { blockId, ...detail });
    }) as EventListener);

    // ── Excalidraw events ────────────────────────────────────────

    // Excalidraw: open modal editor
    this.root.addEventListener("blx-excalidraw-open", ((e: CustomEvent) => {
      const container = (e.target as HTMLElement).closest("[data-block-id]");
      if (!container) return;
      const blockId = container.getAttribute("data-block-id");
      if (!blockId) return;
      const ctrl = this.controllerMap.get(blockId);
      if (!ctrl) return;
      const block = ctrl.getBlock();
      const sceneData = (block.metadata.sceneData as string) || null;

      // Resolve effective theme for Excalidraw
      let exTheme: "light" | "dark" = "light";
      if (this.themeMode === "dark") {
        exTheme = "dark";
      } else if (this.themeMode === "system") {
        exTheme = window.matchMedia("(prefers-color-scheme: dark)").matches
          ? "dark" : "light";
      }

      openExcalidrawModal(
        sceneData,
        (newSceneData: string, previewSvg: string) => {
          const tx = new Transaction(blockId)
            .setMetadata("sceneData", newSceneData)
            .setMetadata("previewSvg", previewSvg);
          ctrl.applyTransaction(tx);
        },
        () => {
          this.focusNonTextBlock(blockId);
        },
        { theme: exTheme },
      );
    }) as EventListener);

    // BLX blocks: intercept paste with BLX block data (from copy/cut within editor)
    this.root.addEventListener("paste", (e: ClipboardEvent) => {
      // Let code/mermaid blocks handle paste inline (plain text insert)
      const _fbId = this.getFocusedBlockId();
      const _fbType = _fbId ? this.getBlocks().find((b: Block) => b.id === _fbId)?.type : null;
      if (_fbType === "code" || _fbType === "mermaid") return;

      const html = e.clipboardData?.getData("text/html");
      if (!html) return;
      const blocks = extractBlocksFromHtml(html);
      if (!blocks || blocks.length === 0) return;

      e.preventDefault();
      e.stopPropagation();

      // Assign fresh IDs
      for (const b of blocks) {
        b.id = generateId();
      }
      this.pasteBlocks(blocks);
    });

    // Transform pasted text hook: let host app convert plain text (e.g. URLs → blockRefs)
    this.root.addEventListener("paste", (e: ClipboardEvent) => {
      if (e.defaultPrevented) return;
      // Let code/mermaid blocks handle paste inline (plain text insert)
      const _tfId = this.getFocusedBlockId();
      const _tfType = _tfId ? this.getBlocks().find((b: Block) => b.id === _tfId)?.type : null;
      if (_tfType === "code" || _tfType === "mermaid") return;

      const hook = this.options?.transformPastedText;
      if (!hook) return;

      const text = e.clipboardData?.getData("text/plain");
      if (!text) return;

      const result = hook(text);
      if (!result) return;

      const focusedId = this.getFocusedBlockId();
      if (!focusedId) return;
      const ctrl = this.controllerMap.get(focusedId);
      if (!ctrl) return;

      e.preventDefault();
      e.stopPropagation();

      const offset = ctrl.getCursorOffset() ?? ctrl.getBlock().content.length;
      const tx = new Transaction(focusedId)
        .insertText(offset, result.text, result.attributes);
      ctrl.applyTransaction(tx);
      ctrl.focus(offset + result.text.length);
      ctrl.setNextInsertAttrs({});
    });

    // External paste: convert pasted HTML or multi-paragraph text into blocks
    this.root.addEventListener("paste", (e: ClipboardEvent) => {
      // Skip if already handled by BLX blocks handler above
      if (e.defaultPrevented) return;
      // Let code/mermaid blocks handle paste inline (plain text insert)
      const _epId = this.getFocusedBlockId();
      const _epType = _epId ? this.getBlocks().find((b: Block) => b.id === _epId)?.type : null;
      if (_epType === "code" || _epType === "mermaid") return;

      // Try HTML first — richer structure (headings, lists, formatting)
      const html = e.clipboardData?.getData("text/html");
      if (html) {
        const blocks = htmlToBlocks(html);
        if (blocks && blocks.length > 0) {
          e.preventDefault();
          this.pasteBlocks(blocks);
          return;
        }
      }

      // Try Markdown parsing on plain text
      const text = e.clipboardData?.getData("text/plain");
      if (text) {
        const mdBlocks = markdownToBlocks(text);
        if (mdBlocks && mdBlocks.length > 0) {
          e.preventDefault();
          this.pasteBlocks(mdBlocks);
          return;
        }

        // Fall back to plain text paragraph splitting
        const blocks = plainTextToBlocks(text);
        if (blocks && blocks.length > 0) {
          e.preventDefault();
          this.pasteBlocks(blocks);
          return;
        }
      }
    });

    // Image: handle paste with image data in any block
    this.root.addEventListener("paste", (e: ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items) return;

      for (const item of items) {
        if (item.type.startsWith("image/")) {
          e.preventDefault();
          const file = item.getAsFile();
          if (!file) return;
          storeFileAsBlob(file).then((src) => {
            // Find focused block and insert an image block after it
            const focusedId = this.getFocusedBlockId();
            const index = focusedId
              ? this.getBlockIndex(focusedId) + 1
              : this.controllers.length;
            const newBlock = this.addBlock(
              {
                id: generateId(),
                type: "image",
                content: AttributedString.empty(),
                metadata: { src },
              },
              index,
            );
            this.focusBlock(newBlock.id, 0);
          });
          return; // Only handle first image
        }
      }
    });

    // External drag-drop: image files and YouTube URLs
    this.root.addEventListener("dragover", (e: DragEvent) => {
      const dt = e.dataTransfer;
      if (!dt?.types) return;
      const hasFiles = dt.types.includes("Files");
      const hasUri = dt.types.includes("text/uri-list") || dt.types.includes("text/plain");
      if (!hasFiles && !hasUri) return;

      // Check if any dragged file is an image (items are readable during dragover)
      let hasImage = false;
      if (hasFiles && dt.items) {
        for (const item of dt.items) {
          if (item.kind === "file" && item.type.startsWith("image/")) {
            hasImage = true;
            break;
          }
        }
      }

      // Non-image files: show full-editor overlay directing to sidebar
      if (hasFiles && !hasImage) {
        e.preventDefault();
        dt.dropEffect = "none";
        this.showDropRejectOverlay();
        return;
      }

      // If switching from non-image to image drag, clear the reject overlay
      this.removeDropRejectOverlay();

      e.preventDefault();
      dt.dropEffect = "copy";

      // Compute nearest insertion slot
      const y = e.clientY;
      let insertIndex = this.controllers.length;
      for (let i = 0; i < this.controllers.length; i++) {
        const rect = this.controllers[i].container.getBoundingClientRect();
        if (y < rect.top + rect.height / 2) {
          insertIndex = i;
          break;
        }
      }

      // Show or move the drop zone indicator (clear disabled state if set)
      const label = hasImage ? "Drop image here" : "Drop link here";
      const icon = hasImage
        ? iconHtml(ImageIcon, 18)
        : iconHtml(Play, 18);
      if (!this.imageDropZone) {
        this.imageDropZone = document.createElement("div");
        this.imageDropZone.classList.add("blx-image-drop-zone");
      }
      this.imageDropZone.innerHTML = `${icon} ${label}`;

      const beforeEl = this.controllers[insertIndex]?.container ?? null;
      this.blocksContainer.insertBefore(this.imageDropZone, beforeEl);
    });

    this.root.addEventListener("dragleave", (e: DragEvent) => {
      // Only remove if truly leaving the editor root (not entering a child)
      if (e.relatedTarget && this.root.contains(e.relatedTarget as Node)) return;
      this.removeImageDropZone();
      this.removeDropRejectOverlay();
    });

    this.root.addEventListener("drop", (e: DragEvent) => {
      this.removeImageDropZone();
      this.removeDropRejectOverlay();
      // Always prevent default to stop the browser from navigating to the
      // dropped file or URL.
      e.preventDefault();

      // Compute insertion index from drop position
      const y = e.clientY;
      let insertIndex = this.controllers.length;
      for (let i = 0; i < this.controllers.length; i++) {
        const rect = this.controllers[i].container.getBoundingClientRect();
        if (y < rect.top + rect.height / 2) {
          insertIndex = i;
          break;
        }
      }

      // Handle image file drops
      const files = e.dataTransfer?.files;
      if (files?.length) {
        const file = files[0];
        if (file.type.startsWith("image/")) {
          storeFileAsBlob(file).then((src) => {
            const newBlock = this.addBlock(
              {
                id: generateId(),
                type: "image",
                content: AttributedString.empty(),
                metadata: { src },
              },
              insertIndex,
            );
            this.focusBlock(newBlock.id, 0);
          });
          return;
        }
      }

      // Handle YouTube URL drops
      const text =
        e.dataTransfer?.getData("text/uri-list") ||
        e.dataTransfer?.getData("text/plain");
      if (text) {
        const parsed = parseYouTubeUrl(text.split("\n")[0].trim());
        if (parsed) {
          const newBlock = this.addBlock(
            {
              id: generateId(),
              type: "youtube",
              content: AttributedString.empty(),
              metadata: {
                videoId: parsed.videoId,
                ...(parsed.startTime !== undefined
                  ? { startTime: parsed.startTime }
                  : {}),
              },
            },
            insertIndex,
          );
          this.focusNonTextBlock(newBlock.id);
        }
      }
    });

    // YouTube: handle paste of YouTube URLs to auto-create embed
    this.root.addEventListener("paste", (e: ClipboardEvent) => {
      const text = e.clipboardData?.getData("text/plain");
      if (!text) return;
      const parsed = parseYouTubeUrl(text);
      if (!parsed) return;

      // Only auto-embed if the focused block is empty
      const focusedId = this.getFocusedBlockId();
      if (!focusedId) return;
      const block = this.getBlock(focusedId);
      if (!block || block.content.length > 0) return;

      e.preventDefault();
      this.changeBlockType(focusedId, "youtube", {
        videoId: parsed.videoId,
        startTime: parsed.startTime,
      });
      const newBlock = this.addBlock("paragraph", this.getBlockIndex(focusedId) + 1);
      this.focusBlock(newBlock.id, 0);
    });
  }

  // ── Search ────────────────────────────────────────────────────

  private setupSearchShortcut(): void {
    this.searchKeyHandler = (e: KeyboardEvent) => {
      // Cmd/Ctrl+F opens search
      if ((e.metaKey || e.ctrlKey) && e.key === "f") {
        e.preventDefault();
        this.openSearch();
      }
    };
    document.addEventListener("keydown", this.searchKeyHandler);
  }

  /** Open (or re-focus) the search panel. */
  openSearch(): void {
    if (!this.searchUI) {
      this.searchUI = new SearchUI({
        onSearch: (query: string, options: SearchOptions) => {
          this.clearSearchHighlights();
          const matches = this.searchEngine.search(this.getBlocks(), query, options);
          this.searchMatches = matches;
          this.highlightAllSearchMatches(matches);
          return matches;
        },
        onNavigate: (match: SearchMatch) => {
          this.clearCurrentSearchHighlight();
          this.searchCurrentMatch = match;
          this.highlightSearchMatch(match);
          this.scrollToBlock(match.blockId, false);
        },
        onReplace: (match: SearchMatch, replacement: string) => {
          this.replaceSearchMatch(match, replacement);
        },
        onReplaceAll: (matches: SearchMatch[], replacement: string) => {
          this.replaceAllSearchMatches(matches, replacement);
        },
        onClose: () => {
          this.clearSearchHighlights();
          this.searchUI?.hide();
          this.restoreOverlayCursor();
        },
      });
      this.root.appendChild(this.searchUI.element);
    }

    if (this.searchUI.visible) {
      this.searchUI.focus();
    } else {
      this.saveOverlayCursor();
      this.searchUI.show();
    }
  }

  /** Close the search panel. */
  closeSearch(): void {
    this.clearSearchHighlights();
    this.searchUI?.hide();
    this.restoreOverlayCursor();
  }

  /** Highlight ALL search matches dimly across all blocks. */
  private highlightAllSearchMatches(matches: SearchMatch[]): void {
    // Group matches by blockId and sort by start offset descending
    // so we can insert marks from end-to-start without shifting earlier offsets.
    const byBlock = new Map<string, SearchMatch[]>();
    for (const m of matches) {
      const arr = byBlock.get(m.blockId) ?? [];
      arr.push(m);
      byBlock.set(m.blockId, arr);
    }

    for (const [blockId, blockMatches] of byBlock) {
      const ctrl = this.controllerMap.get(blockId);
      if (!ctrl) continue;
      // Process in reverse offset order to preserve earlier offsets
      const sorted = blockMatches.sort((a, b) => b.start - a.start);
      for (const m of sorted) {
        ctrl.highlightRange(m.start, m.end, "blx-search-match");
      }
    }
  }

  /** Add bright highlight to the current/focused search match. */
  private highlightSearchMatch(match: SearchMatch): void {
    const ctrl = this.controllerMap.get(match.blockId);
    if (!ctrl) return;

    // Find the dim mark that corresponds to this match and upgrade it
    const marks = ctrl.container.querySelectorAll("mark.blx-search-match");
    for (const mark of marks) {
      // Walk text nodes inside the mark to compute its character offset
      // relative to the contentEditable. We compare text content and
      // position to identify the right mark.
      if (mark.textContent === match.matchText) {
        // Compute this mark's offset within the block
        const ce = ctrl.contentEditable;
        if (!ce) continue;
        const range = document.createRange();
        range.selectNodeContents(ce);
        range.setEnd(mark, 0);
        const offset = range.toString().length;
        if (offset === match.start) {
          mark.classList.add("blx-search-highlight");
          return;
        }
      }
    }
  }

  /** Remove bright highlight from the current match (keep dim highlights). */
  private clearCurrentSearchHighlight(): void {
    if (!this.searchCurrentMatch) return;
    const ctrl = this.controllerMap.get(this.searchCurrentMatch.blockId);
    if (ctrl) {
      const marks = ctrl.container.querySelectorAll("mark.blx-search-highlight");
      for (const mark of marks) {
        mark.classList.remove("blx-search-highlight");
      }
    }
    this.searchCurrentMatch = null;
  }

  /** Clear ALL search highlights (dim + bright) from all blocks. */
  private clearSearchHighlights(): void {
    // Collect unique blockIds that had highlights
    const blockIds = new Set<string>();
    for (const m of this.searchMatches) {
      blockIds.add(m.blockId);
    }
    if (this.searchCurrentMatch) {
      blockIds.add(this.searchCurrentMatch.blockId);
    }

    for (const blockId of blockIds) {
      const ctrl = this.controllerMap.get(blockId);
      if (ctrl) {
        ctrl.clearHighlights("blx-search-highlight");
        ctrl.clearHighlights("blx-search-match");
      }
    }
    this.searchMatches = [];
    this.searchCurrentMatch = null;
  }

  private replaceSearchMatch(match: SearchMatch, replacement: string): void {
    const ctrl = this.controllerMap.get(match.blockId);
    if (!ctrl) return;
    const tx = new Transaction(match.blockId)
      .deleteRange(match.start, match.end)
      .insertText(match.start, replacement);
    ctrl.applyTransaction(tx);
  }

  private replaceAllSearchMatches(matches: SearchMatch[], replacement: string): void {
    // Group matches by blockId and process in reverse offset order
    // to avoid offset shifting issues
    const byBlock = new Map<string, SearchMatch[]>();
    for (const m of matches) {
      const arr = byBlock.get(m.blockId) ?? [];
      arr.push(m);
      byBlock.set(m.blockId, arr);
    }

    for (const [blockId, blockMatches] of byBlock) {
      const ctrl = this.controllerMap.get(blockId);
      if (!ctrl) continue;

      // Sort by offset descending so replacements don't shift earlier offsets
      const sorted = blockMatches.sort((a, b) => b.start - a.start);
      for (const m of sorted) {
        const tx = new Transaction(blockId)
          .deleteRange(m.start, m.end)
          .insertText(m.start, replacement);
        ctrl.applyTransaction(tx);
      }
    }
  }

  private getPlugin(type: string): BlockTypePlugin {
    const plugin = this.schema.get(type);
    if (!plugin) {
      throw new Error(`Unknown block type: "${type}"`);
    }
    return plugin;
  }
}
