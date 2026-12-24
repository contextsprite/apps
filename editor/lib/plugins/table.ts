import { AttributedString } from "../attributed-string";
import type { Span } from "../attributed-string/types";
import type { BlockTypePlugin, ConversionTarget } from "../schema";
import { ContextMenu, type MenuItem } from "../ui/context-menu";
import { dismissOnClickOutside, type DismissHandle } from "../ui/dismiss";
import { isBlockReadOnly, renderAttributedString } from "./render-utils";

export interface TableMetadata {
  [key: string]: unknown;
  /** Header row cells (one AttributedString per column) */
  header: AttributedString[];
  /** Body rows (each row is one AttributedString per column) */
  rows: AttributedString[][];
  /** Column alignments: "left" | "center" | "right" | "none" */
  columnAlignments?: string[];
  /** Column widths as percentages */
  columnWidths?: number[];
}

/** Unified selection state for the table */
export interface TableSelection {
  type: "rect" | "row" | "col";
  anchorRow: number;
  anchorCol: number;
  focusRow: number;
  focusCol: number;
}

/** Minimum table dimensions */
const MIN_ROWS = 1;
const MIN_COLS = 1;
/** Default column count for a new table / Format B fallback */
const DEFAULT_COLS = 3;

/**
 * Build the table DOM structure.
 *
 * Each cell is a contenteditable <td>. Keyboard and mouse events are
 * handled here and bubble via custom events that the editor listens for.
 */
