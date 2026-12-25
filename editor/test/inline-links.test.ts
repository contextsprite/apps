import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { Editor } from "@/editor";
import { AttributedString } from "@/attributed-string";
import { renderAttributedString, setUrlResolver } from "@/plugins";
import { detectInlineShortcut } from "@/markdown/inline-shortcuts";
import type { Block } from "@/types";

// ── Link rendering ──────────────────────────────────────────────

describe("renderAttributedString — link rendering", () => {
  let container: HTMLElement;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
  });

  afterEach(() => {
    container.remove();
  });

  it("renders spans with href as <a> elements", () => {
    const content = AttributedString.fromPlain("click here").applyAttributes(0, 10, {
      href: "https://example.com",
    });

    renderAttributedString(container, content);

    const link = container.querySelector("a");
    expect(link).not.toBeNull();
    expect(link!.href).toBe("https://example.com/");
    expect(link!.target).toBe("_blank");
    expect(link!.rel).toBe("noopener noreferrer");
    expect(link!.classList.contains("blx-link")).toBe(true);
    expect(link!.textContent).toBe("click here");
  });

  it("renders mixed link and non-link text", () => {
    const content = AttributedString.fromPlain("before link after")
      .applyAttributes(7, 11, { href: "https://site.example" });

    renderAttributedString(container, content);

    const spans = container.querySelectorAll("span");
    const links = container.querySelectorAll("a");

    // Should have spans for "before " and " after", and <a> for "link"
    expect(links).toHaveLength(1);
    expect(links[0].textContent).toBe("link");
    expect(links[0].href).toBe("https://site.example/");
  });

  it("renders bold + link text correctly", () => {
    const content = AttributedString.fromPlain("bold link")
      .applyAttributes(0, 9, { bold: true, href: "https://site.example" });

    renderAttributedString(container, content);

    const link = container.querySelector("a");
    expect(link).not.toBeNull();
    expect(link!.style.fontWeight).toBe("bold");
    expect(link!.href).toBe("https://site.example/");
  });

  it("prevents click on links without Cmd/Ctrl", () => {
    const content = AttributedString.fromPlain("click me")
      .applyAttributes(0, 8, { href: "https://example.com" });

    renderAttributedString(container, content);

    const link = container.querySelector("a")!;
    const event = new MouseEvent("click", { cancelable: true, bubbles: true });
    link.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
  });

  it("does not open link directly — link activation is delegated to Editor", () => {
    const content = AttributedString.fromPlain("click me")
      .applyAttributes(0, 8, { href: "https://example.com" });

    renderAttributedString(container, content);

    const openSpy = vi.spyOn(window, "open").mockImplementation(() => null);

    const link = container.querySelector("a")!;
    const event = new MouseEvent("click", {
      cancelable: true,
      bubbles: true,
      ctrlKey: true,
    });
    link.dispatchEvent(event);

    // Click is prevented (no navigation in contenteditable), but window.open
    // is NOT called — that is the Editor's responsibility via event delegation.
    expect(event.defaultPrevented).toBe(true);
    expect(openSpy).not.toHaveBeenCalled();
    openSpy.mockRestore();
  });
});

// ── URL resolution ──────────────────────────────────────────────

