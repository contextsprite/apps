import type { KeybindingMap } from "./types";
import { DEFAULT_KEYBINDINGS } from "./defaults";

export const VIM_KEYBINDINGS: KeybindingMap = {
  normal: {
    ...DEFAULT_KEYBINDINGS.normal,
    j: "moveDown",
    k: "moveUp",
    "g,g": "jumpToFirst",
    G: "jumpToLast",
    i: "enterEditingAtStart",
    a: "enterEditingAtEnd",
    o: "newBlockBelow",
    O: "newBlockAbove",
    "d,d": "deleteBlock",
    "c,c": "changeBlock",
    x: "deleteBlock",
    J: "joinWithNext",
    v: "enterVisualBlock",
    y: "yankBlock",      // clipboard
    p: "pasteAfter",     // clipboard
    P: "pasteBefore",    // clipboard
    "/": "openSearch",
    n: "searchNext",
    N: "searchPrev",
    u: "undo",
    "ctrl+R": "redo",
    ">": "indentSelection",
    "<": "outdentSelection",
    ".": "dotRepeat",
    " ,t": "cycleTaskStatus",
    " ,T": "openTaskStatusMenu",
    " ,a": "openAgendaPickerFromNormal",
    " ,x": "removeTaskStatus",
    "z,c": "foldBlock",
    "z,o": "unfoldBlock",
    "z,a": "toggleFold",
    "z,M": "foldAll",
    "z,R": "unfoldAll",
    ":": "openCommandMode",
    "ctrl+/": "openSlashMenu",
    "meta+/": "openSlashMenu",
  },
  visualBlock: {
    ...DEFAULT_KEYBINDINGS.visualBlock,
    j: "extendDown",
    k: "extendUp",
    d: "deleteSelection",
    c: "changeSelection",
    x: "deleteSelection",
    i: "enterEditingAtStart",
    a: "enterEditingAtEnd",
    v: "exitToNormal",
    y: "yankSelection",  // clipboard
    p: "pasteAfter",     // clipboard
    P: "pasteBefore",    // clipboard
    "/": "openSearch",
    u: "undo",
    "ctrl+R": "redo",
    ">": "indentSelection",
    "<": "outdentSelection",
    ".": "dotRepeat",
    ":": "openCommandMode",
    "ctrl+/": "openSlashMenu",
    "meta+/": "openSlashMenu",
  },
};