function buildTable(
  container: HTMLElement,
  metadata: TableMetadata,
): void {
  const wrapper = document.createElement("div");
  wrapper.classList.add("blx-table-wrapper");
  wrapper.setAttribute("contenteditable", "false");

  const numCols = metadata.header.length;
  const totalRows = 1 + metadata.rows.length;
  const readOnly = isBlockReadOnly(container);

  function getCellContent(r: number, c: number): AttributedString {
    const raw = r === 0 ? metadata.header[c] : metadata.rows[r - 1][c];
    // After Automerge sync, cells may be raw Span[] instead of AttributedString
    if (raw instanceof AttributedString) return raw;
    if (Array.isArray(raw)) return AttributedString.fromSpans(raw as unknown as Span[]);
    return AttributedString.empty();
  }

  const table = document.createElement("table");
  table.classList.add("blx-table");

  const tbody = document.createElement("tbody");

  // Create inner container early so overlay/handles can reference it
  const inner = document.createElement("div");
  inner.classList.add("blx-table-inner");

  // Track the currently focused cell for navigation
  let focusedRow = -1;
  let focusedCol = -1;

  // ── Selection state ────────────────────────────────────────
  let selection: TableSelection | null = null;
  /** mousedown started but hasn't crossed a cell boundary yet */
  let isDragPending = false;
  /** drag has crossed a cell boundary → rectangular cell selection active */
  let isCellSelecting = false;

  function getSelectionRect() {
    if (!selection) return null;
    let startRow = Math.min(selection.anchorRow, selection.focusRow);
    let endRow = Math.max(selection.anchorRow, selection.focusRow);
    let startCol = Math.min(selection.anchorCol, selection.focusCol);
    let endCol = Math.max(selection.anchorCol, selection.focusCol);

    if (selection.type === "row") {
      startCol = 0;
      endCol = numCols - 1;
    } else if (selection.type === "col") {
      startRow = 0;
      endRow = totalRows - 1;
    }
    return { startRow, endRow, startCol, endCol };
  }

  function hasMultiCellSelection(): boolean {
    if (!selection) return false;
    if (selection.type === "row" || selection.type === "col") return true;
    return (
      selection.anchorRow !== selection.focusRow ||
      selection.anchorCol !== selection.focusCol
    );
  }

  // ── Selection overlay ────────────────────────────────────
  const selectionOverlay = document.createElement("div");
  selectionOverlay.classList.add("blx-table-selection-overlay");

  function updateSelectionOverlay() {
    const rect = getSelectionRect();
    if (!rect || !hasMultiCellSelection()) {
      selectionOverlay.style.display = "none";
      return;
    }
    const topLeft = table.querySelector<HTMLElement>(
      `[data-row="${rect.startRow}"][data-col="${rect.startCol}"]`,
    );
    const bottomRight = table.querySelector<HTMLElement>(
      `[data-row="${rect.endRow}"][data-col="${rect.endCol}"]`,
    );
    if (!topLeft || !bottomRight) {
      selectionOverlay.style.display = "none";
      return;
    }
    const innerRect = inner.getBoundingClientRect();
    const tlRect = topLeft.getBoundingClientRect();
    const brRect = bottomRight.getBoundingClientRect();
    selectionOverlay.style.display = "block";
    selectionOverlay.style.left = `${tlRect.left - innerRect.left}px`;
    selectionOverlay.style.top = `${tlRect.top - innerRect.top}px`;
    selectionOverlay.style.width = `${brRect.right - tlRect.left}px`;
    selectionOverlay.style.height = `${brRect.bottom - tlRect.top}px`;
  }

  function clearSelection() {
    selection = null;
    isCellSelecting = false;
    selectionOverlay.style.display = "none";
    updateFocusHandles();
    // Deactivate row/col widgets
    rowWidget.classList.remove("blx-table-widget-active");
    colWidget.classList.remove("blx-table-widget-active");
  }

  function applySelection() {
    // If rect selection collapsed to a single cell, exit selection and refocus
    if (
      selection?.type === "rect" &&
      selection.anchorRow === selection.focusRow &&
      selection.anchorCol === selection.focusCol
    ) {
      const { anchorRow, anchorCol } = selection;
      clearSelection();
      focusCell(anchorRow, anchorCol);
      return;
    }
    updateSelectionOverlay();
  }

  /** Clear contents of all cells in the current selection rectangle.
   *  Emits a single bulk event so the editor can update metadata in one
   *  transaction (individual events would trigger re-renders mid-loop). */
  function clearSelectedCells() {
    const rect = getSelectionRect();
    if (!rect) return;
    const keys: string[] = [];
    for (let r = rect.startRow; r <= rect.endRow; r++) {
      for (let c = rect.startCol; c <= rect.endCol; c++) {
        const cell = table.querySelector<HTMLElement>(
          `[data-row="${r}"][data-col="${c}"]`,
        );
        if (cell) cell.textContent = "";
        keys.push(`${r},${c}`);
      }
    }
    emitTableEvent("blx:tableBulkClear", { keys });
  }

  // ── Focus handles (edge/corner drag targets) ──────────────
  const focusHandles: HTMLElement[] = [];
  const handleNames = ["top", "bottom", "left", "right", "top-left", "top-right", "bottom-left", "bottom-right"] as const;
  for (const name of handleNames) {
    const handle = document.createElement("div");
    handle.classList.add("blx-table-focus-handle", `blx-table-focus-handle-${name}`);
    handle.style.display = "none";
    focusHandles.push(handle);
  }

  function updateFocusHandles() {
    if (focusedRow < 0 || focusedCol < 0 || hasMultiCellSelection()) {
      for (const h of focusHandles) h.style.display = "none";
      return;
    }
    const cell = table.querySelector<HTMLElement>(
      `[data-row="${focusedRow}"][data-col="${focusedCol}"]`,
    );
    if (!cell) {
      for (const h of focusHandles) h.style.display = "none";
      return;
    }
    const innerRect = inner.getBoundingClientRect();
    const cr = cell.getBoundingClientRect();
    const l = cr.left - innerRect.left;
    const t = cr.top - innerRect.top;
    const w = cr.width;
    const h = cr.height;
    const edgeW = 4; // width of edge strips
    const cornerS = 6; // corner square size

    for (let i = 0; i < handleNames.length; i++) {
      const el = focusHandles[i];
      el.style.display = "block";
      switch (handleNames[i]) {
        case "top":
          el.style.left = `${l + cornerS}px`; el.style.top = `${t - edgeW / 2}px`;
          el.style.width = `${w - 2 * cornerS}px`; el.style.height = `${edgeW}px`;
          break;
        case "bottom":
          el.style.left = `${l + cornerS}px`; el.style.top = `${t + h - edgeW / 2}px`;
          el.style.width = `${w - 2 * cornerS}px`; el.style.height = `${edgeW}px`;
          break;
        case "left":
          el.style.left = `${l - edgeW / 2}px`; el.style.top = `${t + cornerS}px`;
          el.style.width = `${edgeW}px`; el.style.height = `${h - 2 * cornerS}px`;
          break;
        case "right":
          el.style.left = `${l + w - edgeW / 2}px`; el.style.top = `${t + cornerS}px`;
          el.style.width = `${edgeW}px`; el.style.height = `${h - 2 * cornerS}px`;
          break;
        case "top-left":
          el.style.left = `${l - cornerS / 2}px`; el.style.top = `${t - cornerS / 2}px`;
          el.style.width = `${cornerS}px`; el.style.height = `${cornerS}px`;
          break;
        case "top-right":
          el.style.left = `${l + w - cornerS / 2}px`; el.style.top = `${t - cornerS / 2}px`;
          el.style.width = `${cornerS}px`; el.style.height = `${cornerS}px`;
          break;
        case "bottom-left":
          el.style.left = `${l - cornerS / 2}px`; el.style.top = `${t + h - cornerS / 2}px`;
          el.style.width = `${cornerS}px`; el.style.height = `${cornerS}px`;
          break;
        case "bottom-right":
          el.style.left = `${l + w - cornerS / 2}px`; el.style.top = `${t + h - cornerS / 2}px`;
          el.style.width = `${cornerS}px`; el.style.height = `${cornerS}px`;
          break;
      }
    }
  }

  // Focus handle drag → expand selection
  for (const handle of focusHandles) {
    handle.addEventListener("mousedown", (e: MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (focusedRow < 0 || focusedCol < 0) return;
      selection = {
        type: "rect",
        anchorRow: focusedRow,
        anchorCol: focusedCol,
        focusRow: focusedRow,
        focusCol: focusedCol,
      };
      isDragPending = true;
      isCellSelecting = true; // skip pending phase
      window.getSelection()?.removeAllRanges();
      // Blur the focused cell so the focus ring doesn't persist during drag
      const focused = table.querySelector<HTMLElement>(".blx-table-cell:focus");
      if (focused) focused.blur();
      updateFocusHandles();
    });
  }

  // ── Row/Column pill widgets ──────────────────────────────
  function makeDots(count: number): DocumentFragment {
    const frag = document.createDocumentFragment();
    for (let i = 0; i < count; i++) {
      const dot = document.createElement("span");
      dot.classList.add("blx-table-widget-dot");
      frag.appendChild(dot);
    }
    return frag;
  }

  const rowWidget = document.createElement("button");
  rowWidget.classList.add("blx-table-row-widget");
  rowWidget.setAttribute("tabindex", "-1");
  rowWidget.setAttribute("contenteditable", "false");
  rowWidget.appendChild(makeDots(3));
  rowWidget.title = "Select row";

  const colWidget = document.createElement("button");
  colWidget.classList.add("blx-table-col-widget");
  colWidget.setAttribute("tabindex", "-1");
  colWidget.setAttribute("contenteditable", "false");
  colWidget.appendChild(makeDots(3));
  colWidget.title = "Select column";

  const addRowWidget = document.createElement("button");
  addRowWidget.classList.add("blx-table-add-row-widget");
  addRowWidget.setAttribute("tabindex", "-1");
  addRowWidget.setAttribute("contenteditable", "false");
  addRowWidget.textContent = "+";
  addRowWidget.title = "Add row";

  const addColWidget = document.createElement("button");
  addColWidget.classList.add("blx-table-add-col-widget");
  addColWidget.setAttribute("tabindex", "-1");
  addColWidget.setAttribute("contenteditable", "false");
  addColWidget.textContent = "+";
  addColWidget.title = "Add column";

  let hoveredRowIndex = -1;
  let hoveredColIndex = -1;

  // ── Cell dispatch helper ───────────────────────────────────
  function emitTableEvent(name: string, detail: Record<string, unknown>) {
    wrapper.dispatchEvent(
      new CustomEvent(name, { bubbles: true, detail }),
    );
  }

  function emitCellEdit(row: number, col: number, value: string) {
    emitTableEvent("blx:tableCellEdit", { row, col, value });
  }

  // ── Focus a cell by row/col ────────────────────────────────
  function focusCell(row: number, col: number, cursorEnd = false) {
    const cell = table.querySelector<HTMLElement>(
      `[data-row="${row}"][data-col="${col}"]`,
    );
    if (cell) {
      cell.focus();
      // Position cursor at start or end of cell text
      const sel = window.getSelection();
      if (sel) {
        const range = document.createRange();
        if (cursorEnd && cell.childNodes.length > 0) {
          const lastNode = cell.lastChild!;
          if (lastNode.nodeType === Node.TEXT_NODE) {
            range.setStart(lastNode, lastNode.textContent?.length ?? 0);
          } else {
            range.setStartAfter(lastNode);
          }
        } else if (cell.childNodes.length > 0) {
          range.setStart(cell.childNodes[0], 0);
        } else {
          range.setStart(cell, 0);
        }
        range.collapse(true);
        sel.removeAllRanges();
        sel.addRange(range);
      }
    }
  }

  // ── Build cells ────────────────────────────────────────────
  for (let r = 0; r < totalRows; r++) {
    const tr = document.createElement("tr");
    tr.classList.add("blx-table-row");

    for (let c = 0; c < numCols; c++) {
      const td = document.createElement("td");
      td.classList.add("blx-table-cell");
      if (!readOnly) td.setAttribute("contenteditable", "true");
      td.setAttribute("data-row", String(r));
      td.setAttribute("data-col", String(c));
      const cellContent = getCellContent(r, c);
      if (!cellContent.isEmpty()) {
        renderAttributedString(td, cellContent);
      }

      // ── Input handling ───────────────────────────────
      if (!readOnly) {
        td.addEventListener("input", () => {
          emitCellEdit(r, c, td.textContent ?? "");
        });
      }

      td.addEventListener("focus", () => {
        focusedRow = r;
        focusedCol = c;
        // If a multi-cell selection is active and the user focuses a cell
        // (e.g. via Tab or programmatic focus), clear the selection.
        // Don't clear during an active cell-drag — the mouseover handler
        // manages that.
        if (hasMultiCellSelection() && !isDragPending) {
          clearSelection();
        }
        updateFocusHandles();
      });

      td.addEventListener("blur", () => {
        // Delay so that if focus moves to another cell the new focus
        // handler runs first.
        requestAnimationFrame(() => {
          if (focusedRow === r && focusedCol === c) {
            // Still us — likely blurred to non-cell element
          }
          updateFocusHandles();
        });
      });

      // ── Keyboard navigation within the table ────────
      if (!readOnly) td.addEventListener("keydown", (e: KeyboardEvent) => {
        if (e.isComposing) return;

        // Single-cell formatting shortcuts (Ctrl/Cmd+B/I/U)
        if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey) {
          let attribute: string | null = null;
          switch (e.key.toLowerCase()) {
            case "b": attribute = "bold"; break;
            case "i": attribute = "italic"; break;
            case "u": attribute = "underline"; break;
          }
          if (attribute) {
            // If text is selected within the cell, let the editor handle it
            // for selection-aware formatting. Only use bulk format for whole cell.
            const sel = window.getSelection();
            if (sel && !sel.isCollapsed && sel.rangeCount > 0) {
              // Don't intercept — let it bubble to the editor's handleFormatKeyDown
              return;
            }
            e.preventDefault();
            e.stopPropagation();
            emitTableEvent("blx:tableBulkFormat", {
              startRow: r, endRow: r,
              startCol: c, endCol: c,
              attribute,
            });
            return;
          }
        }

        const curOffset = getCellCursorOffset(td);
        const textLen = (td.textContent ?? "").length;

        // Ctrl/Cmd+Shift+ArrowRight → add column after current
        if (e.key === "ArrowRight" && (e.ctrlKey || e.metaKey) && e.shiftKey) {
          e.preventDefault();
          e.stopPropagation();
          emitTableEvent("blx:tableAddColumn", { col: c + 1 });
          return;
        }

        // Ctrl/Cmd+Shift+ArrowLeft → add column before current
        if (e.key === "ArrowLeft" && (e.ctrlKey || e.metaKey) && e.shiftKey) {
          e.preventDefault();
          e.stopPropagation();
          emitTableEvent("blx:tableAddColumn", { col: c });
          return;
        }

        // Tab → next cell (or new row)
        if (e.key === "Tab" && !e.shiftKey) {
          e.preventDefault();
          e.stopPropagation();
          if (c < numCols - 1) {
            focusCell(r, c + 1);
          } else if (r < totalRows - 1) {
            focusCell(r + 1, 0);
          } else {
            // Last cell — create new row
            emitTableEvent("blx:tableCreateRowBelow", { row: r });
          }
          return;
        }

        // Shift+Tab → previous cell
        if (e.key === "Tab" && e.shiftKey) {
          e.preventDefault();
          e.stopPropagation();
          if (c > 0) {
            focusCell(r, c - 1, true);
          } else if (r > 0) {
            focusCell(r - 1, numCols - 1, true);
          }
          return;
        }

        // Shift+Enter → always insert a new row below current
        if (e.key === "Enter" && e.shiftKey) {
          e.preventDefault();
          e.stopPropagation();
          emitTableEvent("blx:tableCreateRowBelow", { row: r });
          return;
        }

        // Enter → move to cell below, or add row on last non-empty
        // row, or exit table on last empty row
        if (e.key === "Enter" && !e.shiftKey) {
          e.preventDefault();
          e.stopPropagation();

          // If there's a row below, just move down (like a spreadsheet)
          if (r < totalRows - 1) {
            focusCell(r + 1, c);
            return;
          }

          // On the last row — check if it's empty
          let rowEmpty = true;
          for (let ci = 0; ci < numCols; ci++) {
            if (!getCellContent(r, ci).isEmpty()) {
              rowEmpty = false;
              break;
            }
          }
          // Also check DOM in case of uncommitted edits
          if (rowEmpty) {
            const rowCells = tr.querySelectorAll<HTMLElement>(".blx-table-cell");
            for (const cell of rowCells) {
              if ((cell.textContent ?? "").length > 0) {
                rowEmpty = false;
                break;
              }
            }
          }
          if (rowEmpty && totalRows > MIN_ROWS) {
            // Exit table: delete the empty row and create a new block below.
            emitTableEvent("blx:tableExit", { deleteRow: r });
          } else {
            // Last row with content — add a new row
            emitTableEvent("blx:tableCreateRowBelow", { row: r });
          }
          return;
        }

        // Shift+Arrow at cell boundary → start rectangular selection
        if (e.shiftKey && !e.ctrlKey && !e.metaKey) {
          // Get the selection focus offset (the moving end of a text selection)
          const selFocusOffset = getCellSelectionFocusOffset(td);
          const atStart = selFocusOffset === 0;
          const atEnd = selFocusOffset >= textLen;
          const onFirstLine = isCellCaretOnFirstLine(td);
          const onLastLine = isCellCaretOnLastLine(td);

          let focusRow = r;
          let focusCol = c;
          let shouldSelect = false;

          if (e.key === "ArrowLeft" && atStart && c > 0) {
            focusCol = c - 1;
            shouldSelect = true;
          } else if (e.key === "ArrowRight" && atEnd && c < numCols - 1) {
            focusCol = c + 1;
            shouldSelect = true;
          } else if (e.key === "ArrowUp" && onFirstLine && r > 0) {
            focusRow = r - 1;
            shouldSelect = true;
          } else if (e.key === "ArrowDown" && onLastLine && r < totalRows - 1) {
            focusRow = r + 1;
            shouldSelect = true;
          }

          if (shouldSelect) {
            e.preventDefault();
            e.stopPropagation();
            td.blur();
            selection = {
              type: "rect",
              anchorRow: r,
              anchorCol: c,
              focusRow,
              focusCol,
            };
            applySelection();
            wrapper.focus();
            return;
          }
        }

        // ArrowUp → move to cell above
        if (e.key === "ArrowUp" && !e.shiftKey) {
          if (r > 0) {
            e.preventDefault();
            e.stopPropagation();
            focusCell(r - 1, c, false);
          } else {
            // At top row — navigate out of table (up)
            e.preventDefault();
            e.stopPropagation();
            emitTableEvent("blx:tableNavigateOut", { direction: "up" });
          }
          return;
        }

        // ArrowDown → move to cell below
        if (e.key === "ArrowDown" && !e.shiftKey) {
          if (r < totalRows - 1) {
            e.preventDefault();
            e.stopPropagation();
            focusCell(r + 1, c, false);
          } else {
            // At bottom row — navigate out of table (down)
            e.preventDefault();
            e.stopPropagation();
            emitTableEvent("blx:tableNavigateOut", { direction: "down" });
          }
          return;
        }

        // ArrowLeft at start → previous cell
        if (e.key === "ArrowLeft" && !e.shiftKey && curOffset === 0) {
          e.preventDefault();
          e.stopPropagation();
          if (c > 0) {
            focusCell(r, c - 1, true);
          } else if (r > 0) {
            focusCell(r - 1, numCols - 1, true);
          } else {
            emitTableEvent("blx:tableNavigateOut", { direction: "up" });
          }
          return;
        }

        // ArrowRight at end → next cell
        if (e.key === "ArrowRight" && !e.shiftKey && curOffset >= textLen) {
          e.preventDefault();
          e.stopPropagation();
          if (c < numCols - 1) {
            focusCell(r, c + 1);
          } else if (r < totalRows - 1) {
            focusCell(r + 1, 0);
          } else {
            emitTableEvent("blx:tableNavigateOut", { direction: "down" });
          }
          return;
        }

        // Backspace at start of first cell of first row — navigate out
        if (e.key === "Backspace" && curOffset === 0 && textLen === 0 && r === 0 && c === 0) {
          e.preventDefault();
          e.stopPropagation();
          emitTableEvent("blx:tableNavigateOut", { direction: "up" });
          return;
        }

        // Escape → exit table editing, let editor handle block focus
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          td.blur();
          emitTableEvent("blx:tableEscape", {});
          return;
        }
      });

      // ── Mouse selection ────────────────────────────────
      if (!readOnly) {
        // mousedown: record anchor cell, but let the browser handle in-cell
        // text selection.  Only convert to rectangular cell selection when
        // the mouse enters a *different* cell (see mouseover below).
        td.addEventListener("mousedown", (e: MouseEvent) => {
          if (e.button !== 0) return;
          // If there's an active multi-cell selection and user clicks
          // without dragging to a new cell, clear it on mousedown.
          if (hasMultiCellSelection()) {
            clearSelection();
          }
          selection = {
            type: "rect",
            anchorRow: r,
            anchorCol: c,
            focusRow: r,
            focusCol: c,
          };
          isDragPending = true;
          isCellSelecting = false;
        });

        td.addEventListener("mouseover", () => {
          if (!isDragPending || !selection) return;
          // Mouse entered a different cell → convert to cell selection
          if (selection.anchorRow !== r || selection.anchorCol !== c) {
            if (!isCellSelecting) {
              // First boundary crossing: clear the browser's text selection,
              // blur the focused cell (removes focus ring), and switch to
              // rectangular cell mode.
              isCellSelecting = true;
              window.getSelection()?.removeAllRanges();
              const focused = table.querySelector<HTMLElement>(".blx-table-cell:focus");
              if (focused) focused.blur();
              updateFocusHandles();
            }
            selection = { ...selection, focusRow: r, focusCol: c };
            applySelection();
          }
        });
      }

      tr.appendChild(td);
    }

    tbody.appendChild(tr);
  }

  // Prevent the browser from extending its own text selection while
  // we're doing rectangular cell selection.
  wrapper.addEventListener("selectstart", (e) => {
    if (isCellSelecting) {
      e.preventDefault();
    }
  });

  // End drag on mouseup (use document to catch drags that leave the table)
  function onMouseUp() {
    if (isDragPending) {
      isDragPending = false;
      if (isCellSelecting) {
        applySelection();
        const rect = getSelectionRect();
        if (rect) {
          emitTableEvent("blx:tableSelectionChanged", rect);
        }
      }
    }
  }
  wrapper.addEventListener("mouseup", onMouseUp);
  // Also listen on document for drags that end outside the table.
  // Use capture so we reliably hear it even if something stops propagation.
  document.addEventListener("mouseup", onMouseUp, true);

  // ── Bulk operations on multi-cell selection ──────────────────
  // Uses capture phase so it fires before the per-cell keydown handler.
  wrapper.addEventListener(
    "keydown",
    (e: KeyboardEvent) => {
      if (!hasMultiCellSelection()) return;

      if (e.key === "Backspace" || e.key === "Delete") {
        e.preventDefault();
        e.stopPropagation();
        clearSelectedCells();
        // Reposition overlay to match new cell sizes after content was removed
        applySelection();
        return;
      }

      // Escape clears the selection (returns to single-cell editing)
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        const anchor = selection;
        clearSelection();
        if (anchor) {
          focusCell(anchor.anchorRow, anchor.anchorCol);
        }
        return;
      }

      // Formatting shortcuts during multi-cell selection
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey) {
        let attribute: string | null = null;
        switch (e.key.toLowerCase()) {
          case "b": attribute = "bold"; break;
          case "i": attribute = "italic"; break;
          case "u": attribute = "underline"; break;
        }
        if (attribute) {
          e.preventDefault();
          e.stopPropagation();
          const rect = getSelectionRect();
          if (rect) {
            emitTableEvent("blx:tableBulkFormat", {
              startRow: rect.startRow, endRow: rect.endRow,
              startCol: rect.startCol, endCol: rect.endCol,
              attribute,
            });
          }
          return;
        }
      }

      // Row selection keyboard extension: Shift+Arrow to extend
      if (selection?.type === "row" && e.shiftKey) {
        if (e.key === "ArrowDown") {
          e.preventDefault();
          e.stopPropagation();
          selection = { ...selection, focusRow: Math.min(selection.focusRow + 1, totalRows - 1) };
          applySelection();
          return;
        }
        if (e.key === "ArrowUp") {
          e.preventDefault();
          e.stopPropagation();
          selection = { ...selection, focusRow: Math.max(selection.focusRow - 1, 0) };
          applySelection();
          return;
        }
      }

      // Column selection keyboard extension: Shift+Arrow to extend
      if (selection?.type === "col" && e.shiftKey) {
        if (e.key === "ArrowRight") {
          e.preventDefault();
          e.stopPropagation();
          selection = { ...selection, focusCol: Math.min(selection.focusCol + 1, numCols - 1) };
          applySelection();
          return;
        }
        if (e.key === "ArrowLeft") {
          e.preventDefault();
          e.stopPropagation();
          selection = { ...selection, focusCol: Math.max(selection.focusCol - 1, 0) };
          applySelection();
          return;
        }
      }

      // Rectangular selection keyboard extension: Shift+Arrow to extend
      if (selection?.type === "rect" && e.shiftKey) {
        if (e.key === "ArrowDown") {
          e.preventDefault();
          e.stopPropagation();
          selection = { ...selection, focusRow: Math.min(selection.focusRow + 1, totalRows - 1) };
          applySelection();
          return;
        }
        if (e.key === "ArrowUp") {
          e.preventDefault();
          e.stopPropagation();
          selection = { ...selection, focusRow: Math.max(selection.focusRow - 1, 0) };
          applySelection();
          return;
        }
        if (e.key === "ArrowRight") {
          e.preventDefault();
          e.stopPropagation();
          selection = { ...selection, focusCol: Math.min(selection.focusCol + 1, numCols - 1) };
          applySelection();
          return;
        }
        if (e.key === "ArrowLeft") {
          e.preventDefault();
          e.stopPropagation();
          selection = { ...selection, focusCol: Math.max(selection.focusCol - 1, 0) };
          applySelection();
          return;
        }
      }

      // Plain arrow (no shift) during multi-cell selection: collapse to anchor and focus
      if (!e.shiftKey && ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(e.key)) {
        e.preventDefault();
        e.stopPropagation();
        const anchor = selection;
        clearSelection();
        if (anchor) {
          focusCell(anchor.anchorRow, anchor.anchorCol);
        }
        return;
      }

      // Any other printable key: clear selected cells, focus anchor,
      // and let the keystroke flow into the anchor cell.
      if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
        clearSelectedCells();
        const anchor = selection;
        clearSelection();
        if (anchor) {
          focusCell(anchor.anchorRow, anchor.anchorCol);
        }
        // Don't prevent default — let the character be typed
        return;
      }
    },
    true, // capture phase
  );

  table.appendChild(tbody);

  // ── Column widths via colgroup ─────────────────────────────
  const colgroup = document.createElement("colgroup");
  for (let c = 0; c < numCols; c++) {
    const col = document.createElement("col");
    if (metadata.columnWidths?.[c]) {
      col.style.width = `${metadata.columnWidths[c]}%`;
    }
    colgroup.appendChild(col);
  }
  table.insertBefore(colgroup, tbody);

  // Assemble inner container: table + overlay + focus handles
  inner.appendChild(table);
  if (!readOnly) {
    inner.appendChild(selectionOverlay);
    for (const h of focusHandles) inner.appendChild(h);

    // ── Column resize handles ──────────────────────────────────
    // One per internal column boundary
    for (let c = 0; c < numCols - 1; c++) {
      const resizeHandle = document.createElement("div");
      resizeHandle.classList.add("blx-table-col-resize");
      resizeHandle.dataset.col = String(c);
      inner.appendChild(resizeHandle);
    }

    function positionResizeHandles() {
      const handles = inner.querySelectorAll<HTMLElement>(".blx-table-col-resize");
      const innerRect = inner.getBoundingClientRect();
      handles.forEach((handle) => {
        const ci = parseInt(handle.dataset.col!, 10);
        const cell = table.querySelector<HTMLElement>(`[data-row="0"][data-col="${ci}"]`);
        if (!cell) return;
        const cellRect = cell.getBoundingClientRect();
        handle.style.left = `${cellRect.right - innerRect.left - 3}px`;
        handle.style.top = "0";
        handle.style.width = "6px";
        handle.style.height = `${inner.scrollHeight}px`;
      });
    }

    requestAnimationFrame(positionResizeHandles);

    let resizingCol = -1;
    let resizeStartX = 0;
    let resizeStartWidths: number[] = [];

    inner.addEventListener("mousedown", (e: MouseEvent) => {
      const target = e.target as HTMLElement;
      if (!target.classList.contains("blx-table-col-resize")) return;
      e.preventDefault();
      e.stopPropagation();
      resizingCol = parseInt(target.dataset.col!, 10);
      resizeStartX = e.clientX;
      const tableWidth = table.getBoundingClientRect().width;
      resizeStartWidths = [];
      for (let c = 0; c < numCols; c++) {
        const cell = table.querySelector<HTMLElement>(`[data-row="0"][data-col="${c}"]`);
        resizeStartWidths.push(cell ? (cell.getBoundingClientRect().width / tableWidth) * 100 : 100 / numCols);
      }

      const onMouseMove = (me: MouseEvent) => {
        const dx = me.clientX - resizeStartX;
        const tw = table.getBoundingClientRect().width;
        const dxPct = (dx / tw) * 100;
        const minPct = (60 / tw) * 100;
        const newWidths = [...resizeStartWidths];
        let leftW = resizeStartWidths[resizingCol] + dxPct;
        let rightW = resizeStartWidths[resizingCol + 1] - dxPct;
        if (leftW < minPct) { leftW = minPct; rightW = resizeStartWidths[resizingCol] + resizeStartWidths[resizingCol + 1] - minPct; }
        if (rightW < minPct) { rightW = minPct; leftW = resizeStartWidths[resizingCol] + resizeStartWidths[resizingCol + 1] - minPct; }
        newWidths[resizingCol] = leftW;
        newWidths[resizingCol + 1] = rightW;
        const cols = colgroup.querySelectorAll("col");
        for (let c = 0; c < cols.length; c++) cols[c].style.width = `${newWidths[c]}%`;
        positionResizeHandles();
      };

      const onMouseUp = () => {
        document.removeEventListener("mousemove", onMouseMove);
        document.removeEventListener("mouseup", onMouseUp);
        document.body.style.cursor = "";
        document.body.style.userSelect = "";
        const tw = table.getBoundingClientRect().width;
        const finalWidths: number[] = [];
        for (let c = 0; c < numCols; c++) {
          const cell = table.querySelector<HTMLElement>(`[data-row="0"][data-col="${c}"]`);
          finalWidths.push(cell ? (cell.getBoundingClientRect().width / tw) * 100 : 100 / numCols);
        }
        emitTableEvent("blx:tableColumnWidths", { widths: finalWidths });
        resizingCol = -1;
      };

      document.addEventListener("mousemove", onMouseMove);
      document.addEventListener("mouseup", onMouseUp);
      document.body.style.cursor = "col-resize";
      document.body.style.userSelect = "none";
    });
  }
  wrapper.appendChild(inner);
  wrapper.setAttribute("tabindex", "-1");

  // ── Row/column widget click handlers ─────────────────────
  const tableContextMenu = new ContextMenu({ className: "blx-action-menu" });
  let tableContextDismiss: DismissHandle | null = null;
  let tableContextKeyHandler: ((e: KeyboardEvent) => void) | null = null;

  function dismissTableContextMenu() {
    tableContextMenu.hide();
    tableContextMenu.el.remove();
    tableContextDismiss?.remove();
    tableContextDismiss = null;
    if (tableContextKeyHandler) {
      document.removeEventListener("keydown", tableContextKeyHandler, true);
      tableContextKeyHandler = null;
    }
  }

  tableContextMenu.onClose = () => dismissTableContextMenu();

  function showContextMenu(
    anchorEl: HTMLElement,
    items: Array<{ label: string; action: () => void; danger?: boolean }>,
  ) {
    dismissTableContextMenu();

    const menuItems: MenuItem[] = items.map((item, i) => ({
      id: `table-ctx-${i}`,
      label: item.label,
      danger: item.danger,
      data: item,
    }));

    tableContextMenu.onSelect = (mi: MenuItem) => {
      const entry = mi.data as { action: () => void };
      dismissTableContextMenu();
      entry.action();
    };

    const editorRoot = wrapper.closest(".blx-editor") || document.body;
    editorRoot.appendChild(tableContextMenu.el);

    const anchorRect = anchorEl.getBoundingClientRect();
    tableContextMenu.show(anchorRect, menuItems);

    // Keyboard handler (capture phase)
    tableContextKeyHandler = (e: KeyboardEvent) => {
      const consumed = tableContextMenu.handleKeyDown(e);
      if (consumed) {
        e.stopPropagation();
      }
    };
    document.addEventListener("keydown", tableContextKeyHandler, true);

    // Outside click dismiss
    tableContextDismiss = dismissOnClickOutside(
      tableContextMenu.el,
      () => dismissTableContextMenu(),
    );
  }

  function showRowContextMenu() {
    const rect = getSelectionRect();
    if (!rect) return;
    const startRow = rect.startRow;
    const endRow = rect.endRow;
    showContextMenu(rowWidget, [
      { label: "Insert row above", action: () => emitTableEvent("blx:tableInsertRowAbove", { row: startRow }) },
      { label: "Insert row below", action: () => emitTableEvent("blx:tableCreateRowBelow", { row: endRow }) },
      { label: "Duplicate", action: () => emitTableEvent("blx:tableDuplicateRow", { startRow, endRow }) },
      { label: "Clear contents", action: () => emitTableEvent("blx:tableClearRow", { startRow, endRow }) },
      { label: "Delete", danger: true, action: () => {
        for (let r = endRow; r >= startRow; r--) {
          emitTableEvent("blx:tableDeleteRow", { row: r });
        }
      }},
    ]);
  }

  function showColContextMenu() {
    const rect = getSelectionRect();
    if (!rect) return;
    const startCol = rect.startCol;
    const endCol = rect.endCol;
    showContextMenu(colWidget, [
      { label: "Insert column left", action: () => emitTableEvent("blx:tableAddColumn", { col: startCol }) },
      { label: "Insert column right", action: () => emitTableEvent("blx:tableAddColumn", { col: endCol + 1 }) },
      { label: "Duplicate", action: () => emitTableEvent("blx:tableDuplicateColumn", { startCol, endCol }) },
      { label: "Clear contents", action: () => emitTableEvent("blx:tableClearColumn", { startCol, endCol }) },
      { label: "Delete", danger: true, action: () => {
        for (let c = endCol; c >= startCol; c--) {
          emitTableEvent("blx:tableDeleteColumn", { col: c });
        }
      }},
    ]);
  }

  rowWidget.addEventListener("mousedown", (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (hoveredRowIndex < 0) return;
    if (selection?.type === "row" && rowWidget.classList.contains("blx-table-widget-active")) {
      // Second click → context menu
      showRowContextMenu();
      return;
    }
    // First click → enter row selection
    selection = {
      type: "row",
      anchorRow: hoveredRowIndex,
      anchorCol: 0,
      focusRow: hoveredRowIndex,
      focusCol: numCols - 1,
    };
    rowWidget.classList.add("blx-table-widget-active");
    colWidget.classList.remove("blx-table-widget-active");
    applySelection();
    // Focus wrapper for keyboard events
    wrapper.focus();
  });

  colWidget.addEventListener("mousedown", (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (hoveredColIndex < 0) return;
    if (selection?.type === "col" && colWidget.classList.contains("blx-table-widget-active")) {
      // Second click → context menu
      showColContextMenu();
      return;
    }
    // First click → enter column selection
    selection = {
      type: "col",
      anchorRow: 0,
      anchorCol: hoveredColIndex,
      focusRow: totalRows - 1,
      focusCol: hoveredColIndex,
    };
    colWidget.classList.add("blx-table-widget-active");
    rowWidget.classList.remove("blx-table-widget-active");
    applySelection();
    // Focus wrapper for keyboard events
    wrapper.focus();
  });

  addRowWidget.addEventListener("mousedown", (e) => {
    e.preventDefault();
    e.stopPropagation();
    emitTableEvent("blx:tableCreateRowBelow", { row: totalRows - 1 });
  });

  addColWidget.addEventListener("mousedown", (e) => {
    e.preventDefault();
    e.stopPropagation();
    emitTableEvent("blx:tableAddColumn", { col: numCols });
  });

  // ── Track mouse position to show row/col widgets ───────────
  function positionWidgets(e: MouseEvent) {
    const tableRect = table.getBoundingClientRect();
    const mouseX = e.clientX;
    const mouseY = e.clientY;

    // Row widget: lock position when selection is active, otherwise track mouse
    if (!rowWidget.classList.contains("blx-table-widget-active")) {
      const rows = table.querySelectorAll<HTMLElement>(".blx-table-row");
      let foundRow = false;
      if (mouseX >= tableRect.left - 8 && mouseX <= tableRect.left + 8 &&
          mouseY >= tableRect.top && mouseY <= tableRect.bottom) {
        for (let i = 0; i < rows.length; i++) {
          const rect = rows[i].getBoundingClientRect();
          if (mouseY >= rect.top && mouseY <= rect.bottom) {
            hoveredRowIndex = i;
            rowWidget.classList.add("blx-table-widget-visible");
            rowWidget.style.top = `${rect.top - tableRect.top + rect.height / 2}px`;
            foundRow = true;
            break;
          }
        }
      }
      if (!foundRow) {
        rowWidget.classList.remove("blx-table-widget-visible");
        hoveredRowIndex = -1;
      }
    }

    // Column widget: lock position when selection is active, otherwise track mouse
    if (!colWidget.classList.contains("blx-table-widget-active")) {
      const firstRowCells = table.querySelectorAll<HTMLElement>(
        '.blx-table-cell[data-row="0"]',
      );
      let foundCol = false;
      if (mouseY >= tableRect.top - 8 && mouseY <= tableRect.top + 8 &&
          mouseX >= tableRect.left && mouseX <= tableRect.right) {
        for (let i = 0; i < firstRowCells.length; i++) {
          const rect = firstRowCells[i].getBoundingClientRect();
          if (mouseX >= rect.left && mouseX <= rect.right) {
            hoveredColIndex = i;
            colWidget.classList.add("blx-table-widget-visible");
            colWidget.style.left = `${rect.left - tableRect.left + rect.width / 2}px`;
            foundCol = true;
            break;
          }
        }
      }
      if (!foundCol) {
        colWidget.classList.remove("blx-table-widget-visible");
        hoveredColIndex = -1;
      }
    }

    // Add-row widget: show on the bottom border
    if (mouseY >= tableRect.bottom - 8 && mouseY <= tableRect.bottom + 8 &&
        mouseX >= tableRect.left && mouseX <= tableRect.right) {
      addRowWidget.classList.add("blx-table-widget-visible");
    } else {
      addRowWidget.classList.remove("blx-table-widget-visible");
    }

    // Add-col widget: show on the right border
    if (mouseX >= tableRect.right - 8 && mouseX <= tableRect.right + 8 &&
        mouseY >= tableRect.top && mouseY <= tableRect.bottom) {
      addColWidget.classList.add("blx-table-widget-visible");
    } else {
      addColWidget.classList.remove("blx-table-widget-visible");
    }
  }

  if (!readOnly) {
    wrapper.addEventListener("mousemove", positionWidgets);
    wrapper.addEventListener("mouseleave", () => {
      if (!rowWidget.classList.contains("blx-table-widget-active")) {
        rowWidget.classList.remove("blx-table-widget-visible");
        hoveredRowIndex = -1;
      }
      addRowWidget.classList.remove("blx-table-widget-visible");
      addColWidget.classList.remove("blx-table-widget-visible");
      if (!colWidget.classList.contains("blx-table-widget-active")) {
        colWidget.classList.remove("blx-table-widget-visible");
        hoveredColIndex = -1;
      }
    });

    wrapper.appendChild(rowWidget);
    wrapper.appendChild(colWidget);
    wrapper.appendChild(addRowWidget);
    wrapper.appendChild(addColWidget);
  }

  container.appendChild(wrapper);
}

