import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { BlockController } from "@/block";
import { EventBus } from "@/event-bus";
import type { EditorEventMap } from "@/event-bus";
import { AttributedString } from "@/attributed-string";
import { Transaction } from "@/transaction";
import { paragraphPlugin } from "@/plugins";
import type { Block } from "@/types";

describe("BlockController", () => {
  let root: HTMLElement;
  let bus: EventBus<EditorEventMap>;

  function makeBlock(content = "", id = "block-1"): Block {
    return {
      id,
      type: "paragraph",
      content: content
        ? AttributedString.fromPlain(content)
        : AttributedString.empty(),
      metadata: {},
    };
  }

  beforeEach(() => {
    root = document.createElement("div");
    document.body.appendChild(root);
    bus = new EventBus<EditorEventMap>();
  });

  afterEach(() => {
    root.remove();
  });

  it("creates a container with correct classes and data attributes", () => {
    const ctrl = new BlockController(makeBlock(), paragraphPlugin, bus);
    expect(ctrl.container.classList.contains("blx-block")).toBe(true);
    expect(ctrl.container.dataset.blockId).toBe("block-1");
    expect(ctrl.container.dataset.blockType).toBe("paragraph");
  });

  it("is not mounted initially", () => {
    const ctrl = new BlockController(makeBlock(), paragraphPlugin, bus);
    expect(ctrl.mounted).toBe(false);
    expect(ctrl.contentEditable).toBeNull();
  });

  it("mounts and renders into DOM", () => {
    const ctrl = new BlockController(makeBlock("Hello"), paragraphPlugin, bus);
    ctrl.mount(root);
    expect(ctrl.mounted).toBe(true);
    expect(ctrl.contentEditable).not.toBeNull();
    expect(ctrl.contentEditable!.tagName).toBe("P");
    expect(ctrl.contentEditable!.textContent).toBe("Hello");
    expect(root.contains(ctrl.container)).toBe(true);
  });

  it("mounts before a specified element", () => {
    const existing = document.createElement("div");
    root.appendChild(existing);
    const ctrl = new BlockController(makeBlock(), paragraphPlugin, bus);
    ctrl.mount(root, existing);
    expect(root.firstChild).toBe(ctrl.container);
  });

  it("does not double-mount", () => {
    const ctrl = new BlockController(makeBlock(), paragraphPlugin, bus);
    ctrl.mount(root);
    const container = ctrl.container;
    ctrl.mount(root); // should be no-op
    expect(ctrl.container).toBe(container);
    expect(root.querySelectorAll(".blx-block")).toHaveLength(1);
  });

  it("unmounts and cleans up on destroy", () => {
    const ctrl = new BlockController(makeBlock("Test"), paragraphPlugin, bus);
    ctrl.mount(root);
    ctrl.destroy();
    expect(ctrl.mounted).toBe(false);
    expect(ctrl.contentEditable).toBeNull();
    expect(root.contains(ctrl.container)).toBe(false);
  });

  it("destroy is safe when not mounted", () => {
    const ctrl = new BlockController(makeBlock(), paragraphPlugin, bus);
    expect(() => ctrl.destroy()).not.toThrow();
  });

  it("applyTransaction updates model and re-renders", () => {
    const ctrl = new BlockController(makeBlock("Hello"), paragraphPlugin, bus);
    ctrl.mount(root);

    const tx = new Transaction("block-1").insertText(5, " World");
    ctrl.applyTransaction(tx);

    expect(ctrl.getBlock().content.text).toBe("Hello World");
    expect(ctrl.contentEditable!.textContent).toBe("Hello World");
  });

  it("applyTransaction emits block:contentChanged", () => {
    const ctrl = new BlockController(makeBlock("Hi"), paragraphPlugin, bus);
    ctrl.mount(root);

    const handler = vi.fn();
    bus.on("block:contentChanged", handler);

    const tx = new Transaction("block-1").insertText(2, "!");
    ctrl.applyTransaction(tx);

    expect(handler).toHaveBeenCalledOnce();
    expect(handler.mock.calls[0][0].blockId).toBe("block-1");
    expect(handler.mock.calls[0][0].content.text).toBe("Hi!");
  });

  it("getBlock returns current state", () => {
    const ctrl = new BlockController(
      makeBlock("Original"),
      paragraphPlugin,
      bus,
    );
    const block = ctrl.getBlock();
    expect(block.content.text).toBe("Original");
    expect(block.id).toBe("block-1");
    expect(block.type).toBe("paragraph");
  });

  it("updateBlock updates internal block data", () => {
    const ctrl = new BlockController(makeBlock("Hello"), paragraphPlugin, bus);
    ctrl.mount(root);
    ctrl.updateBlock({ content: AttributedString.fromPlain("Updated") });
    expect(ctrl.getBlock().content.text).toBe("Updated");
  });

  it("focus calls focus on contentEditable", () => {
    const ctrl = new BlockController(makeBlock("Hello"), paragraphPlugin, bus);
    ctrl.mount(root);
    const focusSpy = vi.spyOn(ctrl.contentEditable!, "focus");
    ctrl.focus();
    expect(focusSpy).toHaveBeenCalled();
  });

  it("blockId matches the block id", () => {
    const ctrl = new BlockController(makeBlock("", "my-id"), paragraphPlugin, bus);
    expect(ctrl.blockId).toBe("my-id");
  });

  // ── Text input ──────────────────────────────────────────────────

  it("space bar inserts space and updates DOM", () => {
    const ctrl = new BlockController(makeBlock("Hello"), paragraphPlugin, bus);
    ctrl.mount(root);

    vi.spyOn(ctrl, "getCursorOffset").mockReturnValue(5);

    const event = new InputEvent("beforeinput", {
      inputType: "insertText",
      data: " ",
      cancelable: true,
    });
    ctrl.contentEditable!.dispatchEvent(event);

    // Model has the space
    expect(ctrl.getBlock().content.text).toBe("Hello ");
    // DOM has the space
    expect(ctrl.contentEditable!.textContent).toBe("Hello ");
    // Contenteditable preserves whitespace so trailing space is visible
    expect(ctrl.contentEditable!.style.whiteSpace).toBe("pre-wrap");
  });

  it("typing over a selection replaces selected text", () => {
    const ctrl = new BlockController(makeBlock("Hello world"), paragraphPlugin, bus);
    ctrl.mount(root);

    // Set up a DOM selection over "world" (offsets 6-11)
    const walker = document.createTreeWalker(ctrl.contentEditable!, NodeFilter.SHOW_TEXT);
    const textNode = walker.nextNode()!;
    const sel = window.getSelection()!;
    const range = document.createRange();
    range.setStart(textNode, 6);
    range.setEnd(textNode, 11);
    sel.removeAllRanges();
    sel.addRange(range);

    const event = new InputEvent("beforeinput", {
      inputType: "insertText",
      data: "X",
      cancelable: true,
    });
    ctrl.contentEditable!.dispatchEvent(event);

    expect(ctrl.getBlock().content.text).toBe("Hello X");
  });

  // Keyboard events — we test that the correct bus events are emitted

  it("Enter emits block:split", () => {
    const ctrl = new BlockController(makeBlock("Hello"), paragraphPlugin, bus);
    ctrl.mount(root);

    const handler = vi.fn();
    bus.on("block:split", handler);

    const event = new InputEvent("beforeinput", {
      inputType: "insertParagraph",
      cancelable: true,
    });
    ctrl.contentEditable!.dispatchEvent(event);

    expect(handler).toHaveBeenCalledOnce();
    expect(handler.mock.calls[0][0].blockId).toBe("block-1");
  });

  it("Backspace at offset 0 emits block:merge backward", () => {
    const ctrl = new BlockController(makeBlock("Hello"), paragraphPlugin, bus);
    ctrl.mount(root);

    // Mock getCursorOffset to return 0
    vi.spyOn(ctrl, "getCursorOffset").mockReturnValue(0);

    const handler = vi.fn();
    bus.on("block:merge", handler);

    const event = new InputEvent("beforeinput", {
      inputType: "deleteContentBackward",
      cancelable: true,
    });
    ctrl.contentEditable!.dispatchEvent(event);

    expect(handler).toHaveBeenCalledOnce();
    expect(handler.mock.calls[0][0]).toEqual({
      blockId: "block-1",
      direction: "backward",
    });
  });

  it("Delete at end emits block:merge forward", () => {
    const ctrl = new BlockController(makeBlock("Hi"), paragraphPlugin, bus);
    ctrl.mount(root);

    vi.spyOn(ctrl, "getCursorOffset").mockReturnValue(2);

    const handler = vi.fn();
    bus.on("block:merge", handler);

    const event = new InputEvent("beforeinput", {
      inputType: "deleteContentForward",
      cancelable: true,
    });
    ctrl.contentEditable!.dispatchEvent(event);

    expect(handler).toHaveBeenCalledOnce();
    expect(handler.mock.calls[0][0]).toEqual({
      blockId: "block-1",
      direction: "forward",
    });
  });

  it("ArrowUp at offset 0 emits block:focus with -1", () => {
    const ctrl = new BlockController(makeBlock("Hello"), paragraphPlugin, bus);
    ctrl.mount(root);

    vi.spyOn(ctrl, "getCursorOffset").mockReturnValue(0);

    const handler = vi.fn();
    bus.on("block:focus", handler);

    const event = new KeyboardEvent("keydown", {
      key: "ArrowUp",
      cancelable: true,
    });
    ctrl.contentEditable!.dispatchEvent(event);

    expect(handler).toHaveBeenCalledWith({ blockId: "block-1", offset: -1 });
  });

  it("ArrowDown at end emits block:focus with 1", () => {
    const ctrl = new BlockController(makeBlock("Hi"), paragraphPlugin, bus);
    ctrl.mount(root);

    vi.spyOn(ctrl, "getCursorOffset").mockReturnValue(2);

    const handler = vi.fn();
    bus.on("block:focus", handler);

    const event = new KeyboardEvent("keydown", {
      key: "ArrowDown",
      cancelable: true,
    });
    ctrl.contentEditable!.dispatchEvent(event);

    expect(handler).toHaveBeenCalledWith({ blockId: "block-1", offset: 1 });
  });

  it("focus event does not add blx-block-focused class (reserved for non-text blocks)", () => {
    const ctrl = new BlockController(makeBlock("Hello"), paragraphPlugin, bus);
    ctrl.mount(root);

    ctrl.contentEditable!.dispatchEvent(new Event("focus"));
    expect(ctrl.container.classList.contains("blx-block-focused")).toBe(false);
  });

  it("blur event emits block:blur", () => {
    const ctrl = new BlockController(makeBlock("Hello"), paragraphPlugin, bus);
    ctrl.mount(root);

    const handler = vi.fn();
    bus.on("block:blur", handler);

    ctrl.contentEditable!.dispatchEvent(new Event("focus"));
    ctrl.contentEditable!.dispatchEvent(new Event("blur"));

    expect(handler).toHaveBeenCalledWith({ blockId: "block-1" });
  });

  it("insertReplacementText (spell-check) preserves formatting on other spans", () => {
    // Create a block with formatted content: "hello bold world"
    //   - "hello " is plain
    //   - "bold" is bold
    //   - " world" is plain
    const content = AttributedString.fromPlain("hello bold world")
      .applyAttributes(6, 10, { bold: true });

    const block: Block = {
      id: "block-1",
      type: "paragraph",
      content,
      metadata: {},
    };

    const ctrl = new BlockController(block, paragraphPlugin, bus);
    root.appendChild(ctrl.container);
    ctrl.mount(root);

    const ce = ctrl.contentEditable!;

    // Find the first text node ("hello " is in the first span)
    const textNode = ce.firstChild?.firstChild;
    if (!textNode) {
      ctrl.destroy();
      return;
    }

    const staticRange = {
      startContainer: textNode,
      startOffset: 0,
      endContainer: textNode,
      endOffset: 5, // "hello"
      collapsed: false,
    };

    // Mock DataTransfer since jsdom doesn't support it
    const mockDataTransfer = { getData: (type: string) => type === "text/plain" ? "hullo" : "" };

    const event = new InputEvent("beforeinput", {
      inputType: "insertReplacementText",
      cancelable: true,
    });

    Object.defineProperty(event, "getTargetRanges", { value: () => [staticRange] });
    Object.defineProperty(event, "dataTransfer", { value: mockDataTransfer });

    ce.dispatchEvent(event);

    const updated = ctrl.getBlock().content;
    expect(updated.text).toBe("hullo bold world");

    // Verify bold formatting is preserved on "bold"
    const boldSpan = updated.spans.find(s => s.attributes.bold);
    expect(boldSpan).toBeDefined();
    expect(boldSpan!.text).toBe("bold");

    ctrl.destroy();
  });

  it("insertReplacementText preserves blockRef attributes", () => {
    // "See My Heading for info" where "My Heading" has blockRef
    const content = AttributedString.fromPlain("See My Heading for info")
      .applyAttributes(4, 14, { blockRef: "h1" });

    const block: Block = {
      id: "block-1",
      type: "paragraph",
      content,
      metadata: {},
    };

    const ctrl = new BlockController(block, paragraphPlugin, bus);
    root.appendChild(ctrl.container);
    ctrl.mount(root);

    const ce = ctrl.contentEditable!;

    // Find the text node containing " for info" (last span)
    const lastSpan = ce.lastChild;
    const lastTextNode = lastSpan?.firstChild;
    if (!lastTextNode) {
      ctrl.destroy();
      return;
    }

    const textInNode = lastTextNode.textContent ?? "";
    const infoStart = textInNode.indexOf("info");
    if (infoStart < 0) {
      ctrl.destroy();
      return;
    }

    const staticRange = {
      startContainer: lastTextNode,
      startOffset: infoStart,
      endContainer: lastTextNode,
      endOffset: infoStart + 4,
      collapsed: false,
    };

    const mockDataTransfer = { getData: (type: string) => type === "text/plain" ? "information" : "" };

    const event = new InputEvent("beforeinput", {
      inputType: "insertReplacementText",
      cancelable: true,
    });

    Object.defineProperty(event, "getTargetRanges", { value: () => [staticRange] });
    Object.defineProperty(event, "dataTransfer", { value: mockDataTransfer });

    ce.dispatchEvent(event);

    const updated = ctrl.getBlock().content;
    expect(updated.text).toBe("See My Heading for information");

    // blockRef must still be on "My Heading"
    const refSpan = updated.spans.find(s => s.attributes.blockRef === "h1");
    expect(refSpan).toBeDefined();
    expect(refSpan!.text).toBe("My Heading");

    ctrl.destroy();
  });

  // ── Backspace on non-Latin grapheme clusters ─────────────────────

  describe("Backspace on non-Latin grapheme clusters", () => {
    it("Backspace after Devanagari conjunct deletes entire 3-code-unit cluster", () => {
      // Content: "a" + क्ष (U+0915 U+094D U+0937) = 4 code units total
      const content = "a\u0915\u094D\u0937";
      const ctrl = new BlockController(makeBlock(content), paragraphPlugin, bus);
      ctrl.mount(root);

      // Position cursor at end (offset 4)
      vi.spyOn(ctrl, "getCursorOffset").mockReturnValue(4);

      const event = new InputEvent("beforeinput", {
        inputType: "deleteContentBackward",
        cancelable: true,
      });
      ctrl.contentEditable!.dispatchEvent(event);

      // All 3 code units of the conjunct should be deleted as one unit
      expect(ctrl.getBlock().content.text).toBe("a");

      ctrl.destroy();
    });

    it("Backspace after skin-tone emoji deletes entire 4-code-unit sequence", () => {
      // Content: "x" + 👍🏽 (\uD83D\uDC4D\uD83C\uDFFD) = 5 code units total
      const content = "x\uD83D\uDC4D\uD83C\uDFFD";
      const ctrl = new BlockController(makeBlock(content), paragraphPlugin, bus);
      ctrl.mount(root);

      // Position cursor at end (offset 5)
      vi.spyOn(ctrl, "getCursorOffset").mockReturnValue(5);

      const event = new InputEvent("beforeinput", {
        inputType: "deleteContentBackward",
        cancelable: true,
      });
      ctrl.contentEditable!.dispatchEvent(event);

      // All 4 code units of the emoji sequence should be deleted as one unit
      expect(ctrl.getBlock().content.text).toBe("x");

      ctrl.destroy();
    });
  });
});

