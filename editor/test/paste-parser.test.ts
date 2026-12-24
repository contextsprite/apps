import { describe, it, expect } from "vitest";
import { htmlToBlocks, markdownToBlocks, plainTextToBlocks } from "@/clipboard";

describe("plainTextToBlocks", () => {
  it("returns null for single-line text", () => {
    expect(plainTextToBlocks("Hello world")).toBeNull();
  });

  it("returns null for single paragraph with internal newlines", () => {
    expect(plainTextToBlocks("Hello\nworld")).toBeNull();
  });

  it("returns null for empty string", () => {
    expect(plainTextToBlocks("")).toBeNull();
  });

  it("splits on double newlines into paragraphs", () => {
    const result = plainTextToBlocks("First paragraph\n\nSecond paragraph");
    expect(result).not.toBeNull();
    expect(result).toHaveLength(2);
    expect(result![0].type).toBe("paragraph");
    expect(result![0].content.spans[0].text).toBe("First paragraph");
    expect(result![1].content.spans[0].text).toBe("Second paragraph");
  });

  it("handles triple+ newlines as paragraph break", () => {
    const result = plainTextToBlocks("Alpha\n\n\n\nBeta");
    expect(result).not.toBeNull();
    expect(result).toHaveLength(2);
    expect(result![0].content.spans[0].text).toBe("Alpha");
    expect(result![1].content.spans[0].text).toBe("Beta");
  });

  it("splits three paragraphs", () => {
    const result = plainTextToBlocks("One\n\nTwo\n\nThree");
    expect(result).not.toBeNull();
    expect(result).toHaveLength(3);
  });

  it("trims whitespace from paragraphs", () => {
    const result = plainTextToBlocks("  First  \n\n  Second  ");
    expect(result).not.toBeNull();
    expect(result![0].content.spans[0].text).toBe("First");
    expect(result![1].content.spans[0].text).toBe("Second");
  });

  it("ignores empty paragraphs", () => {
    const result = plainTextToBlocks("First\n\n\n\n\n\nSecond");
    expect(result).not.toBeNull();
    expect(result).toHaveLength(2);
  });

  it("preserves single newlines within paragraphs", () => {
    const result = plainTextToBlocks("Line one\nLine two\n\nNext paragraph");
    expect(result).not.toBeNull();
    expect(result).toHaveLength(2);
    expect(result![0].content.spans[0].text).toBe("Line one\nLine two");
  });

  it("generates unique IDs for each block", () => {
    const result = plainTextToBlocks("A\n\nB\n\nC");
    expect(result).not.toBeNull();
    const ids = result!.map((b) => b.id);
    expect(new Set(ids).size).toBe(3);
  });
});