describe("renderAttributedString — URL resolution", () => {
  let container: HTMLElement;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
  });

  afterEach(() => {
    setUrlResolver(undefined); // reset to default
    container.remove();
  });

  it("prepends https:// to URLs without a protocol", () => {
    const content = AttributedString.fromPlain("link")
      .applyAttributes(0, 4, { href: "example.org" });

    renderAttributedString(container, content);

    const link = container.querySelector("a")!;
    expect(link.href).toBe("https://example.org/");
  });

  it("leaves https:// URLs unchanged", () => {
    const content = AttributedString.fromPlain("link")
      .applyAttributes(0, 4, { href: "https://example.com" });

    renderAttributedString(container, content);

    const link = container.querySelector("a")!;
    expect(link.href).toBe("https://example.com/");
  });

  it("leaves http:// URLs unchanged", () => {
    const content = AttributedString.fromPlain("link")
      .applyAttributes(0, 4, { href: "http://example.com" });

    renderAttributedString(container, content);

    const link = container.querySelector("a")!;
    expect(link.href).toBe("http://example.com/");
  });

  it("leaves # anchor URLs unchanged", () => {
    const content = AttributedString.fromPlain("link")
      .applyAttributes(0, 4, { href: "#section" });

    renderAttributedString(container, content);

    const link = container.querySelector("a")!;
    expect(link.href).toContain("#section");
  });

  it("leaves / relative paths unchanged", () => {
    const content = AttributedString.fromPlain("link")
      .applyAttributes(0, 4, { href: "/about" });

    renderAttributedString(container, content);

    const link = container.querySelector("a")!;
    expect(link.href).toContain("/about");
  });

  it("leaves mailto: URLs unchanged", () => {
    const content = AttributedString.fromPlain("link")
      .applyAttributes(0, 4, { href: "mailto:test@example.com" });

    renderAttributedString(container, content);

    const link = container.querySelector("a")!;
    expect(link.href).toBe("mailto:test@example.com");
  });

  it("uses a custom URL resolver when configured", () => {
    setUrlResolver((url) => `/docs/${url}`);

    const content = AttributedString.fromPlain("link")
      .applyAttributes(0, 4, { href: "my-page" });

    renderAttributedString(container, content);

    const link = container.querySelector("a")!;
    expect(link.href).toContain("/docs/my-page");
  });
});

// ── Markdown link shortcut ──────────────────────────────────────

describe("detectInlineShortcut — link [text](url)", () => {
  it("detects [text](url) pattern on closing )", () => {
    const result = detectInlineShortcut("[hello](https://example.com", 27, ")");
    expect(result).not.toBeNull();
    expect(result!.kind).toBe("link");
    expect(result!.attribute).toEqual({ href: "https://example.com" });
    expect(result!.contentStart).toBe(1); // after [
    expect(result!.contentEnd).toBe(6);   // before ]
    expect(result!.openMarkerStart).toBe(0); // [
    expect(result!.closeMarkerEnd).toBe(28); // after )
  });

  it("returns null for unmatched pattern (no [)", () => {
    const result = detectInlineShortcut("hello](url", 10, ")");
    expect(result).toBeNull();
  });

  it("returns null for empty link text", () => {
    const result = detectInlineShortcut("[](url", 6, ")");
    expect(result).toBeNull();
  });

  it("returns null for empty URL", () => {
    const result = detectInlineShortcut("[text](", 7, ")");
    expect(result).toBeNull();
  });

  it("detects link with text before it", () => {
    const result = detectInlineShortcut("prefix [link text](https://ex.test", 34, ")");
    expect(result).not.toBeNull();
    expect(result!.kind).toBe("link");
    expect(result!.openMarkerStart).toBe(7);
    expect(result!.contentStart).toBe(8);
    expect(result!.contentEnd).toBe(17);
    expect(result!.attribute).toEqual({ href: "https://ex.test" });
  });

  it("does not trigger on non-) characters", () => {
    expect(detectInlineShortcut("[text](url", 10, "x")).toBeNull();
  });
});

// ── Editor integration ──────────────────────────────────────────

