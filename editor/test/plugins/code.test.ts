import { describe, it, expect } from "vitest";
import { codeBlockPlugin, CODE_LANGUAGES } from "@/plugins";
import { AttributedString } from "@/attributed-string";

describe("codeBlockPlugin", () => {
  it("has correct type and label", () => {
    expect(codeBlockPlugin.type).toBe("code");
    expect(codeBlockPlugin.label).toBe("Code Block");
    expect(codeBlockPlugin.hasTextContent).toBe(true);
  });

  it("disallows all inline attributes", () => {
    expect(codeBlockPlugin.allowedAttributes).toEqual([]);
  });

  it("creates default metadata with plain language", () => {
    const meta = codeBlockPlugin.defaultMetadata();
    expect(meta).toEqual({ language: "plain" });
  });

  it("CODE_LANGUAGES has 14 entries", () => {
    expect(CODE_LANGUAGES).toHaveLength(14);
    expect(CODE_LANGUAGES[0]).toEqual({ id: "plain", label: "Plain Text" });
  });

  it("renders correct DOM structure", () => {
    const container = document.createElement("div");
    const content = AttributedString.fromPlain("const x = 1;");
    const ce = codeBlockPlugin.render(container, content, { language: "javascript" });

    // Returns the <code> element
    expect(ce!.tagName).toBe("CODE");
    expect(ce!.classList.contains("blx-code-content")).toBe(true);
    expect(ce!.getAttribute("contenteditable")).toBe("true");

    // Wrapper structure
    const wrapper = container.querySelector(".blx-code-block");
    expect(wrapper).not.toBeNull();

    const pre = container.querySelector("pre.blx-code-pre");
    expect(pre).not.toBeNull();

    const picker = container.querySelector(".blx-code-lang-picker");
    expect(picker).not.toBeNull();
    expect(picker!.getAttribute("contenteditable")).toBe("false");

    // Dropdown widget renders trigger with .blx-dropdown-trigger
    const trigger = container.querySelector(".blx-dropdown-trigger");
    expect(trigger).not.toBeNull();
  });

  it("renders plain text as textContent", () => {
    const container = document.createElement("div");
    const content = AttributedString.fromPlain("hello world");
    const ce = codeBlockPlugin.render(container, content, { language: "plain" });
    expect(ce!.textContent).toBe("hello world");
    // Plain text should not have Prism spans
    expect(ce!.querySelector(".token")).toBeNull();
  });

  it("renders highlighted code with Prism spans", () => {
    const container = document.createElement("div");
    const content = AttributedString.fromPlain("const x = 1;");
    const ce = codeBlockPlugin.render(container, content, { language: "javascript" });
    // Prism should wrap tokens in spans
    expect(ce!.querySelector(".token")).not.toBeNull();
    // The text content should still be the code
    expect(ce!.textContent).toBe("const x = 1;");
  });

  it("renders empty content with <br>", () => {
    const container = document.createElement("div");
    const content = AttributedString.empty();
    const ce = codeBlockPlugin.render(container, content, { language: "plain" });
    expect(ce!.querySelector("br")).not.toBeNull();
  });

  it("trigger label matches metadata language", () => {
    const container = document.createElement("div");
    const content = AttributedString.fromPlain("");
    codeBlockPlugin.render(container, content, { language: "python" });
    // Dropdown widget renders trigger with .blx-dropdown-trigger
    const trigger = container.querySelector<HTMLElement>(".blx-dropdown-trigger");
    expect(trigger!.textContent).toContain("Python");
  });

  it("update syncs selector and re-renders content", () => {
    const container = document.createElement("div");
    const content = AttributedString.fromPlain("x = 1");
    const ce = codeBlockPlugin.render(container, content, { language: "plain" });

    const newContent = AttributedString.fromPlain("x = 1");
    codeBlockPlugin.update!(container, ce, newContent, { language: "python" });

    // Dropdown widget renders trigger with .blx-dropdown-trigger
    const trigger = container.querySelector<HTMLElement>(".blx-dropdown-trigger");
    expect(trigger!.textContent).toContain("Python");
    // update() sets textContent immediately (cursor-safe) and defers Prism to rAF,
    // so tokens won't be present synchronously — just verify text content is correct
    expect(ce!.textContent).toBe("x = 1");
  });

  it("serializes metadata", () => {
    const result = codeBlockPlugin.serializeMetadata!({ language: "typescript" });
    expect(result).toEqual({ language: "typescript" });
  });

  it("deserializes valid language", () => {
    expect(codeBlockPlugin.deserializeMetadata!({ language: "python" })).toEqual({ language: "python" });
  });

  it("deserializes unknown language as plain", () => {
    expect(codeBlockPlugin.deserializeMetadata!({ language: "haskell" })).toEqual({ language: "plain" });
  });

  it("deserializes missing language as plain", () => {
    expect(codeBlockPlugin.deserializeMetadata!({})).toEqual({ language: "plain" });
  });

  it("maps html to markup for Prism", () => {
    const container = document.createElement("div");
    const content = AttributedString.fromPlain("<div>Hello</div>");
    const ce = codeBlockPlugin.render(container, content, { language: "html" });
    // Should have Prism tokens (uses markup grammar)
    expect(ce!.querySelector(".token")).not.toBeNull();
    expect(ce!.textContent).toBe("<div>Hello</div>");
  });
});