describe("htmlToBlocks", () => {
  it("returns null for empty HTML", () => {
    expect(htmlToBlocks("")).toBeNull();
  });

  it("returns null for single paragraph (let default paste handle it)", () => {
    expect(htmlToBlocks("<p>Hello world</p>")).toBeNull();
  });

  it("returns null for plain text fragment", () => {
    expect(htmlToBlocks("Just some text")).toBeNull();
  });

  // ── Multiple paragraphs ──

  it("parses multiple paragraphs", () => {
    const html = "<p>First</p><p>Second</p>";
    const result = htmlToBlocks(html);
    expect(result).not.toBeNull();
    expect(result).toHaveLength(2);
    expect(result![0].type).toBe("paragraph");
    expect(result![0].content.spans[0].text).toBe("First");
    expect(result![1].type).toBe("paragraph");
    expect(result![1].content.spans[0].text).toBe("Second");
  });

  it("parses multiple divs as paragraphs", () => {
    const html = "<div>First</div><div>Second</div>";
    const result = htmlToBlocks(html);
    expect(result).not.toBeNull();
    expect(result).toHaveLength(2);
  });

  // ── Headings ──

  it("parses headings with correct levels", () => {
    const html = "<h1>Title</h1><p>Body</p>";
    const result = htmlToBlocks(html);
    expect(result).not.toBeNull();
    expect(result).toHaveLength(2);
    expect(result![0].type).toBe("heading");
    expect(result![0].metadata.level).toBe(1);
    expect(result![0].content.spans[0].text).toBe("Title");
    expect(result![1].type).toBe("paragraph");
  });

  it("caps heading level at 4", () => {
    const html = "<h5>Heading 5</h5><p>Body</p>";
    const result = htmlToBlocks(html);
    expect(result).not.toBeNull();
    expect(result![0].metadata.level).toBe(4);
  });

  it("parses h2 and h3", () => {
    const html = "<h2>Sub</h2><h3>SubSub</h3>";
    const result = htmlToBlocks(html);
    expect(result).not.toBeNull();
    expect(result).toHaveLength(2);
    expect(result![0].metadata.level).toBe(2);
    expect(result![1].metadata.level).toBe(3);
  });

  // ── Lists ──

  it("parses unordered lists", () => {
    const html = "<ul><li>Item 1</li><li>Item 2</li></ul><p>After</p>";
    const result = htmlToBlocks(html);
    expect(result).not.toBeNull();
    expect(result).toHaveLength(3);
    expect(result![0].type).toBe("list");
    expect(result![0].metadata.ordered).toBe(false);
    expect(result![0].content.spans[0].text).toBe("Item 1");
    expect(result![1].type).toBe("list");
    expect(result![1].content.spans[0].text).toBe("Item 2");
    expect(result![2].type).toBe("paragraph");
  });

  it("parses ordered lists", () => {
    const html = "<ol><li>First</li><li>Second</li></ol><p>End</p>";
    const result = htmlToBlocks(html);
    expect(result).not.toBeNull();
    expect(result![0].type).toBe("list");
    expect(result![0].metadata.ordered).toBe(true);
  });

  // ── Code blocks ──

  it("parses pre/code blocks", () => {
    const html = "<pre><code>const x = 1;</code></pre><p>After</p>";
    const result = htmlToBlocks(html);
    expect(result).not.toBeNull();
    expect(result).toHaveLength(2);
    expect(result![0].type).toBe("code");
    expect(result![0].content.spans[0].text).toBe("const x = 1;");
  });

  it("detects language from code class", () => {
    const html = '<pre><code class="language-javascript">let a = 1;</code></pre><p>After</p>';
    const result = htmlToBlocks(html);
    expect(result).not.toBeNull();
    expect(result![0].metadata.language).toBe("javascript");
  });

  // ── Horizontal rules ──

  it("parses horizontal rules", () => {
    const html = "<p>Before</p><hr><p>After</p>";
    const result = htmlToBlocks(html);
    expect(result).not.toBeNull();
    expect(result).toHaveLength(3);
    expect(result![1].type).toBe("horizontal-rule");
  });

  // ── Inline formatting ──

  it("preserves bold formatting", () => {
    const html = "<p>Normal <strong>bold</strong> text</p><p>Second</p>";
    const result = htmlToBlocks(html);
    expect(result).not.toBeNull();
    expect(result![0].content.spans).toHaveLength(3);
    expect(result![0].content.spans[0].text).toBe("Normal ");
    expect(result![0].content.spans[0].attributes.bold).toBeUndefined();
    expect(result![0].content.spans[1].text).toBe("bold");
    expect(result![0].content.spans[1].attributes.bold).toBe(true);
    expect(result![0].content.spans[2].text).toBe(" text");
  });

  it("preserves italic formatting", () => {
    const html = "<p><em>italic</em> text</p><p>Two</p>";
    const result = htmlToBlocks(html);
    expect(result).not.toBeNull();
    expect(result![0].content.spans[0].text).toBe("italic");
    expect(result![0].content.spans[0].attributes.italic).toBe(true);
  });

  it("preserves links", () => {
    const html = '<p><a href="https://example.com">link</a> text</p><p>Two</p>';
    const result = htmlToBlocks(html);
    expect(result).not.toBeNull();
    expect(result![0].content.spans[0].text).toBe("link");
    expect(result![0].content.spans[0].attributes.href).toBe("https://example.com");
  });

  it("preserves nested formatting (bold + italic)", () => {
    const html = "<p><strong><em>bold italic</em></strong></p><p>Two</p>";
    const result = htmlToBlocks(html);
    expect(result).not.toBeNull();
    expect(result![0].content.spans[0].attributes.bold).toBe(true);
    expect(result![0].content.spans[0].attributes.italic).toBe(true);
  });

  it("preserves inline code", () => {
    const html = "<p>Use <code>npm install</code> to install</p><p>Two</p>";
    const result = htmlToBlocks(html);
    expect(result).not.toBeNull();
    expect(result![0].content.spans[1].text).toBe("npm install");
    expect(result![0].content.spans[1].attributes.code).toBe(true);
  });

  it("preserves strikethrough", () => {
    const html = "<p><del>deleted</del> text</p><p>Two</p>";
    const result = htmlToBlocks(html);
    expect(result).not.toBeNull();
    expect(result![0].content.spans[0].attributes.strikethrough).toBe(true);
  });

  // ── Mixed content ──

  it("parses realistic web page content", () => {
    const html = `
      <h1>Documentation</h1>
      <p>Welcome to the <strong>docs</strong>.</p>
      <h2>Getting Started</h2>
      <ul>
        <li>Step one</li>
        <li>Step two</li>
      </ul>
      <p>That's it!</p>
    `;
    const result = htmlToBlocks(html);
    expect(result).not.toBeNull();
    expect(result!.length).toBeGreaterThanOrEqual(5);
    expect(result![0].type).toBe("heading");
    expect(result![0].metadata.level).toBe(1);
    expect(result![1].type).toBe("paragraph");
    expect(result![2].type).toBe("heading");
    expect(result![2].metadata.level).toBe(2);
    expect(result![3].type).toBe("list");
    expect(result![4].type).toBe("list");
  });

  it("generates unique IDs for each block", () => {
    const html = "<p>A</p><p>B</p><p>C</p>";
    const result = htmlToBlocks(html);
    expect(result).not.toBeNull();
    const ids = result!.map((b) => b.id);
    expect(new Set(ids).size).toBe(3);
  });

  // ── Blockquotes ──

  it("converts <blockquote> to blockquote block", () => {
    const html = "<p>Before</p><blockquote><p>Quoted text</p></blockquote><p>After</p>";
    const blocks = htmlToBlocks(html);
    expect(blocks).not.toBeNull();
    const bq = blocks!.find((b) => b.type === "blockquote");
    expect(bq).toBeDefined();
    expect(bq!.content.spans[0].text).toBe("Quoted text");
    expect(bq!.metadata).toEqual({});
  });

  it("converts nested <blockquote> to increasing indentLevel", () => {
    const html = "<p>Before</p><blockquote><blockquote><p>Nested quote</p></blockquote></blockquote><p>After</p>";
    const blocks = htmlToBlocks(html);
    expect(blocks).not.toBeNull();
    const bq = blocks!.find((b) => b.type === "blockquote");
    expect(bq).toBeDefined();
    expect(bq!.metadata.indentLevel).toBe(1);
  });

  // ── Google Docs-style paste ──

  it("handles Google Docs style paste with spans and styles", () => {
    const html = '<p><span style="font-weight:700">Bold</span> normal</p><p>Second para</p>';
    const result = htmlToBlocks(html);
    expect(result).not.toBeNull();
    expect(result).toHaveLength(2);
    // Note: we only detect semantic tags (strong, b) not CSS styles
    // This is a pragmatic choice — CSS style parsing is complex
  });
});