describe("Editor — inline link via markdown shortcut", () => {
  let root: HTMLElement;
  let editor: Editor;

  beforeEach(() => {
    if (!HTMLElement.prototype.scrollIntoView) {
      HTMLElement.prototype.scrollIntoView = vi.fn();
    }
    root = document.createElement("div");
    document.body.appendChild(root);
    editor = new Editor(root, {
      initialBlocks: [
        {
          id: "b1",
          type: "paragraph",
          content: AttributedString.empty(),
          metadata: {},
        },
      ],
    });
  });

  afterEach(() => {
    editor.destroy();
    root.remove();
  });

  it("Cmd/Ctrl+Shift+Enter opens link at cursor", () => {
    // Set up block with a link
    const content = AttributedString.fromPlain("visit example site")
      .applyAttributes(6, 13, { href: "https://example.com" });
    const ctrl = root.querySelector('[data-block-id="b1"] [contenteditable="true"]')!;

    // Update block content to include the link
    editor.applyTransactionToBlock("b1", {
      content,
      metadata: {},
      operations: [],
    });

    // Place cursor inside the link (offset 8 = inside "example")
    // We need to simulate the cursor being inside the link text
    const openSpy = vi.spyOn(window, "open").mockImplementation(() => null);

    // Find the block controller and set cursor position
    const block = editor.getBlock("b1")!;
    editor.focusBlock("b1", 8);

    // Dispatch Cmd+Shift+Enter on the editor root
    const event = new KeyboardEvent("keydown", {
      key: "Enter",
      shiftKey: true,
      metaKey: true,
      bubbles: true,
      cancelable: true,
    });
    root.dispatchEvent(event);

    expect(openSpy).toHaveBeenCalledWith(
      "https://example.com",
      "_blank",
      "noopener,noreferrer",
    );
    openSpy.mockRestore();
  });

  it("converts [text](url) markdown to a link on )", () => {
    const block = editor.getBlock("b1")!;
    const ctrl = root.querySelector('[data-block-id="b1"] [contenteditable="true"]')!;

    // Type "[click here](https://example.com"
    const text = "[click here](https://example.com";
    for (const char of text) {
      ctrl.dispatchEvent(
        new InputEvent("beforeinput", {
          inputType: "insertText",
          data: char,
          cancelable: true,
        }),
      );
    }

    // Type closing ")"
    ctrl.dispatchEvent(
      new InputEvent("beforeinput", {
        inputType: "insertText",
        data: ")",
        cancelable: true,
      }),
    );

    // The block should now have "click here" with href attribute
    const updatedBlock = editor.getBlock("b1")!;
    expect(updatedBlock.content.text).toBe("click here");

    // Check that the href attribute was applied
    const spans = updatedBlock.content.spans;
    expect(spans.length).toBe(1);
    expect(spans[0].attributes.href).toBe("https://example.com");
  });
});

// ── Editor-level link click delegation ─────────────────────────

