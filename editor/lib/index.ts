// Core
export { Editor } from "./editor";
export type { EditorOptions, EditorJSON, DateSuggestionProvider, ExternalKeybinding } from "./editor";
export type { Block, BlockJSON } from "./types";
export { blockToJSON, blockFromJSON } from "./types";

// AttributedString
export { AttributedString } from "./attributed-string";
export type { Attributes, AttributeValue, Span, AttributedStringJSON } from "./attributed-string";

// EventBus
export { EventBus } from "./event-bus";
export type { EditorEventMap, EventHandler, Unsubscribe, ThemeMode } from "./event-bus";

// Schema
export { SchemaRegistry } from "./schema";
export type { BlockTypePlugin, BlockMetadata, ConversionTarget } from "./schema";

// Transaction
export { Transaction } from "./transaction";
export type { Operation, TransactionResult } from "./transaction";

// Block
export { BlockController } from "./block";
export type { BlockView } from "./block";

// Plugins
export {
  paragraphPlugin,
  headingPlugin,
  listPlugin,
  codeBlockPlugin,
  horizontalRulePlugin,
  youtubePlugin,
  imagePlugin,
  tablePlugin,
  blockquotePlugin,
  mermaidPlugin,
  renderMermaidSvg,
  excalidrawPlugin,
  openExcalidrawModal,
  renderExcalidrawSvg,
  parseYouTubeUrl,
  CODE_LANGUAGES,
  registerDefaultPlugins,
  renderAttributedString,
  setUrlResolver,
  setBlockRefRenderCallback,
  resolveUrl,
} from "./plugins";
export type { ParagraphMetadata, HeadingMetadata, ListMetadata, CodeBlockMetadata, HorizontalRuleMetadata, YouTubeMetadata, ImageMetadata, TableMetadata, BlockquoteMetadata, MermaidMetadata, ExcalidrawMetadata } from "./plugins";
export type { TableSelection } from "./plugins/table";

// Selection
export { SelectionManager } from "./selection";
export type { InlineSelection, MultiBlockSelection, SelectionState } from "./selection";
export { isMultiBlockSelection, isInlineSelection } from "./selection";

// Markdown shortcuts & export
export { detectInlineShortcut, detectBlockShortcut, blocksToMarkdown } from "./markdown";
export type { InlineShortcutMatch, BlockShortcutMatch } from "./markdown";

// Date picker (agenda item support)
export { DatePicker, classifyAgendaDate, parseAgendaDate, formatAgendaDateISO, agendaStateClass, parseDateQuery } from "./date-picker";
export type { AgendaState, AgendaDisplay, DateSuggestion, DateRole, Recurrence } from "./date-picker";

// Emoji picker
export { EmojiPicker, searchEmoji, EMOJI_LIST } from "./emoji-picker";
export type { EmojiEntry } from "./emoji-picker";
// Note: getFluentEmojiUrl, splitTextAtEmoji, KNOWN_EMOJI_RE, EmojiSegment
// were removed — emoji now render natively via the platform's emoji font.

// Inline toolbar
export { InlineToolbar, TOOLBAR_BUTTONS } from "./inline-toolbar";
export type { ToolbarButton, ToolbarActionContext } from "./inline-toolbar";
export { HighlightPicker, HIGHLIGHT_COLORS } from "./inline-toolbar";
export type { HighlightColorName } from "./inline-toolbar";

// Block action menu
export { BlockActionMenu } from "./block-action-menu";
export type { BlockActionMenuEntry } from "./block-action-menu";

// Block context menu (right-click)
export { BlockContextMenu } from "./block-context-menu";
export type { BlockContextMenuEntry } from "./block-context-menu";

// Clipboard
export { copyBlocksToClipboard, readBlocksFromClipboard, extractBlocksFromHtml, htmlToBlocks, markdownToBlocks, plainTextToBlocks } from "./clipboard";

// Autocomplete
export { AutoCompleteMenu } from "./autocomplete";
export type { AutoCompleteEntry, AutoCompleteProvider } from "./autocomplete";

// Keybindings
export { DEFAULT_KEYBINDINGS, VIM_KEYBINDINGS } from "./keybindings";
export type { KeyDescriptor, KeybindingMap } from "./keybindings";

// Commands
export { CommandRegistry } from "./commands/command-registry";
export type { CommandEntry, ExternalCommandEntry } from "./commands/command-registry";

// Search
export { SearchEngine, SearchUI } from "./search";
export type { SearchMatch, SearchOptions, SearchUICallbacks } from "./search";

// Undo / redo / navigation history
export { UndoManager } from "./undo";
export type { UndoManagerOptions } from "./undo";
export { JumpList } from "./undo";
export type { JumpEntry, JumpListOptions, UndoAction, UndoEntry, CursorState, BlockSnapshot } from "./undo";

// CRDT / Replay / Multiplayer
export { CrdtLog } from "./crdt";
export { PEER_COLORS, renderRemoteCursors, clearRemoteCursors } from "./crdt";
export { AutomergeSync, diffText } from "./crdt";
export type { AutomergeDocSchema, AutomergeBlockData, AutomergeSyncOptions } from "./crdt";
export type { CrdtOperation, CrdtLogSnapshot, CrdtPeer, RemoteCursor } from "./crdt";

// Blob store (content-addressed image storage)
export { setBlobStore, getBlobStore, isBlobRef, resolveBlobSrc, storeFileAsBlob, sha256Hex, makeBlobRef, blobRefHash } from "./blob-store";
export type { BlobStore } from "./blob-store";

// Viewport (virtual rendering)
export { BlockViewport } from "./viewport";
export type { BlockViewportOptions } from "./viewport";

// Fold
export { FoldManager, getHeadingScope, computeHiddenBlocks } from "./fold";
export type { FoldState, FoldCallbacks } from "./fold";

// Table of Contents
export { TableOfContents } from "./table-of-contents";

// UI components (shared floating menu / popover primitives)
export { ContextMenu, Popover, positionFixed, dismissOnClickOutside } from "./ui";
export type { MenuItem, ContextMenuOptions, PopoverOptions, PositionFixedOptions, DismissHandle } from "./ui";

// Utilities
export { generateId, isUUID } from "./util/id";
