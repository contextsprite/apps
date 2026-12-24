import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { extractBlocksFromHtml, copyBlocksToClipboard } from "@/clipboard";
import { AttributedString } from "@/attributed-string";
import type { Block } from "@/types";

/** Read text from a Blob (works in jsdom where Blob.text() may not exist) */
async function readBlobText(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = reject;
    reader.readAsText(blob);
  });
}

describe("extractBlocksFromHtml", () => {
  it("returns null for plain HTML without BLX marker", () => {
    expect(extractBlocksFromHtml("<p>Hello</p>")).toBeNull();
  });

  it("returns null for empty string", () => {
    expect(extractBlocksFromHtml("")).toBeNull();
  });

  it("extracts blocks from valid BLX HTML marker", () => {
    const blocks = [
      {
        id: "b1",
        type: "paragraph",
        content: { spans: [{ text: "Hello", attributes: {} }] },
        metadata: {},
      },
    ];
    const html = `<!--blx-blocks:${JSON.stringify(blocks)}:blx-blocks-->`;
    const result = extractBlocksFromHtml(html);
    expect(result).toEqual(blocks);
  });

  it("extracts multiple blocks", () => {
    const blocks = [
      {
        id: "b1",
        type: "paragraph",
        content: { spans: [{ text: "First", attributes: {} }] },
        metadata: {},
      },
      {
        id: "b2",
        type: "heading",
        content: { spans: [{ text: "Title", attributes: {} }] },
        metadata: { level: 1 },
      },
    ];
    const html = `<!--blx-blocks:${JSON.stringify(blocks)}:blx-blocks-->`;
    const result = extractBlocksFromHtml(html);
    expect(result).toHaveLength(2);
    expect(result![0].type).toBe("paragraph");
    expect(result![1].type).toBe("heading");
  });

  it("returns null for malformed JSON in marker", () => {
    const html = "<!--blx-blocks:{invalid json:blx-blocks-->";
    expect(extractBlocksFromHtml(html)).toBeNull();
  });

  it("returns null for missing end marker", () => {
    const html = '<!--blx-blocks:[{"id":"b1"}]';
    expect(extractBlocksFromHtml(html)).toBeNull();
  });

  it("handles blocks with rich attributes", () => {
    const blocks = [
      {
        id: "b1",
        type: "paragraph",
        content: {
          spans: [
            { text: "bold", attributes: { bold: true } },
            { text: " text", attributes: {} },
          ],
        },
        metadata: {},
      },
    ];
    const html = `<!--blx-blocks:${JSON.stringify(blocks)}:blx-blocks-->`;
    const result = extractBlocksFromHtml(html);
    expect(result).toEqual(blocks);
    expect(result![0].content.spans[0].attributes.bold).toBe(true);
  });
});

describe("copyBlocksToClipboard", () => {
  let writtenItems: any[] = [];

  beforeEach(() => {
    writtenItems = [];

    globalThis.ClipboardItem = class {
      types: string[];
      items: Record<string, Blob>;
      constructor(items: Record<string, Blob>) {
        this.items = items;
        this.types = Object.keys(items);
      }
    } as any;

    Object.defineProperty(navigator, "clipboard", {
      value: {
        write: vi.fn(async (items: any[]) => {
          writtenItems = items;
        }),
        read: vi.fn().mockResolvedValue([]),
        writeText: vi.fn().mockResolvedValue(undefined),
      },
      writable: true,
      configurable: true,
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("writes both text/plain and text/html to clipboard", async () => {
    const blocks: Block[] = [
      {
        id: "b1",
        type: "paragraph",
        content: AttributedString.fromPlain("Hello world"),
        metadata: {},
      },
    ];

    await copyBlocksToClipboard(blocks);

    expect(writtenItems).toHaveLength(1);
    const clipboardItem = writtenItems[0];
    expect(clipboardItem.types).toContain("text/plain");
    expect(clipboardItem.types).toContain("text/html");
  });

  it("embeds block JSON in HTML comment", async () => {
    const blocks: Block[] = [
      {
        id: "b1",
        type: "paragraph",
        content: AttributedString.fromPlain("Test"),
        metadata: {},
      },
    ];

    await copyBlocksToClipboard(blocks);

    const clipboardItem = writtenItems[0];
    const htmlBlob = clipboardItem.items["text/html"];
    const htmlText = await readBlobText(htmlBlob);
    expect(htmlText).toContain("<!--blx-blocks:");
    expect(htmlText).toContain(":blx-blocks-->");

    // Verify round-trip
    const extracted = extractBlocksFromHtml(htmlText);
    expect(extracted).not.toBeNull();
    expect(extracted![0].type).toBe("paragraph");
  });

  it("generates markdown as plain text", async () => {
    const blocks: Block[] = [
      {
        id: "b1",
        type: "heading",
        content: AttributedString.fromPlain("Title"),
        metadata: { level: 1 },
      },
      {
        id: "b2",
        type: "paragraph",
        content: AttributedString.fromPlain("Body text"),
        metadata: {},
      },
    ];

    await copyBlocksToClipboard(blocks);

    const plainBlob = writtenItems[0].items["text/plain"];
    const plainText = await readBlobText(plainBlob);
    expect(plainText).toContain("# Title");
    expect(plainText).toContain("Body text");
  });
});