/**
 * Get cursor offset within a cell element (range start).
 */
function getCellCursorOffset(cell: HTMLElement): number {
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0) return 0;
  const range = sel.getRangeAt(0);
  if (!cell.contains(range.startContainer)) return 0;
  const preRange = document.createRange();
  preRange.selectNodeContents(cell);
  preRange.setEnd(range.startContainer, range.startOffset);
  return preRange.toString().length;
}

/**
 * Get the selection's focus offset within a cell (the moving end of an
 * extended text selection). Uses Selection.focusNode/focusOffset which
 * track the user's extending endpoint, unlike Range which is always
 * start-to-end ordered.
 */
function getCellSelectionFocusOffset(cell: HTMLElement): number {
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0 || !sel.focusNode) return 0;
  if (!cell.contains(sel.focusNode)) return 0;
  const preRange = document.createRange();
  preRange.selectNodeContents(cell);
  preRange.setEnd(sel.focusNode, sel.focusOffset);
  return preRange.toString().length;
}

/** Is the caret on the first visual line of a cell? */
function isCellCaretOnFirstLine(cell: HTMLElement): boolean {
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0) return true;
  try {
    const caretRange = sel.getRangeAt(0).cloneRange();
    caretRange.collapse(true);
    const caretRect = caretRange.getBoundingClientRect();
    const walker = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT);
    const firstTextNode = walker.nextNode();
    if (!firstTextNode) return true;
    const startRange = document.createRange();
    startRange.setStart(firstTextNode, 0);
    startRange.collapse(true);
    const startRect = startRange.getBoundingClientRect();
    if (caretRect.height === 0 && startRect.height === 0) return true;
    return Math.abs(caretRect.top - startRect.top) < 2;
  } catch {
    return true;
  }
}