describe("Editor — link click delegation", () => {
  let root: HTMLElement;
  let editor: Editor;

  beforeEach(() => {
    if (!HTMLElement.prototype.scrollIntoView) {
      HTMLElement.prototype.scrollIntoView = vi.fn();
    }
    root = document.createElement("div");
    document.body.appendChild(root);
  });

  afterEach(() => {
    editor.destroy();
    root.remove();
  });

  it("Ctrl+Click on a link opens it in a new tab by default", () => {
    editor = new Editor(root, {
      initialBlocks: [
        {
          id: "b1",
          type: "paragraph",
          content: AttributedString.fromPlain("click me")
            .applyAttributes(0, 8, { href: "https://example.com" }),
          metadata: {},
        },
      ],
    });

    const openSpy = vi.spyOn(window, "open").mockImplementation(() => null);
    const link = root.querySelector("a.blx-link")!;
    const event = new MouseEvent("click", {
      cancelable: true,
      bubbles: true,
      ctrlKey: true,
    });
    link.dispatchEvent(event);

    expect(openSpy).toHaveBeenCalledWith(
      "https://example.com",
      "_blank",
      "noopener,noreferrer",
    );
    openSpy.mockRestore();
  });

  it("plain click on a link does NOT open it", () => {
    editor = new Editor(root, {
      initialBlocks: [
        {
          id: "b1",
          type: "paragraph",
          content: AttributedString.fromPlain("click me")
            .applyAttributes(0, 8, { href: "https://example.com" }),
          metadata: {},
        },
      ],
    });

    const openSpy = vi.spyOn(window, "open").mockImplementation(() => null);
    const link = root.querySelector("a.blx-link")!;
    link.dispatchEvent(new MouseEvent("click", { cancelable: true, bubbles: true }));

    expect(openSpy).not.toHaveBeenCalled();
    openSpy.mockRestore();
  });

  it("onLinkClick callback overrides default open behaviour", () => {
    const linkClickSpy = vi.fn(() => true); // return true = handled
    editor = new Editor(root, {
      onLinkClick: linkClickSpy,
      initialBlocks: [
        {
          id: "b1",
          type: "paragraph",
          content: AttributedString.fromPlain("click me")
            .applyAttributes(0, 8, { href: "https://example.com" }),
          metadata: {},
        },
      ],
    });

    const openSpy = vi.spyOn(window, "open").mockImplementation(() => null);
    const link = root.querySelector("a.blx-link")!;
    link.dispatchEvent(new MouseEvent("click", {
      cancelable: true,
      bubbles: true,
      ctrlKey: true,
    }));

    expect(linkClickSpy).toHaveBeenCalledWith(
      "https://example.com",
      "https://example.com",
      expect.any(MouseEvent),
    );
    // window.open should NOT be called because callback returned true
    expect(openSpy).not.toHaveBeenCalled();
    openSpy.mockRestore();
  });

  it("emits link:click event on link activation", () => {
    editor = new Editor(root, {
      initialBlocks: [
        {
          id: "b1",
          type: "paragraph",
          content: AttributedString.fromPlain("click me")
            .applyAttributes(0, 8, { href: "https://example.com" }),
          metadata: {},
        },
      ],
    });

    const spy = vi.fn();
    editor.bus.on("link:click", spy);

    vi.spyOn(window, "open").mockImplementation(() => null);
    const link = root.querySelector("a.blx-link")!;
    link.dispatchEvent(new MouseEvent("click", {
      cancelable: true,
      bubbles: true,
      ctrlKey: true,
    }));

    expect(spy).toHaveBeenCalledWith(expect.objectContaining({
      href: "https://example.com",
      resolvedHref: "https://example.com",
    }));
  });
});

// ── blockRef click → scroll ────────────────────────────────────

describe("Editor — blockRef click scrolls to target", () => {
  let root: HTMLElement;
  let editor: Editor;

  beforeEach(() => {
    if (!HTMLElement.prototype.scrollIntoView) {
      HTMLElement.prototype.scrollIntoView = vi.fn();
    }
    root = document.createElement("div");
    document.body.appendChild(root);
    editor = new Editor(root, {
      initialBlocks: [
        {
          id: "heading1",
          type: "heading",
          content: AttributedString.fromPlain("My Heading"),
          metadata: { level: 1 },
        },
        {
          id: "b2",
          type: "paragraph",
          content: AttributedString.fromPlain("See heading")
            .applyAttributes(0, 11, { blockRef: "heading1" }),
          metadata: {},
        },
      ],
    });
  });

  afterEach(() => {
    editor.destroy();
    root.remove();
  });

  it("clicking a blockRef pill scrolls to the referenced block", () => {
    const pill = root.querySelector(".blx-block-ref") as HTMLElement;
    expect(pill).toBeTruthy();

    const headingContainer = root.querySelector('[data-block-id="heading1"]') as HTMLElement;
    const scrollSpy = vi.spyOn(headingContainer, "scrollIntoView");

    pill.dispatchEvent(new MouseEvent("click", { cancelable: true, bubbles: true }));

    expect(scrollSpy).toHaveBeenCalledWith({ behavior: "smooth", block: "center" });
  });

  it("emits blockRef:click event", () => {
    const spy = vi.fn();
    editor.bus.on("blockRef:click", spy);

    const pill = root.querySelector(".blx-block-ref") as HTMLElement;
    pill.dispatchEvent(new MouseEvent("click", { cancelable: true, bubbles: true }));

    expect(spy).toHaveBeenCalledWith(expect.objectContaining({
      blockId: "heading1",
    }));
  });
});
