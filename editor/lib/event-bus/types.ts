import type { AttributedString } from "../attributed-string";
import type { BlockMetadata } from "../schema/types";
import type { MultiBlockSelection } from "../selection/types";
import type { CommandRegistry } from "../commands/command-registry";

/** Payload types for all editor events */
export interface EditorEventMap {
  // Block lifecycle
  "block:added": { blockId: string; index: number };
  "block:removed": { blockId: string };
  "block:moved": { blockId: string; fromIndex: number; toIndex: number };
  "block:typeChanged": { blockId: string; oldType: string; newType: string };

  // Content changes
  "block:contentChanged": {
    blockId: string;
    content: AttributedString;
    metadata?: BlockMetadata;
    previousContent?: AttributedString;
    previousMetadata?: BlockMetadata;
    previousCursorOffset?: number;
  };

  // Focus / selection
  "block:focus": { blockId: string; offset?: number; caretX?: number };
  "block:blur": { blockId: string };

  // Split / merge
  "block:split": { blockId: string; offset: number };
  "block:merge": { blockId: string; direction: "backward" | "forward" };

  // Slash command menu
  "block:slashMenu": { blockId: string; query: string; slashOffset: number };
  "block:slashClose": { blockId: string };

  // Emoji picker
  "block:emojiSearch": { blockId: string; query: string; colonOffset: number };
  "block:emojiClose": { blockId: string };
  "block:emojiCommit": {
    blockId: string;
    colonOffset: number;
    cursorOffset: number;
    emoji: string;
  };

  // Autocomplete menu (triggered by [[)
  "block:autoCompleteMenu": { blockId: string; query: string; bracketOffset: number };
  "block:autoCompleteClose": { blockId: string };

  // Type conversion (from markdown shortcuts)
  "block:convertType": {
    blockId: string;
    newType: string;
    metadata: Record<string, unknown>;
  };

  // Task list toggle
  "block:checklistToggled": { blockId: string; checked: boolean };

  // Agenda item picker (triggered by @)
  "block:agendaOpen": { blockId: string; atOffset: number; role?: "due" | "scheduled" | "event" };
  "block:agendaSearch": { blockId: string; query: string; atOffset: number; role?: "due" | "scheduled" | "event" };
  "block:agendaClose": { blockId: string };
  "block:agendaAutoConfirm": { blockId: string; query: string; role?: "due" | "scheduled" | "event" };
  "block:agendaEdit": { blockId: string; role: "due" | "scheduled" | "event"; date: string };

  // Agenda item changes (for external consumers)
  "block:agendaChanged": {
    blockId: string;
    role: "due" | "scheduled" | "event";
    date: string | null;
    previous: string | null;
    recurrence?: { interval: number; unit: string; anchor?: string; fromCompletion?: boolean } | null;
  };

  // Editor lifecycle
  "editor:ready": Record<string, never>;
  "editor:destroyed": Record<string, never>;

  // Block nesting (Tab/Shift+Tab)
  "block:indent": { blockId: string };
  "block:outdent": { blockId: string };

  // Block selection (Shift+Arrow across blocks)
  "block:selectTo": { blockId: string; direction: "up" | "down" };
  "selection:blockSelect": { state: MultiBlockSelection | null };

  // Document-level navigation (Mod+Home/End)
  "block:jumpToDocStart": { blockId: string };
  "block:jumpToDocEnd": { blockId: string };
  "block:selectToDocStart": { blockId: string };
  "block:selectToDocEnd": { blockId: string };

  // Page navigation (PageUp/PageDown)
  "block:pageUp": { blockId: string };
  "block:pageDown": { blockId: string };

  // Selection
  "selection:changed": {
    blockId: string | null;
    start: number;
    end: number;
    /** Set when the selection spans into a different block (multi-block) */
    endBlockId?: string;
  };

  // Unfocused input — fired when keyboard input is detected while no block has focus
  "editor:unfocusedInput": {
    key: string;
    isComposing: boolean;
  };

  // Block-level selection mode (Escape from editing)
  "block:enterBlockSelect": { blockId: string };

  // Editor mode changes
  "editor:modeChanged": { mode: "insert" | "normal" | "visualBlock" };

  // Block reordering via keyboard (Alt+Arrow)
  "block:moveUp": { blockId: string };
  "block:moveDown": { blockId: string };

  // Link / blockRef clicks (for external consumers)
  "link:click": { href: string; resolvedHref: string; originalEvent: MouseEvent };
  "blockRef:click": { blockId: string; originalEvent: MouseEvent };

  // blockRef hover (for external consumers, e.g. hover previews)
  "blockRef:hover": { blockId: string; element: HTMLElement; originalEvent: MouseEvent };
  "blockRef:hoverEnd": { blockId: string };

  // Block action menu: AI refine request
  "block:refineWithAI": { blockIds: string[] };

  // Theme
  "editor:themeChanged": { theme: ThemeMode };

  // Undo / redo
  "editor:undo": Record<string, never>;
  "editor:redo": Record<string, never>;
  "editor:historyChanged": { canUndo: boolean; canRedo: boolean };

  // Navigation history (jumplist)
  "editor:jumpBack": { blockId: string; offset: number };
  "editor:jumpForward": { blockId: string; offset: number };

  // Table block events
  "table:cellEdit": { blockId: string; row: number; col: number; value: string };
  "table:createRowBelow": { blockId: string; row: number };
  "table:deleteRow": { blockId: string; row: number };
  "table:navigateOut": { blockId: string; direction: "up" | "down" };
  "table:exit": { blockId: string };
  "table:escape": { blockId: string };
  "table:addColumn": { blockId: string; col: number };
  "table:deleteColumn": { blockId: string; col: number };
  "table:moveRow": { blockId: string; from: number; to: number };
  "table:moveColumn": { blockId: string; from: number; to: number };
  "table:bulkClear": { blockId: string; keys: string[] };
  "table:selectionChanged": {
    blockId: string;
    startRow: number;
    endRow: number;
    startCol: number;
    endCol: number;
  };
  "table:insertRowAbove": { blockId: string; row: number };
  "table:duplicateRow": { blockId: string; startRow: number; endRow: number };
  "table:clearRow": { blockId: string; startRow: number; endRow: number };
  "table:duplicateColumn": { blockId: string; startCol: number; endCol: number };
  "table:clearColumn": { blockId: string; startCol: number; endCol: number };
  "table:bulkFormat": {
    blockId: string;
    startRow: number;
    endRow: number;
    startCol: number;
    endCol: number;
    attribute: string;
    applied: boolean;
  };

  // Slash menu (programmatic open from normal/visual block mode)
  "editor:openSlashMenu": { blockId: string };

  // Command mode (vim :)
  "editor:openCommandMode": { commands: CommandRegistry };
  "editor:save": Record<string, never>;
  "editor:close": Record<string, never>;

  // Document switcher (Space+Space leader key)
  "editor:openDocumentSwitcher": Record<string, never>;

  // Fold state
  "editor:foldChanged": { blockId: string | null; folded: boolean };
}

export type ThemeMode = "light" | "dark" | "system";

/** Handler function for a given event key */
export type EventHandler<T> = (payload: T) => void | Promise<void>;

/** Unsubscribe function returned by on() */
export type Unsubscribe = () => void;