describe("markdownToBlocks", () => {
  // ── Returns null for non-Markdown ──

  it("returns null for plain text without Markdown syntax", () => {
    expect(markdownToBlocks("Hello world")).toBeNull();
  });

  it("returns null for single paragraph with no syntax", () => {
    expect(markdownToBlocks("Just a paragraph.")).toBeNull();
  });

  it("returns null for empty string", () => {
    expect(markdownToBlocks("")).toBeNull();
  });

  // ── Headings ──

  it("parses headings (h1-h4)", () => {
    const md = "# Title\n\n## Subtitle\n\n### Section\n\n#### Sub-section";
    const result = markdownToBlocks(md);
    expect(result).not.toBeNull();
    expect(result).toHaveLength(4);
    expect(result![0].type).toBe("heading");
    expect(result![0].metadata.level).toBe(1);
    expect(result![0].content.spans[0].text).toBe("Title");
    expect(result![1].metadata.level).toBe(2);
    expect(result![2].metadata.level).toBe(3);
    expect(result![3].metadata.level).toBe(4);
  });

  it("parses heading with inline formatting", () => {
    const md = "# **Bold** heading\n\nSome body text";
    const result = markdownToBlocks(md);
    expect(result).not.toBeNull();
    expect(result![0].type).toBe("heading");
    expect(result![0].content.spans[0].text).toBe("Bold");
    expect(result![0].content.spans[0].attributes.bold).toBe(true);
    expect(result![0].content.spans[1].text).toBe(" heading");
  });

  // ── Unordered lists ──

  it("parses unordered list items", () => {
    const md = "- First item\n- Second item\n- Third item";
    const result = markdownToBlocks(md);
    expect(result).not.toBeNull();
    expect(result).toHaveLength(3);
    expect(result![0].type).toBe("list");
    expect(result![0].metadata.ordered).toBe(false);
    expect(result![0].content.spans[0].text).toBe("First item");
    expect(result![1].content.spans[0].text).toBe("Second item");
  });

  it("parses * and + bullets too", () => {
    const md = "* Star bullet\n+ Plus bullet";
    const result = markdownToBlocks(md);
    expect(result).not.toBeNull();
    expect(result).toHaveLength(2);
    expect(result![0].type).toBe("list");
    expect(result![0].metadata.ordered).toBe(false);
  });

  // ── Ordered lists ──

  it("parses ordered list items", () => {
    const md = "1. First\n2. Second\n3. Third";
    const result = markdownToBlocks(md);
    expect(result).not.toBeNull();
    expect(result).toHaveLength(3);
    expect(result![0].type).toBe("list");
    expect(result![0].metadata.ordered).toBe(true);
    expect(result![0].content.spans[0].text).toBe("First");
  });

  it("parses ordered list with ) delimiter", () => {
    const md = "1) Alpha\n2) Beta";
    const result = markdownToBlocks(md);
    expect(result).not.toBeNull();
    expect(result![0].type).toBe("list");
    expect(result![0].metadata.ordered).toBe(true);
  });

  // ── Task lists ──

  it("parses checklist items (unchecked)", () => {
    const md = "- [ ] Todo item\n- [ ] Another todo";
    const result = markdownToBlocks(md);
    expect(result).not.toBeNull();
    expect(result).toHaveLength(2);
    expect(result![0].type).toBe("checklist");
    expect(result![0].metadata.checked).toBe(false);
    expect(result![0].content.spans[0].text).toBe("Todo item");
  });

  it("parses checklist items (checked)", () => {
    const md = "- [x] Done item\n- [ ] Not done";
    const result = markdownToBlocks(md);
    expect(result).not.toBeNull();
    expect(result![0].type).toBe("checklist");
    expect(result![0].metadata.checked).toBe(true);
    expect(result![1].metadata.checked).toBe(false);
  });

  // ── Code fences ──

  it("parses fenced code blocks", () => {
    const md = "# Heading\n\n```\nconst x = 1;\nconst y = 2;\n```";
    const result = markdownToBlocks(md);
    expect(result).not.toBeNull();
    expect(result).toHaveLength(2);
    expect(result![1].type).toBe("code");
    expect(result![1].content.spans[0].text).toBe("const x = 1;\nconst y = 2;");
  });

  it("parses fenced code blocks with language", () => {
    const md = "# Title\n\n```typescript\nlet a: number = 5;\n```";
    const result = markdownToBlocks(md);
    expect(result).not.toBeNull();
    expect(result![1].type).toBe("code");
    expect(result![1].metadata.language).toBe("typescript");
  });

  it("parses indented code fences (e.g. under a list item)", () => {
    const md = [
      '1. **Plugin renders clickable element** (checkbox) in `render()`, line 64:',
      '   ```typescript',
      '   checkbox.addEventListener("click", (e) => {',
      '     e.stopPropagation();',
      '   });',
      '   ```',
    ].join("\n");
    const result = markdownToBlocks(md);
    expect(result).not.toBeNull();
    expect(result!.length).toBeGreaterThanOrEqual(2);
    const codeBlock = result!.find(b => b.type === "code");
    expect(codeBlock).toBeDefined();
    expect(codeBlock!.metadata.language).toBe("typescript");
    expect(codeBlock!.content.spans[0].text).toContain("addEventListener");
  });

  it("strips indentation from indented code fence content", () => {
    const md = "- Item\n  ```js\n  line 1\n  line 2\n  ```";
    const result = markdownToBlocks(md);
    expect(result).not.toBeNull();
    const codeBlock = result!.find(b => b.type === "code");
    expect(codeBlock).toBeDefined();
    expect(codeBlock!.content.spans[0].text).toBe("line 1\nline 2");
  });

  it("handles code blocks with no closing fence (EOF)", () => {
    const md = "# Title\n\n```js\nconst x = 1;";
    const result = markdownToBlocks(md);
    expect(result).not.toBeNull();
    expect(result![1].type).toBe("code");
    expect(result![1].content.spans[0].text).toBe("const x = 1;");
  });

  // ── Horizontal rules ──

  it("parses --- horizontal rules", () => {
    const md = "# Before\n\n---\n\nAfter paragraph";
    const result = markdownToBlocks(md);
    expect(result).not.toBeNull();
    expect(result).toHaveLength(3);
    expect(result![1].type).toBe("horizontal-rule");
  });

  it("parses *** and ___ horizontal rules", () => {
    const md = "# Title\n\n***\n\n___";
    const result = markdownToBlocks(md);
    expect(result).not.toBeNull();
    const hrBlocks = result!.filter((b) => b.type === "horizontal-rule");
    expect(hrBlocks).toHaveLength(2);
  });

  // ── Inline formatting ──

  it("parses **bold** text", () => {
    const md = "# Title\n\nThis is **bold** text";
    const result = markdownToBlocks(md);
    expect(result).not.toBeNull();
    const para = result![1];
    expect(para.content.spans).toHaveLength(3);
    expect(para.content.spans[0].text).toBe("This is ");
    expect(para.content.spans[1].text).toBe("bold");
    expect(para.content.spans[1].attributes.bold).toBe(true);
    expect(para.content.spans[2].text).toBe(" text");
  });

  it("parses *italic* text", () => {
    const md = "# Title\n\nThis is *italic* word";
    const result = markdownToBlocks(md);
    expect(result).not.toBeNull();
    const para = result![1];
    expect(para.content.spans[1].text).toBe("italic");
    expect(para.content.spans[1].attributes.italic).toBe(true);
  });

  it("parses _italic_ text with underscores", () => {
    const md = "# Title\n\nThis is _italic_ word";
    const result = markdownToBlocks(md);
    expect(result).not.toBeNull();
    expect(result![1].content.spans[1].attributes.italic).toBe(true);
  });

  it("parses `inline code`", () => {
    const md = "# Title\n\nUse `npm install` here";
    const result = markdownToBlocks(md);
    expect(result).not.toBeNull();
    expect(result![1].content.spans[1].text).toBe("npm install");
    expect(result![1].content.spans[1].attributes.code).toBe(true);
  });

  it("parses ~~strikethrough~~ text", () => {
    const md = "# Title\n\nThis is ~~deleted~~ text";
    const result = markdownToBlocks(md);
    expect(result).not.toBeNull();
    expect(result![1].content.spans[1].text).toBe("deleted");
    expect(result![1].content.spans[1].attributes.strikethrough).toBe(true);
  });

  it("parses [link](url) syntax", () => {
    const md = "# Title\n\nClick [here](https://example.com) to continue";
    const result = markdownToBlocks(md);
    expect(result).not.toBeNull();
    expect(result![1].content.spans[1].text).toBe("here");
    expect(result![1].content.spans[1].attributes.href).toBe("https://example.com");
  });

  it("parses ***bold italic*** text", () => {
    const md = "# Title\n\nThis is ***bold italic*** text";
    const result = markdownToBlocks(md);
    expect(result).not.toBeNull();
    expect(result![1].content.spans[1].text).toBe("bold italic");
    expect(result![1].content.spans[1].attributes.bold).toBe(true);
    expect(result![1].content.spans[1].attributes.italic).toBe(true);
  });

  // ── Mixed content ──

  it("parses realistic Markdown document", () => {
    const md = [
      "# Getting Started",
      "",
      "Welcome to the **documentation**.",
      "",
      "## Installation",
      "",
      "Run the following command:",
      "",
      "```bash",
      "npm install my-library",
      "```",
      "",
      "## Features",
      "",
      "- Fast rendering",
      "- Easy to use",
      "- Extensible",
      "",
      "---",
      "",
      "That's it!",
    ].join("\n");

    const result = markdownToBlocks(md);
    expect(result).not.toBeNull();

    // h1, para, h2, para, code, h2, 3x list, hr, para = 11 blocks
    expect(result!.length).toBe(11);
    expect(result![0].type).toBe("heading");
    expect(result![0].metadata.level).toBe(1);
    expect(result![1].type).toBe("paragraph");
    expect(result![2].type).toBe("heading");
    expect(result![2].metadata.level).toBe(2);
    expect(result![3].type).toBe("paragraph");
    expect(result![4].type).toBe("code");
    expect(result![4].metadata.language).toBe("bash");
    expect(result![5].type).toBe("heading");
    expect(result![6].type).toBe("list");
    expect(result![7].type).toBe("list");
    expect(result![8].type).toBe("list");
    expect(result![9].type).toBe("horizontal-rule");
    expect(result![10].type).toBe("paragraph");
  });

  it("generates unique IDs for each block", () => {
    const md = "# One\n\n## Two\n\n### Three";
    const result = markdownToBlocks(md);
    expect(result).not.toBeNull();
    const ids = result!.map((b) => b.id);
    expect(new Set(ids).size).toBe(3);
  });

  it("parses list items with inline formatting", () => {
    const md = "- **Bold** item\n- An *italic* note";
    const result = markdownToBlocks(md);
    expect(result).not.toBeNull();
    expect(result![0].content.spans[0].text).toBe("Bold");
    expect(result![0].content.spans[0].attributes.bold).toBe(true);
    expect(result![0].content.spans[1].text).toBe(" item");
    expect(result![1].content.spans[1].text).toBe("italic");
    expect(result![1].content.spans[1].attributes.italic).toBe(true);
  });

  // ── Blockquotes ──

  it("converts > line to blockquote block", () => {
    const blocks = markdownToBlocks("# Title\n\n> Quoted text\n\nAfter");
    expect(blocks).not.toBeNull();
    const bq = blocks!.find((b) => b.type === "blockquote");
    expect(bq).toBeDefined();
    expect(bq!.content.spans[0].text).toBe("Quoted text");
  });

  it("converts >> to nested blockquote", () => {
    const blocks = markdownToBlocks("# Title\n\n>> Nested quote\n\nAfter");
    expect(blocks).not.toBeNull();
    const bq = blocks!.find((b) => b.type === "blockquote");
    expect(bq).toBeDefined();
    expect(bq!.metadata.indentLevel).toBe(1);
  });
});