describe("handleMutation", () => {
  let root: HTMLElement;
  let bus: EventBus<EditorEventMap>;

  function makeBlock(content = "", id = "block-1"): Block {
    return {
      id,
      type: "paragraph",
      content: content
        ? AttributedString.fromPlain(content)
        : AttributedString.empty(),
      metadata: {},
    };
  }

  beforeEach(() => {
    root = document.createElement("div");
    document.body.appendChild(root);
    bus = new EventBus<EditorEventMap>();
  });

  afterEach(() => {
    root.remove();
  });

  /**
   * Helper: mount a controller and trigger the MutationObserver by simulating
   * a focus event (which calls connectObserver internally).
   */
  async function mountAndConnect(ctrl: BlockController): Promise<void> {
    ctrl.mount(root);
    // Dispatch focus so connectObserver() is called
    ctrl.contentEditable!.dispatchEvent(new FocusEvent("focus", { bubbles: true }));
    // Flush microtasks so MutationObserver can fire
    await new Promise<void>((r) => setTimeout(r, 0));
  }

  it("preserves bold formatting when text is inserted via DOM mutation", async () => {
    // "hello bold world" with bold on "bold" (offset 6–10)
    const content = AttributedString.fromPlain("hello bold world").applyAttributes(6, 10, { bold: true });
    const block: Block = { id: "b1", type: "paragraph", content, metadata: {} };
    const ctrl = new BlockController(block, paragraphPlugin, bus);

    await mountAndConnect(ctrl);

    // Simulate IME inserting "X" after "hello " → "hello Xbold world"
    const ce = ctrl.contentEditable!;
    ce.textContent = "hello Xbold world";

    // Wait for MutationObserver
    await new Promise<void>((r) => setTimeout(r, 0));

    const updated = ctrl.getBlock().content;
    expect(updated.text).toBe("hello Xbold world");

    // "bold" is now at offset 7–11 — must still be bold
    const boldSpan = updated.spans.find((s) => s.attributes.bold && s.text === "bold");
    expect(boldSpan).toBeDefined();

    ctrl.destroy();
  });

  it("preserves bold formatting when text is deleted via DOM mutation", async () => {
    // "abc bold xyz" with bold on "bold" (offset 4–8)
    const content = AttributedString.fromPlain("abc bold xyz").applyAttributes(4, 8, { bold: true });
    const block: Block = { id: "b2", type: "paragraph", content, metadata: {} };
    const ctrl = new BlockController(block, paragraphPlugin, bus);

    await mountAndConnect(ctrl);

    // Simulate removing "abc " (first 4 chars) → "bold xyz"
    ctrl.contentEditable!.textContent = "bold xyz";
    await new Promise<void>((r) => setTimeout(r, 0));

    const updated = ctrl.getBlock().content;
    expect(updated.text).toBe("bold xyz");

    // "bold" is now at offset 0–4 — must still be bold
    const boldSpan = updated.spans.find((s) => s.attributes.bold && s.text === "bold");
    expect(boldSpan).toBeDefined();

    ctrl.destroy();
  });

  it("preserves multiple formatting spans (bold + italic) after insertion", async () => {
    // "plain bold and italic" — bold on "bold" (6–10), italic on "italic" (15–21)
    const content = AttributedString.fromPlain("plain bold and italic")
      .applyAttributes(6, 10, { bold: true })
      .applyAttributes(15, 21, { italic: true });
    const block: Block = { id: "b3", type: "paragraph", content, metadata: {} };
    const ctrl = new BlockController(block, paragraphPlugin, bus);

    await mountAndConnect(ctrl);

    // Insert "X" at start → "Xplain bold and italic"
    ctrl.contentEditable!.textContent = "Xplain bold and italic";
    await new Promise<void>((r) => setTimeout(r, 0));

    const updated = ctrl.getBlock().content;
    expect(updated.text).toBe("Xplain bold and italic");

    // "bold" shifted to 7–11, "italic" shifted to 16–22
    const boldSpan = updated.spans.find((s) => s.attributes.bold && s.text === "bold");
    expect(boldSpan).toBeDefined();
    const italicSpan = updated.spans.find((s) => s.attributes.italic && s.text === "italic");
    expect(italicSpan).toBeDefined();

    ctrl.destroy();
  });

  it("does nothing when text content is unchanged (early return)", async () => {
    const block = makeBlock("hello");
    const ctrl = new BlockController(block, paragraphPlugin, bus);

    await mountAndConnect(ctrl);

    const emitted: unknown[] = [];
    bus.on("block:contentChanged", (p) => emitted.push(p));

    // Do not change textContent — MutationObserver should early-return
    // Manually call handleMutation via a textContent assignment that equals existing text
    ctrl.contentEditable!.textContent = "hello";
    await new Promise<void>((r) => setTimeout(r, 0));

    expect(emitted).toHaveLength(0);

    ctrl.destroy();
  });

  it("emits block:contentChanged with updated content on mutation", async () => {
    const block = makeBlock("hi");
    const ctrl = new BlockController(block, paragraphPlugin, bus);

    await mountAndConnect(ctrl);

    const emitted: Array<{ blockId: string; content: AttributedString }> = [];
    bus.on("block:contentChanged", (p) => emitted.push(p as { blockId: string; content: AttributedString }));

    ctrl.contentEditable!.textContent = "hix";
    await new Promise<void>((r) => setTimeout(r, 0));

    expect(emitted).toHaveLength(1);
    expect(emitted[0].blockId).toBe("block-1");
    expect(emitted[0].content.text).toBe("hix");

    ctrl.destroy();
  });

  it("handles complete text replacement (spell-check replacing a word)", async () => {
    const block = makeBlock("teh world");
    const ctrl = new BlockController(block, paragraphPlugin, bus);

    await mountAndConnect(ctrl);

    ctrl.contentEditable!.textContent = "the world";
    await new Promise<void>((r) => setTimeout(r, 0));

    const updated = ctrl.getBlock().content;
    expect(updated.text).toBe("the world");

    ctrl.destroy();
  });

  it("isComposing guard — beforeinput with isComposing:true does not modify model", () => {
    const block = makeBlock("hello");
    const ctrl = new BlockController(block, paragraphPlugin, bus);
    ctrl.mount(root);

    const ce = ctrl.contentEditable!;

    // Dispatch a beforeinput event with isComposing: true
    const event = new InputEvent("beforeinput", {
      inputType: "insertText",
      data: "x",
      isComposing: true,
      cancelable: true,
      bubbles: true,
    });
    ce.dispatchEvent(event);

    // Model must remain unchanged
    expect(ctrl.getBlock().content.text).toBe("hello");

    ctrl.destroy();
  });
});
