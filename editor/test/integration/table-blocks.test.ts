import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { Editor } from "../../lib/editor";
import { AttributedString } from "../../lib/attributed-string";
import { tablePlugin } from "../../lib/plugins/table";
import type { Block } from "../../lib/types";

// jsdom doesn't implement scrollIntoView — provide a no-op mock
if (!HTMLElement.prototype.scrollIntoView) {
  HTMLElement.prototype.scrollIntoView = vi.fn();
}

function makeTableBlock(
  id: string,
  header: string[],
  bodyRows: string[][] = [],
): Block {
  return {
    id,
    type: "table",
    content: AttributedString.empty(),
    metadata: {
      header: header.map((t) => (t ? AttributedString.fromPlain(t) : AttributedString.empty())),
      rows: bodyRows.map((row) =>
        row.map((t) => (t ? AttributedString.fromPlain(t) : AttributedString.empty())),
      ),
    },
  };
}

function cellText(cell: AttributedString): string {
  return cell.spans.map((s) => s.text).join("");
}

describe("Editor — Table block integration", () => {
  let root: HTMLElement;
  let editor: Editor;

  beforeEach(() => {
    root = document.createElement("div");
    document.body.appendChild(root);
  });

  afterEach(() => {
    editor?.destroy();
    root.remove();
  });

  it("renders a table block with correct dimensions", () => {
    // 2 total rows (header + 1 body), 3 cols
    const block = makeTableBlock("t1", ["", "", ""], [["", "", ""]]);
    editor = new Editor(root, { initialBlocks: [block] });

    const rows = root.querySelectorAll(".blx-table-row");
    expect(rows.length).toBe(2);
    const cells = root.querySelectorAll(".blx-table-cell");
    expect(cells.length).toBe(6);
  });

  it("renders cell content from metadata", () => {
    const block = makeTableBlock("t2", ["A", "B"], [["C", ""]]);
    editor = new Editor(root, { initialBlocks: [block] });

    expect(
      root.querySelector('[data-row="0"][data-col="0"]')?.textContent,
    ).toBe("A");
    expect(
      root.querySelector('[data-row="0"][data-col="1"]')?.textContent,
    ).toBe("B");
    expect(
      root.querySelector('[data-row="1"][data-col="0"]')?.textContent,
    ).toBe("C");
    expect(
      root.querySelector('[data-row="1"][data-col="1"]')?.textContent,
    ).toBe("");
  });

  it("persists table block through toJSON/fromJSON", () => {
    const block = makeTableBlock("t3", ["Header", "", ""], [["", "", ""]]);
    editor = new Editor(root, { initialBlocks: [block] });

    const json = editor.toJSON();
    editor.destroy();

    const root2 = document.createElement("div");
    document.body.appendChild(root2);
    const editor2 = Editor.fromJSON(root2, json);

    const meta = editor2.getBlocks()[0].metadata;
    // body rows = 1
    expect((meta.rows as AttributedString[][]).length).toBe(1);
    // columns = 3
    expect((meta.header as AttributedString[]).length).toBe(3);
    expect(cellText((meta.header as AttributedString[])[0])).toBe("Header");

    editor2.destroy();
    root2.remove();
  });

  // ── Cell editing via custom event ─────────────────────────

  it("updates cell content on blx:tableCellEdit event", () => {
    const block = makeTableBlock("t4", ["", ""], [["", ""]]);
    editor = new Editor(root, { initialBlocks: [block] });

    const cell = root.querySelector(
      '[data-row="0"][data-col="1"]',
    ) as HTMLElement;
    cell.textContent = "Edited";
    cell.dispatchEvent(new Event("input", { bubbles: true }));

    const meta = editor.getBlocks()[0].metadata;
    expect(cellText((meta.header as AttributedString[])[1])).toBe("Edited");
  });

  // ── Row creation ──────────────────────────────────────────

  it("adds a new row on blx:tableCreateRowBelow event", () => {
    // 2 total rows: header=["A",""], body=[["B",""]]
    const block = makeTableBlock("t5", ["A", ""], [["B", ""]]);
    editor = new Editor(root, { initialBlocks: [block] });

    expect(root.querySelectorAll(".blx-table-row").length).toBe(2);

    // Dispatch create-row-below event for row 0
    const wrapper = root.querySelector(".blx-table-wrapper") as HTMLElement;
    wrapper.dispatchEvent(
      new CustomEvent("blx:tableCreateRowBelow", {
        bubbles: true,
        detail: { row: 0 },
      }),
    );

    // Model should have 3 total rows (header + 2 body)
    const meta = editor.getBlocks()[0].metadata;
    expect((meta.rows as AttributedString[][]).length).toBe(2);
    // Header still has "A"
    expect(cellText((meta.header as AttributedString[])[0])).toBe("A");
    // Body row 0 is new (empty), body row 1 has "B"
    expect((meta.rows as AttributedString[][])[0][0].isEmpty()).toBe(true);
    expect(cellText((meta.rows as AttributedString[][])[1][0])).toBe("B");

    // DOM should show 3 rows
    expect(root.querySelectorAll(".blx-table-row").length).toBe(3);
  });

  it("Tab between cells does not add a row or disrupt the table", () => {
    const block = makeTableBlock("t6a", ["A", ""], [["", ""]]);
    editor = new Editor(root, { initialBlocks: [block] });

    const firstCell = root.querySelector(
      '[data-row="0"][data-col="0"]',
    ) as HTMLElement;
    firstCell.focus();
    firstCell.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Tab", bubbles: true }),
    );

    // Should still have 2 total rows — no row was added
    const meta = editor.getBlocks()[0].metadata;
    expect((meta.rows as AttributedString[][]).length).toBe(1);
    expect(root.querySelectorAll(".blx-table-row").length).toBe(2);
    // Original cell content preserved
    expect(cellText((meta.header as AttributedString[])[0])).toBe("A");
  });

  it("adds a row via Tab on the last cell", () => {
    // 1 total row (header only, no body)
    const block = makeTableBlock("t6", ["", ""], []);
    editor = new Editor(root, { initialBlocks: [block] });

    const lastCell = root.querySelector(
      '[data-row="0"][data-col="1"]',
    ) as HTMLElement;
    lastCell.focus();
    lastCell.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Tab", bubbles: true }),
    );

    const meta = editor.getBlocks()[0].metadata;
    // Now 1 body row
    expect((meta.rows as AttributedString[][]).length).toBe(1);
    expect(root.querySelectorAll(".blx-table-row").length).toBe(2);
  });

  it("Enter moves to cell below when there is a row below", () => {
    // 3 total rows: header=["A",""], body=[["B",""],["C",""]]
    const block = makeTableBlock("t7a", ["A", ""], [["B", ""], ["C", ""]]);
    editor = new Editor(root, { initialBlocks: [block] });

    const cell = root.querySelector(
      '[data-row="0"][data-col="0"]',
    ) as HTMLElement;
    cell.focus();
    cell.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
    );

    // Should NOT add a row — just move down
    const meta = editor.getBlocks()[0].metadata;
    expect((meta.rows as AttributedString[][]).length).toBe(2);
    expect(root.querySelectorAll(".blx-table-row").length).toBe(3);
  });

  it("Enter on last non-empty row adds a new row", () => {
    // 1 total row (header only with data)
    const block = makeTableBlock("t7", ["data", ""], []);
    editor = new Editor(root, { initialBlocks: [block] });

    const cell = root.querySelector(
      '[data-row="0"][data-col="0"]',
    ) as HTMLElement;
    cell.focus();
    cell.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
    );

    const meta = editor.getBlocks()[0].metadata;
    expect((meta.rows as AttributedString[][]).length).toBe(1);
    expect(root.querySelectorAll(".blx-table-row").length).toBe(2);
  });

  it("Shift+Enter always creates a new row below", () => {
    // 3 total rows: header=["A",""], body=[["B",""],["C",""]]
    const block = makeTableBlock("t7b", ["A", ""], [["B", ""], ["C", ""]]);
    editor = new Editor(root, { initialBlocks: [block] });

    // Press Shift+Enter on row 0 (which has rows below)
    const cell = root.querySelector(
      '[data-row="0"][data-col="0"]',
    ) as HTMLElement;
    cell.focus();
    cell.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "Enter",
        shiftKey: true,
        bubbles: true,
      }),
    );

    const meta = editor.getBlocks()[0].metadata;
    // 4 total rows = header + 3 body
    expect((meta.rows as AttributedString[][]).length).toBe(3);
    // Original rows shifted: A stays at header (row 0), new empty row at body[0] (row 1), B at body[1] (row 2), C at body[2] (row 3)
    expect(cellText((meta.header as AttributedString[])[0])).toBe("A");
    expect((meta.rows as AttributedString[][])[0][0].isEmpty()).toBe(true); // new row
    expect(cellText((meta.rows as AttributedString[][])[1][0])).toBe("B");
    expect(cellText((meta.rows as AttributedString[][])[2][0])).toBe("C");
    expect(root.querySelectorAll(".blx-table-row").length).toBe(4);
  });

  // ── Row deletion ──────────────────────────────────────────

  it("deletes a row on blx:tableDeleteRow event", () => {
    // 3 total rows: header=["A",""], body=[["B",""],["C",""]]
    const block = makeTableBlock("t8", ["A", ""], [["B", ""], ["C", ""]]);
    editor = new Editor(root, { initialBlocks: [block] });

    expect(root.querySelectorAll(".blx-table-row").length).toBe(3);

    const wrapper = root.querySelector(".blx-table-wrapper") as HTMLElement;
    wrapper.dispatchEvent(
      new CustomEvent("blx:tableDeleteRow", {
        bubbles: true,
        detail: { row: 1 },
      }),
    );

    const meta = editor.getBlocks()[0].metadata;
    // 2 total rows (header + 1 body)
    expect((meta.rows as AttributedString[][]).length).toBe(1);
    expect(cellText((meta.header as AttributedString[])[0])).toBe("A");
    expect(cellText((meta.rows as AttributedString[][])[0][0])).toBe("C");

    expect(root.querySelectorAll(".blx-table-row").length).toBe(2);
  });

  it("does not delete the last row", () => {
    // 1 total row (header only)
    const block = makeTableBlock("t9", ["keep", ""], []);
    editor = new Editor(root, { initialBlocks: [block] });

    const wrapper = root.querySelector(".blx-table-wrapper") as HTMLElement;
    wrapper.dispatchEvent(
      new CustomEvent("blx:tableDeleteRow", {
        bubbles: true,
        detail: { row: 0 },
      }),
    );

    const meta = editor.getBlocks()[0].metadata;
    // Still header only (0 body rows but 1 total row)
    expect((meta.header as AttributedString[]).length).toBe(2);
    expect(root.querySelectorAll(".blx-table-row").length).toBe(1);
  });

  // ── Navigate out ──────────────────────────────────────────

  it("navigates to previous block on tableNavigateOut up", () => {
    const paragraph: Block = {
      id: "p1",
      type: "paragraph",
      content: AttributedString.fromPlain("Hello"),
      metadata: {},
    };
    const table = makeTableBlock("t10", ["", ""], [["", ""]]);
    editor = new Editor(root, { initialBlocks: [paragraph, table] });

    const wrapper = root.querySelector(".blx-table-wrapper") as HTMLElement;
    wrapper.dispatchEvent(
      new CustomEvent("blx:tableNavigateOut", {
        bubbles: true,
        detail: { direction: "up" },
      }),
    );

    // The paragraph should now have focus
    const blocks = editor.getBlocks();
    expect(blocks[0].id).toBe("p1");
  });

  // ── Table exit ────────────────────────────────────────────

  it("creates paragraph below on blx:tableExit event", () => {
    const table = makeTableBlock("t11", ["", ""], [["", ""]]);
    editor = new Editor(root, { initialBlocks: [table] });

    expect(editor.getBlocks().length).toBe(1);

    const wrapper = root.querySelector(".blx-table-wrapper") as HTMLElement;
    wrapper.dispatchEvent(
      new CustomEvent("blx:tableExit", { bubbles: true }),
    );

    const blocks = editor.getBlocks();
    expect(blocks.length).toBe(2);
    expect(blocks[1].type).toBe("paragraph");
  });

  it("exit with deleteRow removes the empty row and creates paragraph", () => {
    // 3 total rows: header=["A",""], body=[["B",""],["",""]]
    const table = makeTableBlock("t11b", ["A", ""], [["B", ""], ["", ""]]);
    editor = new Editor(root, { initialBlocks: [table] });

    // Row 2 is empty — simulate Enter on it
    const wrapper = root.querySelector(".blx-table-wrapper") as HTMLElement;
    wrapper.dispatchEvent(
      new CustomEvent("blx:tableExit", {
        bubbles: true,
        detail: { deleteRow: 2 },
      }),
    );

    const blocks = editor.getBlocks();
    // Table + new paragraph
    expect(blocks.length).toBe(2);
    expect(blocks[1].type).toBe("paragraph");
    // Table should have 1 body row now (row 2 deleted)
    expect((blocks[0].metadata.rows as AttributedString[][]).length).toBe(1);
    expect(root.querySelectorAll(".blx-table-row").length).toBe(2);
  });

  it("Enter on empty row exits table and focuses new paragraph", () => {
    // 2 total rows: header=["data",""], body=[["",""]]
    const table = makeTableBlock("t11c", ["data", ""], [["", ""]]);
    editor = new Editor(root, { initialBlocks: [table] });

    const cell = root.querySelector(
      '[data-row="1"][data-col="0"]',
    ) as HTMLElement;
    cell.focus();
    cell.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
    );

    const blocks = editor.getBlocks();
    expect(blocks.length).toBe(2);
    expect(blocks[0].type).toBe("table");
    // empty body row deleted, only header remains
    expect((blocks[0].metadata.rows as AttributedString[][]).length).toBe(0);
    expect(blocks[1].type).toBe("paragraph");
  });

  // ── Escape → non-text block focus ─────────────────────────

  it("enters non-text block focus on blx:tableEscape", () => {
    const table = makeTableBlock("t12", ["", ""], [["", ""]]);
    editor = new Editor(root, { initialBlocks: [table] });

    const wrapper = root.querySelector(".blx-table-wrapper") as HTMLElement;
    wrapper.dispatchEvent(
      new CustomEvent("blx:tableEscape", { bubbles: true }),
    );

    const container = root.querySelector('[data-block-id="t12"]');
    expect(container?.classList.contains("blx-block-focused")).toBe(true);
  });

  // ── Column addition ────────────────────────────────────────

  it("adds a column at the end on blx:tableAddColumn", () => {
    const block = makeTableBlock("t13", ["A", "B"], [["C", "D"]]);
    editor = new Editor(root, { initialBlocks: [block] });

    const wrapper = root.querySelector(".blx-table-wrapper") as HTMLElement;
    wrapper.dispatchEvent(
      new CustomEvent("blx:tableAddColumn", {
        bubbles: true,
        detail: { col: 2 },
      }),
    );

    const meta = editor.getBlocks()[0].metadata;
    expect((meta.header as AttributedString[]).length).toBe(3);
    expect(cellText((meta.header as AttributedString[])[0])).toBe("A");
    expect(cellText((meta.header as AttributedString[])[1])).toBe("B");
    expect(cellText((meta.rows as AttributedString[][])[0][0])).toBe("C");
    expect(cellText((meta.rows as AttributedString[][])[0][1])).toBe("D");
    // New column at index 2 is empty
    expect((meta.header as AttributedString[])[2].isEmpty()).toBe(true);
    expect((meta.rows as AttributedString[][])[0][2].isEmpty()).toBe(true);

    // DOM should reflect 3 columns
    const firstRowCells = root.querySelectorAll(
      '.blx-table-row:first-child .blx-table-cell',
    );
    expect(firstRowCells.length).toBe(3);
  });

  it("adds a column at the beginning, shifting existing cells", () => {
    const block = makeTableBlock("t14", ["A", "B"], [["C", "D"]]);
    editor = new Editor(root, { initialBlocks: [block] });

    const wrapper = root.querySelector(".blx-table-wrapper") as HTMLElement;
    wrapper.dispatchEvent(
      new CustomEvent("blx:tableAddColumn", {
        bubbles: true,
        detail: { col: 0 },
      }),
    );

    const meta = editor.getBlocks()[0].metadata;
    expect((meta.header as AttributedString[]).length).toBe(3);
    // Original col 0 shifted to col 1, col 1 shifted to col 2
    expect((meta.header as AttributedString[])[0].isEmpty()).toBe(true); // new empty column
    expect(cellText((meta.header as AttributedString[])[1])).toBe("A");
    expect(cellText((meta.header as AttributedString[])[2])).toBe("B");
    expect(cellText((meta.rows as AttributedString[][])[0][1])).toBe("C");
    expect(cellText((meta.rows as AttributedString[][])[0][2])).toBe("D");
  });

  it("adds a column in the middle via blx:tableAddColumn", () => {
    const block = makeTableBlock("t15", ["A", "B", "C"], [["", "", ""]]);
    editor = new Editor(root, { initialBlocks: [block] });

    const wrapper = root.querySelector(".blx-table-wrapper") as HTMLElement;
    wrapper.dispatchEvent(
      new CustomEvent("blx:tableAddColumn", {
        bubbles: true,
        detail: { col: 1 },
      }),
    );

    const meta = editor.getBlocks()[0].metadata;
    expect((meta.header as AttributedString[]).length).toBe(4);
    expect(cellText((meta.header as AttributedString[])[0])).toBe("A");
    expect((meta.header as AttributedString[])[1].isEmpty()).toBe(true); // new column
    expect(cellText((meta.header as AttributedString[])[2])).toBe("B");
    expect(cellText((meta.header as AttributedString[])[3])).toBe("C");
  });

  it("renders row and column pill widgets in the table", () => {
    const block = makeTableBlock("t16", ["", ""], [["", ""]]);
    editor = new Editor(root, { initialBlocks: [block] });

    // Row pill widget
    const rowWidget = root.querySelector(".blx-table-row-widget");
    expect(rowWidget).not.toBeNull();
    expect(rowWidget!.querySelectorAll(".blx-table-widget-dot").length).toBe(3);

    // Column pill widget
    const colWidget = root.querySelector(".blx-table-col-widget");
    expect(colWidget).not.toBeNull();
    expect(colWidget!.querySelectorAll(".blx-table-widget-dot").length).toBe(3);
  });

  it("renders selection overlay element", () => {
    const block = makeTableBlock("t16b", ["", ""], [["", ""]]);
    editor = new Editor(root, { initialBlocks: [block] });

    const overlay = root.querySelector(".blx-table-selection-overlay");
    expect(overlay).not.toBeNull();
  });

  // ── Arrow navigation into/out of table ──────────────────────

  it("ArrowDown from text block focuses first row of table", () => {
    const para: Block = {
      id: "p1",
      type: "paragraph",
      content: AttributedString.fromPlain("hello"),
      metadata: {},
    };
    // 3 total rows: header=["A",""], body=[["",""],["C",""]]
    const table = makeTableBlock("t17", ["A", ""], [["", ""], ["C", ""]]);
    editor = new Editor(root, { initialBlocks: [para, table] });

    // Simulate ArrowDown from paragraph (offset 1 = next block)
    editor.bus.emit("block:focus", { blockId: "p1", offset: 1 });

    // First cell of first row should have focus
    const focused = root.querySelector('[data-row="0"][data-col="0"]');
    expect(document.activeElement).toBe(focused);
    // Table should NOT have block-level focus class
    const container = root.querySelector('[data-block-id="t17"]');
    expect(container?.classList.contains("blx-block-focused")).toBe(false);
  });

  it("ArrowUp from text block focuses last row of table", () => {
    // 3 total rows: header=["A",""], body=[["",""],["C",""]]
    const table = makeTableBlock("t18", ["A", ""], [["", ""], ["C", ""]]);
    const para: Block = {
      id: "p2",
      type: "paragraph",
      content: AttributedString.fromPlain("world"),
      metadata: {},
    };
    editor = new Editor(root, { initialBlocks: [table, para] });

    // Simulate ArrowUp from paragraph (offset -1 = previous block)
    editor.bus.emit("block:focus", { blockId: "p2", offset: -1 });

    // First cell of LAST row should have focus
    const focused = root.querySelector('[data-row="2"][data-col="0"]');
    expect(document.activeElement).toBe(focused);
  });

  it("blx:tableNavigateOut down focuses next text block", () => {
    const table = makeTableBlock("t19", ["X", ""], [["", ""]]);
    const para: Block = {
      id: "p3",
      type: "paragraph",
      content: AttributedString.fromPlain("below"),
      metadata: {},
    };
    editor = new Editor(root, { initialBlocks: [table, para] });

    const wrapper = root.querySelector(".blx-table-wrapper") as HTMLElement;
    wrapper.dispatchEvent(
      new CustomEvent("blx:tableNavigateOut", {
        bubbles: true,
        detail: { direction: "down" },
      }),
    );

    // Paragraph below should be focused
    const paraEl = root.querySelector('[data-block-id="p3"] [contenteditable]');
    expect(document.activeElement).toBe(paraEl);
  });

  it("blx:tableNavigateOut up focuses previous text block", () => {
    const para: Block = {
      id: "p4",
      type: "paragraph",
      content: AttributedString.fromPlain("above"),
      metadata: {},
    };
    const table = makeTableBlock("t20", ["Y", ""], [["", ""]]);
    editor = new Editor(root, { initialBlocks: [para, table] });

    const wrapper = root.querySelector(".blx-table-wrapper") as HTMLElement;
    wrapper.dispatchEvent(
      new CustomEvent("blx:tableNavigateOut", {
        bubbles: true,
        detail: { direction: "up" },
      }),
    );

    // Paragraph above should be focused
    const paraEl = root.querySelector('[data-block-id="p4"] [contenteditable]');
    expect(document.activeElement).toBe(paraEl);
  });

  // ── Rectangular cell selection ──────────────────────────────

  describe("rectangular cell selection", () => {
    function getCell(row: number, col: number): HTMLElement {
      return root.querySelector(
        `[data-row="${row}"][data-col="${col}"]`,
      ) as HTMLElement;
    }

    function simulateDrag(
      fromRow: number,
      fromCol: number,
      toRow: number,
      toCol: number,
    ) {
      const from = getCell(fromRow, fromCol);
      const to = getCell(toRow, toCol);
      from.dispatchEvent(
        new MouseEvent("mousedown", { button: 0, bubbles: true }),
      );
      to.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
      to.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
    }

    function hasSelectionOverlay(): boolean {
      const overlay = root.querySelector(".blx-table-selection-overlay") as HTMLElement;
      return overlay?.style.display === "block";
    }

    it("mousedown in single cell does not create selection", () => {
      const table = makeTableBlock("tsel1", ["A", "", ""], [["", "", ""], ["", "", ""]]);
      editor = new Editor(root, { initialBlocks: [table] });

      const cell = getCell(0, 0);
      cell.dispatchEvent(
        new MouseEvent("mousedown", { button: 0, bubbles: true }),
      );
      cell.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));

      expect(hasSelectionOverlay()).toBe(false);
    });

    it("dragging from one cell to another shows selection overlay", () => {
      const table = makeTableBlock("tsel2", ["", "", ""], [["", "", ""], ["", "", ""]]);
      editor = new Editor(root, { initialBlocks: [table] });

      simulateDrag(0, 0, 1, 1);

      expect(hasSelectionOverlay()).toBe(true);
    });

    it("dragging bottom-right to top-left also shows overlay", () => {
      const table = makeTableBlock("tsel3", ["", "", ""], [["", "", ""], ["", "", ""]]);
      editor = new Editor(root, { initialBlocks: [table] });

      simulateDrag(2, 2, 0, 0);

      expect(hasSelectionOverlay()).toBe(true);
    });

    it("Backspace clears contents of all selected cells", () => {
      const table = makeTableBlock("tsel4", ["A", "B"], [["C", "D"]]);
      editor = new Editor(root, { initialBlocks: [table] });

      // Select all 4 cells
      simulateDrag(0, 0, 1, 1);

      // Press Backspace
      const wrapper = root.querySelector(".blx-table-wrapper") as HTMLElement;
      wrapper.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Backspace", bubbles: true }),
      );

      // All cells should be empty
      const meta = editor.getBlocks()[0].metadata;
      expect((meta.header as AttributedString[])[0].isEmpty()).toBe(true);
      expect((meta.header as AttributedString[])[1].isEmpty()).toBe(true);
      expect((meta.rows as AttributedString[][])[0][0].isEmpty()).toBe(true);
      expect((meta.rows as AttributedString[][])[0][1].isEmpty()).toBe(true);

      // DOM should also be empty
      expect(getCell(0, 0).textContent).toBe("");
      expect(getCell(1, 1).textContent).toBe("");
    });

    it("Delete clears contents of all selected cells", () => {
      const table = makeTableBlock("tsel5", ["X", "Y"], [["Z", "W"]]);
      editor = new Editor(root, { initialBlocks: [table] });

      simulateDrag(0, 0, 0, 1); // select first row

      const wrapper = root.querySelector(".blx-table-wrapper") as HTMLElement;
      wrapper.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Delete", bubbles: true }),
      );

      const meta = editor.getBlocks()[0].metadata;
      expect((meta.header as AttributedString[])[0].isEmpty()).toBe(true);
      expect((meta.header as AttributedString[])[1].isEmpty()).toBe(true);
      // Unselected cells unchanged
      expect(cellText((meta.rows as AttributedString[][])[0][0])).toBe("Z");
      expect(cellText((meta.rows as AttributedString[][])[0][1])).toBe("W");
    });

    it("Escape clears selection overlay", () => {
      const table = makeTableBlock("tsel6", ["", "", ""], [["", "", ""], ["", "", ""]]);
      editor = new Editor(root, { initialBlocks: [table] });

      simulateDrag(0, 0, 1, 1);
      expect(hasSelectionOverlay()).toBe(true);

      const wrapper = root.querySelector(".blx-table-wrapper") as HTMLElement;
      wrapper.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
      );

      expect(hasSelectionOverlay()).toBe(false);
    });

    it("focusing a cell clears selection overlay", () => {
      const table = makeTableBlock("tsel7", ["", "", ""], [["", "", ""], ["", "", ""]]);
      editor = new Editor(root, { initialBlocks: [table] });

      simulateDrag(0, 0, 2, 2);
      expect(hasSelectionOverlay()).toBe(true);

      // Focus a cell directly (simulates Tab navigation or programmatic focus)
      getCell(1, 1).focus();
      expect(hasSelectionOverlay()).toBe(false);
    });

    it("selection only affects cells within the rectangle", () => {
      const table = makeTableBlock("tsel8",
        ["A", "B", "C"],
        [["D", "E", "F"], ["G", "H", "I"]],
      );
      editor = new Editor(root, { initialBlocks: [table] });

      // Select only the middle column, rows 0-1
      simulateDrag(0, 1, 1, 1);

      // Backspace should only clear B and E
      const wrapper = root.querySelector(".blx-table-wrapper") as HTMLElement;
      wrapper.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Backspace", bubbles: true }),
      );

      const meta = editor.getBlocks()[0].metadata;
      expect((meta.header as AttributedString[])[1].isEmpty()).toBe(true); // cleared
      expect((meta.rows as AttributedString[][])[0][1].isEmpty()).toBe(true); // cleared
      expect(cellText((meta.header as AttributedString[])[0])).toBe("A"); // untouched
      expect(cellText((meta.rows as AttributedString[][])[1][2])).toBe("I"); // untouched
    });
  });

  // ── New table operations ──────────────────────────────────

  describe("new table operations", () => {
    function getCell(row: number, col: number): HTMLElement {
      return root.querySelector(
        `[data-row="${row}"][data-col="${col}"]`,
      ) as HTMLElement;
    }

    it("inserts a row above via blx:tableInsertRowAbove", () => {
      // 2 total rows: header=["A",""], body=[["B",""]]
      const block = makeTableBlock("top1", ["A", ""], [["B", ""]]);
      editor = new Editor(root, { initialBlocks: [block] });

      const wrapper = root.querySelector(".blx-table-wrapper") as HTMLElement;
      wrapper.dispatchEvent(
        new CustomEvent("blx:tableInsertRowAbove", {
          bubbles: true,
          detail: { row: 0 },
        }),
      );

      const meta = editor.getBlocks()[0].metadata;
      // 3 total rows: header (new empty) + 2 body rows
      expect((meta.rows as AttributedString[][]).length).toBe(2);
      // Header is now empty (new row pushed to position 0)
      expect((meta.header as AttributedString[])[0].isEmpty()).toBe(true);
      // "A" shifted to body[0], "B" shifted to body[1]
      expect(cellText((meta.rows as AttributedString[][])[0][0])).toBe("A");
      expect(cellText((meta.rows as AttributedString[][])[1][0])).toBe("B");
    });

    it("duplicates row(s) via blx:tableDuplicateRow", () => {
      // 2 total rows: header=["A","B"], body=[["C",""]]
      const block = makeTableBlock("dup1", ["A", "B"], [["C", ""]]);
      editor = new Editor(root, { initialBlocks: [block] });

      const wrapper = root.querySelector(".blx-table-wrapper") as HTMLElement;
      wrapper.dispatchEvent(
        new CustomEvent("blx:tableDuplicateRow", {
          bubbles: true,
          detail: { startRow: 0, endRow: 0 },
        }),
      );

      const meta = editor.getBlocks()[0].metadata;
      // 3 total rows: header + 2 body (1 duplicate + original body)
      expect((meta.rows as AttributedString[][]).length).toBe(2);
      expect(cellText((meta.header as AttributedString[])[0])).toBe("A");
      expect(cellText((meta.header as AttributedString[])[1])).toBe("B");
      // body[0] is duplicated from header
      expect(cellText((meta.rows as AttributedString[][])[0][0])).toBe("A");
      expect(cellText((meta.rows as AttributedString[][])[0][1])).toBe("B");
      // body[1] is original body (shifted down)
      expect(cellText((meta.rows as AttributedString[][])[1][0])).toBe("C");
    });

    it("clears row contents via blx:tableClearRow", () => {
      const block = makeTableBlock("clr1", ["A", "B"], [["C", "D"]]);
      editor = new Editor(root, { initialBlocks: [block] });

      const wrapper = root.querySelector(".blx-table-wrapper") as HTMLElement;
      wrapper.dispatchEvent(
        new CustomEvent("blx:tableClearRow", {
          bubbles: true,
          detail: { startRow: 0, endRow: 0 },
        }),
      );

      const meta = editor.getBlocks()[0].metadata;
      expect((meta.header as AttributedString[])[0].isEmpty()).toBe(true);
      expect((meta.header as AttributedString[])[1].isEmpty()).toBe(true);
      expect(cellText((meta.rows as AttributedString[][])[0][0])).toBe("C"); // untouched
      expect(cellText((meta.rows as AttributedString[][])[0][1])).toBe("D"); // untouched
    });

    it("duplicates column(s) via blx:tableDuplicateColumn", () => {
      const block = makeTableBlock("dupc1", ["A", "B"], [["C", "D"]]);
      editor = new Editor(root, { initialBlocks: [block] });

      const wrapper = root.querySelector(".blx-table-wrapper") as HTMLElement;
      wrapper.dispatchEvent(
        new CustomEvent("blx:tableDuplicateColumn", {
          bubbles: true,
          detail: { startCol: 0, endCol: 0 },
        }),
      );

      const meta = editor.getBlocks()[0].metadata;
      expect((meta.header as AttributedString[]).length).toBe(3);
      expect(cellText((meta.header as AttributedString[])[0])).toBe("A");
      expect(cellText((meta.header as AttributedString[])[1])).toBe("A"); // duplicated
      expect(cellText((meta.header as AttributedString[])[2])).toBe("B"); // shifted right
      expect(cellText((meta.rows as AttributedString[][])[0][0])).toBe("C");
      expect(cellText((meta.rows as AttributedString[][])[0][1])).toBe("C"); // duplicated
      expect(cellText((meta.rows as AttributedString[][])[0][2])).toBe("D"); // shifted right
    });

    it("clears column contents via blx:tableClearColumn", () => {
      const block = makeTableBlock("clrc1", ["A", "B"], [["C", "D"]]);
      editor = new Editor(root, { initialBlocks: [block] });

      const wrapper = root.querySelector(".blx-table-wrapper") as HTMLElement;
      wrapper.dispatchEvent(
        new CustomEvent("blx:tableClearColumn", {
          bubbles: true,
          detail: { startCol: 1, endCol: 1 },
        }),
      );

      const meta = editor.getBlocks()[0].metadata;
      expect(cellText((meta.header as AttributedString[])[0])).toBe("A"); // untouched
      expect((meta.header as AttributedString[])[1].isEmpty()).toBe(true); // cleared
      expect(cellText((meta.rows as AttributedString[][])[0][0])).toBe("C"); // untouched
      expect((meta.rows as AttributedString[][])[0][1].isEmpty()).toBe(true); // cleared
    });
  });

  describe("Table creation and format unification", () => {
    it("creates a table via changeBlockType with correct Format A metadata", () => {
      const para: Block = {
        id: "p1",
        type: "paragraph",
        content: AttributedString.empty(),
        metadata: {},
      };
      editor = new Editor(root, { initialBlocks: [para] });

      editor.changeBlockType("p1", "table");

      const blocks = editor.getBlocks();
      expect(blocks[0].type).toBe("table");

      const meta = blocks[0].metadata;
      // Should have Format A structure
      expect(Array.isArray(meta.header)).toBe(true);
      expect(Array.isArray(meta.rows)).toBe(true);
      // Default is 3 columns, 1 body row
      expect((meta.header as AttributedString[]).length).toBe(3);
      expect((meta.rows as AttributedString[][]).length).toBe(1);
      expect((meta.rows as AttributedString[][])[0].length).toBe(3);
      // All cells should be empty AttributedStrings
      for (const cell of meta.header as AttributedString[]) {
        expect(cell.isEmpty()).toBe(true);
      }
    });

    it("renders table DOM correctly after changeBlockType", () => {
      const para: Block = {
        id: "p1",
        type: "paragraph",
        content: AttributedString.empty(),
        metadata: {},
      };
      editor = new Editor(root, { initialBlocks: [para] });

      editor.changeBlockType("p1", "table");

      const wrapper = root.querySelector(".blx-table-wrapper");
      expect(wrapper).not.toBeNull();
      const cells = root.querySelectorAll(".blx-table-cell");
      // 3 cols * 2 rows (header + 1 body) = 6 cells
      expect(cells.length).toBe(6);
    });

    it("deserializes Format B metadata and renders correctly", () => {
      // Simulate a legacy Format B block
      const legacyBlock: Block = {
        id: "legacy",
        type: "table",
        content: AttributedString.empty(),
        metadata: {
          rows: 3,
          columns: 2,
          cells: { "0,0": "Name", "0,1": "Value", "1,0": "A", "1,1": "1", "2,0": "B", "2,1": "2" },
        },
      };

      // Import the plugin to deserialize

      const deserialized = tablePlugin.deserializeMetadata(legacyBlock.metadata);

      // Should convert to Format A
      expect(Array.isArray(deserialized.header)).toBe(true);
      expect(deserialized.header.length).toBe(2);
      expect(cellText(deserialized.header[0])).toBe("Name");
      expect(cellText(deserialized.header[1])).toBe("Value");
      expect(deserialized.rows.length).toBe(2); // 3 total - 1 header = 2 body
      expect(cellText(deserialized.rows[0][0])).toBe("A");
      expect(cellText(deserialized.rows[1][1])).toBe("2");
    });

    it("deserializes Format A (Span[][]) metadata correctly", () => {

      const raw = {
        header: [
          [{ text: "Col1", attributes: {} }],
          [{ text: "Col2", attributes: { bold: true } }],
        ],
        rows: [
          [
            [{ text: "A", attributes: {} }],
            [{ text: "B", attributes: { italic: true } }],
          ],
        ],
        columnAlignments: ["left", "center"],
      };

      const deserialized = tablePlugin.deserializeMetadata(raw);
      expect(cellText(deserialized.header[0])).toBe("Col1");
      expect(cellText(deserialized.header[1])).toBe("Col2");
      expect(deserialized.header[1].spans[0].attributes.bold).toBe(true);
      expect(cellText(deserialized.rows[0][1])).toBe("B");
      expect(deserialized.rows[0][1].spans[0].attributes.italic).toBe(true);
      expect(deserialized.columnAlignments).toEqual(["left", "center"]);
    });

    it("round-trips through serialize/deserialize", () => {

      const original = tablePlugin.defaultMetadata();
      // Put some content in
      original.header[0] = AttributedString.fromPlain("Hello");
      original.rows[0][1] = AttributedString.fromSpans([
        { text: "bold", attributes: { bold: true } },
      ]);

      const serialized = tablePlugin.serializeMetadata(original);
      const deserialized = tablePlugin.deserializeMetadata(serialized);

      expect(cellText(deserialized.header[0])).toBe("Hello");
      expect(cellText(deserialized.rows[0][1])).toBe("bold");
      expect(deserialized.rows[0][1].spans[0].attributes.bold).toBe(true);
    });
  });
});
