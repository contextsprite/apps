import { describe, it, expect } from "vitest";
import { tablePlugin } from "../../lib/plugins/table";
import { AttributedString } from "../../lib/attributed-string";
import type { TableMetadata } from "../../lib/plugins/table";

/** Helper to build Format A metadata inline */
function makeMeta(
  header: string[],
  bodyRows: string[][] = [],
): TableMetadata {
  return {
    header: header.map((t) => (t ? AttributedString.fromPlain(t) : AttributedString.empty())),
    rows: bodyRows.map((row) =>
      row.map((t) => (t ? AttributedString.fromPlain(t) : AttributedString.empty())),
    ),
  };
}

function cellText(cell: AttributedString): string {
  return cell.spans.map((s) => s.text).join("");
}

describe("tablePlugin", () => {
  it("has correct type and label", () => {
    expect(tablePlugin.type).toBe("table");
    expect(tablePlugin.label).toBe("Table");
    expect(tablePlugin.hasTextContent).toBe(false);
  });

  it("defaultMetadata returns header(3) + 1 body row(3)", () => {
    const meta = tablePlugin.defaultMetadata();
    expect(meta.header.length).toBe(3);
    expect(meta.rows.length).toBe(1);
    expect(meta.rows[0].length).toBe(3);
    for (const c of meta.header) expect(c.isEmpty()).toBe(true);
    for (const c of meta.rows[0]) expect(c.isEmpty()).toBe(true);
  });

  it("convertibleTo returns empty array", () => {
    expect(tablePlugin.convertibleTo!()).toEqual([]);
  });

  it("render returns null (no contenteditable)", () => {
    const container = document.createElement("div");
    const ce = tablePlugin.render(
      container,
      AttributedString.empty(),
      tablePlugin.defaultMetadata(),
    );
    expect(ce).toBeNull();
  });

  it("renders correct number of rows and columns", () => {
    const container = document.createElement("div");
    // 3 total rows (header + 2 body), 4 cols
    const meta = makeMeta(["", "", "", ""], [["", "", "", ""], ["", "", "", ""]]);
    tablePlugin.render(container, AttributedString.empty(), meta);

    const rows = container.querySelectorAll(".blx-table-row");
    expect(rows.length).toBe(3);

    const cells = container.querySelectorAll(".blx-table-cell");
    expect(cells.length).toBe(12); // 3 * 4
  });

  it("renders cell content from metadata", () => {
    const container = document.createElement("div");
    const meta = makeMeta(["Header A", "Header B"], [["Data 1", ""]]);
    tablePlugin.render(container, AttributedString.empty(), meta);

    const cell00 = container.querySelector('[data-row="0"][data-col="0"]');
    expect(cell00?.textContent).toBe("Header A");

    const cell01 = container.querySelector('[data-row="0"][data-col="1"]');
    expect(cell01?.textContent).toBe("Header B");

    const cell10 = container.querySelector('[data-row="1"][data-col="0"]');
    expect(cell10?.textContent).toBe("Data 1");

    const cell11 = container.querySelector('[data-row="1"][data-col="1"]');
    expect(cell11?.textContent).toBe("");
  });

  it("renders wrapper with contenteditable=false", () => {
    const container = document.createElement("div");
    tablePlugin.render(container, AttributedString.empty(), tablePlugin.defaultMetadata());

    const wrapper = container.querySelector(".blx-table-wrapper");
    expect(wrapper).not.toBeNull();
    expect(wrapper!.getAttribute("contenteditable")).toBe("false");
  });

  it("renders cells with contenteditable=true", () => {
    const container = document.createElement("div");
    tablePlugin.render(container, AttributedString.empty(), tablePlugin.defaultMetadata());

    const cells = container.querySelectorAll(".blx-table-cell");
    cells.forEach((cell) => {
      expect(cell.getAttribute("contenteditable")).toBe("true");
    });
  });

  it("renders correct data-row and data-col attributes", () => {
    const container = document.createElement("div");
    // 2 total rows (header + 1 body), 3 cols
    const meta = makeMeta(["", "", ""], [["", "", ""]]);
    tablePlugin.render(container, AttributedString.empty(), meta);

    for (let r = 0; r < 2; r++) {
      for (let c = 0; c < 3; c++) {
        const cell = container.querySelector(
          `[data-row="${r}"][data-col="${c}"]`,
        );
        expect(cell).not.toBeNull();
      }
    }
  });

  it("dispatches blx:tableCellEdit event on input", () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const meta = makeMeta(["", ""], [["", ""]]);
    tablePlugin.render(container, AttributedString.empty(), meta);

    const cell = container.querySelector('[data-row="0"][data-col="1"]') as HTMLElement;
    expect(cell).not.toBeNull();

    let detail: any = null;
    container.addEventListener("blx:tableCellEdit", ((e: CustomEvent) => {
      detail = e.detail;
    }) as EventListener);

    cell.textContent = "Hello";
    cell.dispatchEvent(new Event("input", { bubbles: true }));
    expect(detail).toEqual({ row: 0, col: 1, value: "Hello" });

    container.remove();
  });

  it("dispatches blx:tableCreateRowBelow event on Tab in last cell", () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    // 1 total row (header only), 2 cols
    const meta = makeMeta(["", ""], []);
    tablePlugin.render(container, AttributedString.empty(), meta);

    const lastCell = container.querySelector('[data-row="0"][data-col="1"]') as HTMLElement;
    expect(lastCell).not.toBeNull();

    let detail: any = null;
    container.addEventListener("blx:tableCreateRowBelow", ((e: CustomEvent) => {
      detail = e.detail;
    }) as EventListener);

    lastCell.focus();
    lastCell.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true }));
    expect(detail).toEqual({ row: 0 });

    container.remove();
  });

  it("Enter on non-last row does not dispatch createRowBelow", () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    // 3 total rows (header + 2 body), 2 cols
    const meta = makeMeta(["A", ""], [["", ""], ["", ""]]);
    tablePlugin.render(container, AttributedString.empty(), meta);

    const cell = container.querySelector('[data-row="0"][data-col="0"]') as HTMLElement;

    let createRowFired = false;
    container.addEventListener("blx:tableCreateRowBelow", () => {
      createRowFired = true;
    });

    cell.focus();
    cell.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    expect(createRowFired).toBe(false);

    container.remove();
  });

  it("dispatches blx:tableCreateRowBelow on Shift+Enter", () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    // 3 total rows, 2 cols
    const meta = makeMeta(["", ""], [["", ""], ["", ""]]);
    tablePlugin.render(container, AttributedString.empty(), meta);

    const cell = container.querySelector('[data-row="0"][data-col="0"]') as HTMLElement;

    let detail: any = null;
    container.addEventListener("blx:tableCreateRowBelow", ((e: CustomEvent) => {
      detail = e.detail;
    }) as EventListener);

    cell.focus();
    cell.dispatchEvent(new KeyboardEvent("keydown", {
      key: "Enter", shiftKey: true, bubbles: true,
    }));
    expect(detail).toEqual({ row: 0 });

    container.remove();
  });

  it("dispatches blx:tableNavigateOut on ArrowUp from first row", () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const meta = makeMeta(["", ""], [["", ""]]);
    tablePlugin.render(container, AttributedString.empty(), meta);

    const cell = container.querySelector('[data-row="0"][data-col="0"]') as HTMLElement;
    expect(cell).not.toBeNull();

    let detail: any = null;
    container.addEventListener("blx:tableNavigateOut", ((e: CustomEvent) => {
      detail = e.detail;
    }) as EventListener);

    cell.focus();
    cell.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true }));
    expect(detail).toEqual({ direction: "up" });

    container.remove();
  });

  it("dispatches blx:tableNavigateOut on ArrowDown from last row", () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const meta = makeMeta(["", ""], [["", ""]]);
    tablePlugin.render(container, AttributedString.empty(), meta);

    const cell = container.querySelector('[data-row="1"][data-col="0"]') as HTMLElement;
    expect(cell).not.toBeNull();

    let detail: any = null;
    container.addEventListener("blx:tableNavigateOut", ((e: CustomEvent) => {
      detail = e.detail;
    }) as EventListener);

    cell.focus();
    cell.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    expect(detail).toEqual({ direction: "down" });

    container.remove();
  });

  it("dispatches blx:tableEscape on Escape key", () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const meta = makeMeta([""], []);
    tablePlugin.render(container, AttributedString.empty(), meta);

    const cell = container.querySelector('[data-row="0"][data-col="0"]') as HTMLElement;

    let escaped = false;
    container.addEventListener("blx:tableEscape", () => {
      escaped = true;
    });

    cell.focus();
    cell.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(escaped).toBe(true);

    container.remove();
  });

  // ── Serialization ─────────────────────────────────────────

  it("serializes metadata correctly", () => {
    const meta = makeMeta(["A", ""], [["", "B"], ["", ""]]);
    const serialized = tablePlugin.serializeMetadata!(meta);
    // Header[0] should have spans for "A", header[1] should be empty
    expect((serialized as any).header[0]).toEqual([{ text: "A", attributes: {} }]);
    expect((serialized as any).header[1]).toEqual([]);
    // rows[0][1] should have spans for "B"
    expect((serialized as any).rows[0][1]).toEqual([{ text: "B", attributes: {} }]);
    // rows[0][0] should be empty
    expect((serialized as any).rows[0][0]).toEqual([]);
  });

  it("deserializes Format B metadata correctly (backward compat)", () => {
    const raw = { rows: 4, columns: 3, cells: { "0,0": "Test" } };
    const meta = tablePlugin.deserializeMetadata!(raw);
    // header has 3 columns
    expect(meta.header.length).toBe(3);
    // header[0] should contain "Test"
    expect(cellText(meta.header[0])).toBe("Test");
    // body has 3 rows (rows 1-3 from original 4-row table)
    expect(meta.rows.length).toBe(3);
    // All body cells should be empty
    for (const row of meta.rows) {
      for (const cell of row) {
        expect(cell.isEmpty()).toBe(true);
      }
    }
  });

  it("deserializes Format A with defaults for empty data", () => {
    const meta = tablePlugin.deserializeMetadata!({});
    // No header → should get 1 empty column
    expect(meta.header.length).toBe(1);
    expect(meta.header[0].isEmpty()).toBe(true);
    expect(meta.rows.length).toBe(0);
  });

  it("deserializes Format B with non-string cell values", () => {
    const meta = tablePlugin.deserializeMetadata!({
      rows: 2,
      columns: 2,
      cells: { "0,0": 42, "0,1": "valid" } as any,
    });
    // header[0] should be empty (42 is not a string)
    expect(meta.header[0].isEmpty()).toBe(true);
    // header[1] should contain "valid"
    expect(cellText(meta.header[1])).toBe("valid");
  });

  it("deserializes Format A with AttributedString instances (in-memory editor state)", () => {
    const meta = tablePlugin.deserializeMetadata!({
      header: [AttributedString.fromPlain("H1"), AttributedString.fromPlain("H2")],
      rows: [[AttributedString.fromPlain("Cell"), AttributedString.empty()]],
    });
    expect(cellText(meta.header[0])).toBe("H1");
    expect(cellText(meta.header[1])).toBe("H2");
    expect(cellText(meta.rows[0][0])).toBe("Cell");
    expect(meta.rows[0][1].isEmpty()).toBe(true);
  });

  it("render does not crash with Format B metadata (regression)", () => {
    const container = document.createElement("div");
    const formatB = { rows: 3, columns: 2, cells: { "0,0": "Name", "0,1": "Value", "1,0": "A", "1,1": "B" } };
    expect(() =>
      tablePlugin.render(container, AttributedString.empty(), formatB as any),
    ).not.toThrow();
    expect(container.querySelectorAll(".blx-table-cell").length).toBe(6); // 3 rows × 2 cols
    expect(container.querySelector('[data-row="0"][data-col="0"]')?.textContent).toBe("Name");
  });

  it("render does not crash with Format A span-array metadata (Automerge-loaded)", () => {
    const container = document.createElement("div");
    const formatASpans = {
      header: [[{ text: "Col1", attributes: {} }], [{ text: "Col2", attributes: {} }]],
      rows: [[[{ text: "R1C1", attributes: {} }], [{ text: "R1C2", attributes: {} }]]],
    };
    expect(() =>
      tablePlugin.render(container, AttributedString.empty(), formatASpans as any),
    ).not.toThrow();
    expect(container.querySelector('[data-row="0"][data-col="0"]')?.textContent).toBe("Col1");
    expect(container.querySelector('[data-row="1"][data-col="0"]')?.textContent).toBe("R1C1");
  });

  it("render preserves content with Format A AttributedString metadata (in-memory)", () => {
    const container = document.createElement("div");
    const meta = makeMeta(["Header"], [["Body"]]);
    tablePlugin.render(container, AttributedString.empty(), meta);
    expect(container.querySelector('[data-row="0"][data-col="0"]')?.textContent).toBe("Header");
    expect(container.querySelector('[data-row="1"][data-col="0"]')?.textContent).toBe("Body");
  });

  // ── Row / column pill widgets ─────────────────────────

  it("renders row and column pill widgets", () => {
    const container = document.createElement("div");
    tablePlugin.render(container, AttributedString.empty(), tablePlugin.defaultMetadata());

    const rowWidget = container.querySelector(".blx-table-row-widget");
    expect(rowWidget).not.toBeNull();
    expect(rowWidget!.querySelectorAll(".blx-table-widget-dot").length).toBe(3);

    const colWidget = container.querySelector(".blx-table-col-widget");
    expect(colWidget).not.toBeNull();
    expect(colWidget!.querySelectorAll(".blx-table-widget-dot").length).toBe(3);
  });

  it("renders table inside inner scroll container", () => {
    const container = document.createElement("div");
    tablePlugin.render(container, AttributedString.empty(), tablePlugin.defaultMetadata());

    const inner = container.querySelector(".blx-table-inner");
    expect(inner).not.toBeNull();
    expect(inner!.querySelector(".blx-table")).not.toBeNull();
  });

  it("renders selection overlay inside inner container", () => {
    const container = document.createElement("div");
    tablePlugin.render(container, AttributedString.empty(), tablePlugin.defaultMetadata());

    const overlay = container.querySelector(".blx-table-selection-overlay");
    expect(overlay).not.toBeNull();
  });

  it("renders focus handles inside inner container", () => {
    const container = document.createElement("div");
    tablePlugin.render(container, AttributedString.empty(), tablePlugin.defaultMetadata());

    const handles = container.querySelectorAll(".blx-table-focus-handle");
    expect(handles.length).toBe(8); // 4 edges + 4 corners
  });

  it("row widget has correct title", () => {
    const container = document.createElement("div");
    tablePlugin.render(container, AttributedString.empty(), tablePlugin.defaultMetadata());

    const rowWidget = container.querySelector(".blx-table-row-widget") as HTMLElement;
    expect(rowWidget).not.toBeNull();
    expect(rowWidget.title).toBe("Select row");
  });

  it("column widget has correct title", () => {
    const container = document.createElement("div");
    tablePlugin.render(container, AttributedString.empty(), tablePlugin.defaultMetadata());

    const colWidget = container.querySelector(".blx-table-col-widget") as HTMLElement;
    expect(colWidget).not.toBeNull();
    expect(colWidget.title).toBe("Select column");
  });

  it("dispatches blx:tableAddColumn on Ctrl+Shift+ArrowRight", () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    // 2 total rows, 3 cols
    const meta = makeMeta(["", "", ""], [["", "", ""]]);
    tablePlugin.render(container, AttributedString.empty(), meta);

    const cell = container.querySelector('[data-row="0"][data-col="1"]') as HTMLElement;

    let detail: any = null;
    container.addEventListener("blx:tableAddColumn", ((e: CustomEvent) => {
      detail = e.detail;
    }) as EventListener);

    cell.focus();
    cell.dispatchEvent(new KeyboardEvent("keydown", {
      key: "ArrowRight", ctrlKey: true, shiftKey: true, bubbles: true,
    }));
    expect(detail).toEqual({ col: 2 }); // current col (1) + 1

    container.remove();
  });

  it("dispatches blx:tableAddColumn on Ctrl+Shift+ArrowLeft", () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const meta = makeMeta(["", "", ""], [["", "", ""]]);
    tablePlugin.render(container, AttributedString.empty(), meta);

    const cell = container.querySelector('[data-row="0"][data-col="1"]') as HTMLElement;

    let detail: any = null;
    container.addEventListener("blx:tableAddColumn", ((e: CustomEvent) => {
      detail = e.detail;
    }) as EventListener);

    cell.focus();
    cell.dispatchEvent(new KeyboardEvent("keydown", {
      key: "ArrowLeft", ctrlKey: true, shiftKey: true, bubbles: true,
    }));
    expect(detail).toEqual({ col: 1 }); // current col

    container.remove();
  });

  // ── Re-render clears container ────────────────────────────

  it("clears container on re-render", () => {
    const container = document.createElement("div");
    const meta = makeMeta(["", ""], [["", ""]]);

    tablePlugin.render(container, AttributedString.empty(), meta);
    expect(container.querySelectorAll(".blx-table-cell").length).toBe(4);

    // Re-render with different dimensions
    const meta2 = makeMeta(["", "", ""], [["", "", ""], ["", "", ""]]);
    tablePlugin.render(container, AttributedString.empty(), meta2);
    expect(container.querySelectorAll(".blx-table-cell").length).toBe(9);
  });

  // ── Rectangular cell selection ─────────────────────────────

  it("mousedown + mouseover to different cell shows selection overlay", () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const meta = makeMeta(["", "", ""], [["", "", ""], ["", "", ""]]);
    tablePlugin.render(container, AttributedString.empty(), meta);

    const from = container.querySelector('[data-row="0"][data-col="0"]') as HTMLElement;
    const to = container.querySelector('[data-row="1"][data-col="1"]') as HTMLElement;

    from.dispatchEvent(new MouseEvent("mousedown", { button: 0, bubbles: true }));
    to.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));

    const overlay = container.querySelector(".blx-table-selection-overlay") as HTMLElement;
    expect(overlay).not.toBeNull();
    // Overlay should be visible (display !== "none")
    expect(overlay.style.display).toBe("block");

    container.remove();
  });

  it("mousedown without crossing cell boundary does not show overlay", () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const meta = makeMeta(["", ""], [["", ""]]);
    tablePlugin.render(container, AttributedString.empty(), meta);

    const cell = container.querySelector('[data-row="0"][data-col="0"]') as HTMLElement;
    cell.dispatchEvent(new MouseEvent("mousedown", { button: 0, bubbles: true }));
    // Mouse stays in same cell — no mouseover to another cell
    cell.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));

    const overlay = container.querySelector(".blx-table-selection-overlay") as HTMLElement;
    expect(overlay.style.display).not.toBe("block");

    container.remove();
  });

  it("dispatches blx:tableBulkClear on Backspace with multi-cell selection", () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const meta = makeMeta(["A", "B"], [["C", "D"]]);
    tablePlugin.render(container, AttributedString.empty(), meta);

    const from = container.querySelector('[data-row="0"][data-col="0"]') as HTMLElement;
    const to = container.querySelector('[data-row="1"][data-col="1"]') as HTMLElement;

    // Create selection
    from.dispatchEvent(new MouseEvent("mousedown", { button: 0, bubbles: true }));
    to.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
    to.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));

    let detail: any = null;
    container.addEventListener("blx:tableBulkClear", ((e: CustomEvent) => {
      detail = e.detail;
    }) as EventListener);

    // Dispatch Backspace on the wrapper
    const wrapper = container.querySelector(".blx-table-wrapper") as HTMLElement;
    wrapper.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Backspace", bubbles: true }),
    );

    expect(detail).not.toBeNull();
    expect(detail.keys).toEqual(["0,0", "0,1", "1,0", "1,1"]);

    // DOM should be cleared
    expect(from.textContent).toBe("");
    expect(to.textContent).toBe("");

    container.remove();
  });
});
