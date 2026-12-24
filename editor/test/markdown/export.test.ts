import { describe, it, expect } from "vitest";
import { blocksToMarkdown } from "../../lib/markdown/export";
import type { BlockJSON } from "../../lib/types";

function block(
  type: string,
  text: string,
  metadata: Record<string, unknown> = {},
  spans?: BlockJSON["content"]["spans"],
): BlockJSON {
  return {
    id: "test-id",
    type,
    content: {
      spans: spans ?? [{ text, attributes: {} }],
    },
    metadata,
  };
}

describe("blocksToMarkdown", () => {
  it("converts a title block to h1", () => {
    const md = blocksToMarkdown([block("title", "My Document")]);
    expect(md).toBe("# My Document\n");
  });

  it("skips empty title block", () => {
    const md = blocksToMarkdown([
      block("title", ""),
      block("paragraph", "Some text"),
    ]);
    expect(md).toBe("Some text\n");
  });

  it("converts a paragraph", () => {
    const md = blocksToMarkdown([block("paragraph", "Hello world")]);
    expect(md).toBe("Hello world\n");
  });

  it("converts headings at various levels", () => {
    const md = blocksToMarkdown([
      block("heading", "Title", { level: 1 }),
      block("heading", "Subtitle", { level: 2 }),
      block("heading", "Sub-sub", { level: 3 }),
    ]);
    expect(md).toBe("# Title\n\n## Subtitle\n\n### Sub-sub\n");
  });

  it("converts unordered list items", () => {
    const md = blocksToMarkdown([
      block("list", "Item one", { listType: "unordered" }),
      block("list", "Item two", { listType: "unordered" }),
    ]);
    expect(md).toBe("- Item one\n- Item two\n");
  });

  it("converts ordered list items with sequential numbering", () => {
    const md = blocksToMarkdown([
      block("list", "First", { listType: "ordered" }),
      block("list", "Second", { listType: "ordered" }),
      block("list", "Third", { listType: "ordered" }),
    ]);
    expect(md).toBe("1. First\n2. Second\n3. Third\n");
  });

  it("converts checklist items (legacy listType format)", () => {
    const md = blocksToMarkdown([
      block("list", "Done", { listType: "task", checked: true }),
      block("list", "Not done", { listType: "task", checked: false }),
    ]);
    expect(md).toBe("- [x] Done\n- [ ] Not done\n");
  });

  it("converts checklist block type", () => {
    const md = blocksToMarkdown([
      block("checklist", "Done", { checked: true }),
      block("checklist", "Not done", { checked: false }),
    ]);
    expect(md).toBe("- [x] Done\n- [ ] Not done\n");
  });

  it("handles checklist indentation", () => {
    const md = blocksToMarkdown([
      block("checklist", "Top", { checked: false, indentLevel: 0 }),
      block("checklist", "Nested", { checked: true, indentLevel: 1 }),
    ]);
    expect(md).toBe("- [ ] Top\n    - [x] Nested\n");
  });

  it("handles list indentation", () => {
    const md = blocksToMarkdown([
      block("list", "Top", { listType: "unordered", indent: 0 }),
      block("list", "Nested", { listType: "unordered", indent: 1 }),
      block("list", "Deep", { listType: "unordered", indent: 2 }),
    ]);
    expect(md).toBe("- Top\n    - Nested\n        - Deep\n");
  });

  it("handles list indentation with indentLevel", () => {
    const md = blocksToMarkdown([
      block("list", "Top", { ordered: false, indentLevel: 0 }),
      block("list", "Nested", { ordered: false, indentLevel: 1 }),
    ]);
    expect(md).toBe("- Top\n    - Nested\n");
  });

  it("converts ordered list with boolean ordered flag", () => {
    const md = blocksToMarkdown([
      block("list", "First", { ordered: true }),
      block("list", "Second", { ordered: true }),
      block("list", "Third", { ordered: true }),
    ]);
    expect(md).toBe("1. First\n2. Second\n3. Third\n");
  });

  it("indents nested ordered lists with 4 spaces", () => {
    const md = blocksToMarkdown([
      block("list", "Top", { ordered: true, indentLevel: 0 }),
      block("list", "Nested", { ordered: true, indentLevel: 1 }),
      block("list", "Deep", { ordered: true, indentLevel: 2 }),
    ]);
    expect(md).toBe("1. Top\n    2. Nested\n        3. Deep\n");
  });

  it("converts code blocks with language", () => {
    const md = blocksToMarkdown([
      block("code", "const x = 1;", { language: "typescript" }),
    ]);
    expect(md).toBe("```typescript\nconst x = 1;\n```\n");
  });

  it("converts code blocks without language", () => {
    const md = blocksToMarkdown([block("code", "plain code", {})]);
    expect(md).toBe("```\nplain code\n```\n");
  });

  it("converts horizontal rules", () => {
    const md = blocksToMarkdown([block("horizontal-rule", "", {})]);
    expect(md).toBe("---\n");
  });

  it("converts images", () => {
    const md = blocksToMarkdown([
      block("image", "", { src: "https://example.com/img.png", alt: "Photo" }),
    ]);
    expect(md).toBe("![Photo](https://example.com/img.png)\n");
  });

  it("converts images with caption", () => {
    const md = blocksToMarkdown([
      block("image", "", {
        src: "https://example.com/img.png",
        alt: "Photo",
        caption: "A nice photo",
      }),
    ]);
    expect(md).toBe(
      "![Photo](https://example.com/img.png)\n_A nice photo_\n",
    );
  });

  it("converts youtube embeds", () => {
    const md = blocksToMarkdown([
      block("youtube", "", { videoId: "dQw4w9WgXcQ" }),
    ]);
    expect(md).toBe(
      "[YouTube](https://youtube.com/watch?v=dQw4w9WgXcQ)\n",
    );
  });

  it("handles bold formatting", () => {
    const md = blocksToMarkdown([
      block("paragraph", "", {}, [
        { text: "normal ", attributes: {} },
        { text: "bold", attributes: { bold: true } },
        { text: " normal", attributes: {} },
      ]),
    ]);
    expect(md).toBe("normal **bold** normal\n");
  });

  it("handles italic formatting", () => {
    const md = blocksToMarkdown([
      block("paragraph", "", {}, [
        { text: "some ", attributes: {} },
        { text: "italic", attributes: { italic: true } },
      ]),
    ]);
    expect(md).toBe("some _italic_\n");
  });

  it("handles strikethrough formatting", () => {
    const md = blocksToMarkdown([
      block("paragraph", "", {}, [
        { text: "struck", attributes: { strikethrough: true } },
      ]),
    ]);
    expect(md).toBe("~~struck~~\n");
  });

  it("handles inline code", () => {
    const md = blocksToMarkdown([
      block("paragraph", "", {}, [
        { text: "run ", attributes: {} },
        { text: "npm install", attributes: { code: true } },
      ]),
    ]);
    expect(md).toBe("run `npm install`\n");
  });

  it("handles links", () => {
    const md = blocksToMarkdown([
      block("paragraph", "", {}, [
        { text: "visit ", attributes: {} },
        { text: "Google", attributes: { href: "https://google.com" } },
      ]),
    ]);
    expect(md).toBe("visit [Google](https://google.com)\n");
  });

  it("handles combined bold+italic", () => {
    const md = blocksToMarkdown([
      block("paragraph", "", {}, [
        { text: "both", attributes: { bold: true, italic: true } },
      ]),
    ]);
    expect(md).toBe("_**both**_\n");
  });

  it("resets ordered counter between non-adjacent lists", () => {
    const md = blocksToMarkdown([
      block("list", "A", { listType: "ordered" }),
      block("list", "B", { listType: "ordered" }),
      block("paragraph", "Break"),
      block("list", "C", { listType: "ordered" }),
    ]);
    expect(md).toBe("1. A\n2. B\n\nBreak\n\n1. C\n");
  });

  it("handles empty blocks", () => {
    const md = blocksToMarkdown([
      block("paragraph", ""),
    ]);
    expect(md).toBe("\n");
  });

  it("converts tables to markdown", () => {
    const md = blocksToMarkdown([
      block("table", "", {
        rows: 3,
        columns: 3,
        cells: {
          "0,0": "Name",
          "0,1": "Age",
          "0,2": "City",
          "1,0": "Alice",
          "1,1": "30",
          "1,2": "NYC",
          "2,0": "Bob",
          "2,1": "25",
          "2,2": "LA",
        },
      }),
    ]);
    expect(md).toBe(
      "| Name | Age | City |\n" +
      "| --- | --- | --- |\n" +
      "| Alice | 30 | NYC |\n" +
      "| Bob | 25 | LA |\n",
    );
  });

  it("converts tables with empty cells", () => {
    const md = blocksToMarkdown([
      block("table", "", {
        rows: 2,
        columns: 2,
        cells: { "0,0": "A" },
      }),
    ]);
    expect(md).toBe(
      "| A |  |\n" +
      "| --- | --- |\n" +
      "|  |  |\n",
    );
  });

  it("escapes pipe characters in table cells", () => {
    const md = blocksToMarkdown([
      block("table", "", {
        rows: 1,
        columns: 1,
        cells: { "0,0": "a | b" },
      }),
    ]);
    expect(md).toBe(
      "| a \\| b |\n" +
      "| --- |\n",
    );
  });

  it("converts tables with Format A (header/rows arrays of spans)", () => {
    const md = blocksToMarkdown([
      block("table", "", {
        header: [
          [{ text: "Name", attributes: {} }],
          [{ text: "Age", attributes: {} }],
        ],
        rows: [
          [
            [{ text: "Alice", attributes: {} }],
            [{ text: "30", attributes: {} }],
          ],
          [
            [{ text: "Bob", attributes: {} }],
            [{ text: "25", attributes: {} }],
          ],
        ],
      }),
    ]);
    expect(md).toBe(
      "| Name | Age |\n" +
      "| --- | --- |\n" +
      "| Alice | 30 |\n" +
      "| Bob | 25 |\n",
    );
  });

  it("converts tables with Format A and inline formatting", () => {
    const md = blocksToMarkdown([
      block("table", "", {
        header: [
          [{ text: "Header", attributes: { bold: true } }],
          [{ text: "Value", attributes: {} }],
        ],
        rows: [
          [
            [{ text: "key", attributes: { code: true } }],
            [{ text: "link", attributes: { href: "https://example.com" } }],
          ],
        ],
      }),
    ]);
    expect(md).toBe(
      "| **Header** | Value |\n" +
      "| --- | --- |\n" +
      "| `key` | [link](https://example.com) |\n",
    );
  });

  it("handles a full document", () => {
    const md = blocksToMarkdown([
      block("heading", "My Document", { level: 1 }),
      block("paragraph", "A paragraph of text."),
      block("heading", "Section", { level: 2 }),
      block("list", "Item 1", { listType: "unordered" }),
      block("list", "Item 2", { listType: "unordered" }),
      block("code", "console.log('hi');", { language: "javascript" }),
      block("horizontal-rule", "", {}),
      block("paragraph", "The end."),
    ]);
    expect(md).toBe(
      "# My Document\n\n" +
      "A paragraph of text.\n\n" +
      "## Section\n\n" +
      "- Item 1\n" +
      "- Item 2\n\n" +
      "```javascript\n" +
      "console.log('hi');\n" +
      "```\n\n" +
      "---\n\n" +
      "The end.\n",
    );
  });
});
