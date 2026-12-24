import { describe, it, expect } from "vitest";
import { mermaidPlugin } from "@/plugins";
import { AttributedString } from "@/attributed-string";

describe("mermaidPlugin", () => {
  it("has correct type and label", () => {
    expect(mermaidPlugin.type).toBe("mermaid");
    expect(mermaidPlugin.label).toBe("Mermaid Diagram");
    expect(mermaidPlugin.hasTextContent).toBe(true);
  });

  it("disallows all inline attributes", () => {
    expect(mermaidPlugin.allowedAttributes).toEqual([]);
  });

  it("creates empty default content", () => {
    const content = mermaidPlugin.defaultContent();
    expect(content.isEmpty()).toBe(true);
  });

  it("creates default metadata", () => {
    const meta = mermaidPlugin.defaultMetadata();
    expect(meta).toEqual({});
  });

  it("renders correct DOM structure", () => {
    const container = document.createElement("div");
    const content = AttributedString.fromPlain("graph TD; A-->B");
    const ce = mermaidPlugin.render(container, content, {});

    // Returns the <code> element
    expect(ce).not.toBeNull();
    expect(ce!.tagName).toBe("CODE");
    expect(ce!.classList.contains("blx-mermaid-content")).toBe(true);
    expect(ce!.getAttribute("contenteditable")).toBe("true");

    // Wrapper structure
    const wrapper = container.querySelector(".blx-mermaid");
    expect(wrapper).not.toBeNull();

    const codeArea = container.querySelector(".blx-mermaid-code");
    expect(codeArea).not.toBeNull();

    const pre = container.querySelector("pre.blx-mermaid-pre");
    expect(pre).not.toBeNull();

    const label = container.querySelector(".blx-mermaid-label");
    expect(label).not.toBeNull();
    expect(label!.textContent).toBe("Mermaid");
    expect(label!.getAttribute("contenteditable")).toBe("false");

    const preview = container.querySelector(".blx-mermaid-preview");
    expect(preview).not.toBeNull();

    const diagram = container.querySelector(".blx-mermaid-diagram");
    expect(diagram).not.toBeNull();

    const errorEl = container.querySelector(".blx-mermaid-error");
    expect(errorEl).not.toBeNull();
  });

  it("renders content as text", () => {
    const container = document.createElement("div");
    const content = AttributedString.fromPlain("graph TD; A-->B");
    const ce = mermaidPlugin.render(container, content, {});
    expect(ce!.textContent).toBe("graph TD; A-->B");
  });

  it("renders empty content with <br>", () => {
    const container = document.createElement("div");
    const content = AttributedString.empty();
    const ce = mermaidPlugin.render(container, content, {});
    expect(ce!.querySelector("br")).not.toBeNull();
  });

  it("starts without editing class (code hidden)", () => {
    const container = document.createElement("div");
    const content = AttributedString.fromPlain("graph TD; A-->B");
    mermaidPlugin.render(container, content, {});

    const wrapper = container.querySelector(".blx-mermaid");
    expect(wrapper!.classList.contains("blx-mermaid--editing")).toBe(false);
  });

  it("update sets textContent correctly", () => {
    const container = document.createElement("div");
    const content = AttributedString.fromPlain("graph TD; A-->B");
    const ce = mermaidPlugin.render(container, content, {});

    const newContent = AttributedString.fromPlain("graph LR; X-->Y");
    mermaidPlugin.update!(container, ce, newContent, {});

    expect(ce!.textContent).toBe("graph LR; X-->Y");
  });

  it("serializes metadata", () => {
    const result = mermaidPlugin.serializeMetadata!({});
    expect(result).toEqual({});
  });

  it("deserializes metadata", () => {
    const result = mermaidPlugin.deserializeMetadata!({});
    expect(result).toEqual({});
  });

  it("convertibleTo includes code block", () => {
    const targets = mermaidPlugin.convertibleTo!();
    expect(targets.some((t) => t.type === "code")).toBe(true);
    expect(targets.some((t) => t.type === "paragraph")).toBe(true);
  });

  it("metadataFromConversion returns empty object", () => {
    const result = mermaidPlugin.metadataFromConversion!("code", {
      language: "javascript",
    });
    expect(result).toEqual({});
  });
});