/** Is the caret on the last visual line of a cell? */
function isCellCaretOnLastLine(cell: HTMLElement): boolean {
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0) return true;
  try {
    const caretRange = sel.getRangeAt(0).cloneRange();
    caretRange.collapse(false);
    const caretRect = caretRange.getBoundingClientRect();
    const walker = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT);
    let lastTextNode: Node | null = null;
    let node: Node | null;
    while ((node = walker.nextNode())) lastTextNode = node;
    if (!lastTextNode) return true;
    const endRange = document.createRange();
    endRange.setStart(lastTextNode, lastTextNode.textContent?.length ?? 0);
    endRange.collapse(true);
    const endRect = endRange.getBoundingClientRect();
    if (caretRect.height === 0 && endRect.height === 0) return true;
    return Math.abs(caretRect.top - endRect.top) < 2;
  } catch {
    return true;
  }
}

// ── Plugin ───────────────────────────────────────────────────────

export const tablePlugin: BlockTypePlugin<TableMetadata> = {
  type: "table",
  label: "Table",
  hasTextContent: false,
  indentable: false,

  defaultContent() {
    return AttributedString.empty();
  },

  defaultMetadata(): TableMetadata {
    const e = () => AttributedString.empty();
    return {
      header: [e(), e(), e()],
      rows: [[e(), e(), e()]],
    };
  },

  convertibleTo(): ConversionTarget[] {
    return []; // No text content — cannot convert
  },

  render(container, _content, rawMeta) {
    container.innerHTML = "";
    buildTable(container, tablePlugin.deserializeMetadata!(rawMeta as Record<string, unknown>));
    return null; // Non-text block
  },

  serializeMetadata(m: TableMetadata) {
    const toSpans = (cell: AttributedString | Span[]): Span[] => {
      if (cell instanceof AttributedString) return cell.isEmpty() ? [] : [...cell.spans];
      if (Array.isArray(cell)) return cell as Span[];
      return [];
    };
    const result: Record<string, unknown> = {
      header: m.header.map(toSpans),
      rows: m.rows.map((row) => row.map(toSpans)),
    };
    if (m.columnAlignments) result.columnAlignments = [...m.columnAlignments];
    if (m.columnWidths) result.columnWidths = [...m.columnWidths];
    return result;
  },

  deserializeMetadata(raw: Record<string, unknown>): TableMetadata {
    const fromSpans = (spans: unknown): AttributedString => {
      if (spans instanceof AttributedString) return spans;
      if (Array.isArray(spans) && spans.length > 0) {
        return AttributedString.fromSpans(spans as Span[]);
      }
      return AttributedString.empty();
    };

    // Format B detection: rows is a number
    if (typeof raw.rows === "number") {
      const numRows = Math.max(MIN_ROWS, raw.rows as number);
      const numCols = Math.max(MIN_COLS, (raw.columns as number) || DEFAULT_COLS);
      const cells = (raw.cells && typeof raw.cells === "object" && !Array.isArray(raw.cells))
        ? raw.cells as Record<string, unknown>
        : {};

      const toAS = (val: unknown): AttributedString => {
        if (typeof val === "string" && val) return AttributedString.fromPlain(val);
        if (Array.isArray(val)) return fromSpans(val);
        return AttributedString.empty();
      };

      const header: AttributedString[] = [];
      for (let c = 0; c < numCols; c++) {
        header.push(toAS(cells[`0,${c}`]));
      }
      const rows: AttributedString[][] = [];
      for (let r = 1; r < numRows; r++) {
        const row: AttributedString[] = [];
        for (let c = 0; c < numCols; c++) {
          row.push(toAS(cells[`${r},${c}`]));
        }
        rows.push(row);
      }
      return { header, rows };
    }

    // Format A: header/rows arrays
    const rawHeader = Array.isArray(raw.header) ? raw.header : [];
    const rawRows = Array.isArray(raw.rows) ? raw.rows : [];

    const header: AttributedString[] = rawHeader.map((cell: unknown) => fromSpans(cell));
    const rows: AttributedString[][] = rawRows.map((row: unknown) =>
      Array.isArray(row) ? row.map((cell: unknown) => fromSpans(cell)) : [],
    );

    if (header.length === 0) {
      header.push(AttributedString.empty());
      for (const row of rows) row.push(AttributedString.empty());
    }

    const result: TableMetadata = { header, rows };
    if (Array.isArray(raw.columnAlignments)) {
      result.columnAlignments = raw.columnAlignments as string[];
    }
    if (Array.isArray(raw.columnWidths)) {
      result.columnWidths = raw.columnWidths as number[];
    }
    return result;
  },
};
