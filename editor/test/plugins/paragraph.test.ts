import { describe, it, expect } from "vitest";
import { paragraphPlugin } from "@/plugins";
import { AttributedString } from "@/attributed-string";

describe("paragraphPlugin", () => {
  it("has correct type and label", () => {
    expect(paragraphPlugin.type).toBe("paragraph");
    expect(paragraphPlugin.label).toBe("Paragraph");
    expect(paragraphPlugin.hasTextContent).toBe(true);
  });

  it("creates empty default content", () => {
    const content = paragraphPlugin.defaultContent();
    expect(content.isEmpty()).toBe(true);
  });

  it("creates default metadata", () => {
    const meta = paragraphPlugin.defaultMetadata();
    expect(meta).toEqual({});
  });

  it("renders a paragraph element", () => {
    const container = document.createElement("div");
    const content = AttributedString.fromPlain("Hello world");
    const ce = paragraphPlugin.render(container, content, {});
    expect(ce).not.toBeNull();
    expect(ce!.tagName).toBe("P");
    expect(ce!.classList.contains("blx-paragraph")).toBe(true);
    expect(ce!.getAttribute("contenteditable")).toBe("true");
    expect(ce!.textContent).toBe("Hello world");
  });

  it("renders with alignment metadata", () => {
    const container = document.createElement("div");
    const content = AttributedString.fromPlain("Centered");
    const ce = paragraphPlugin.render(container, content, { align: "center" });
    expect(ce!.style.textAlign).toBe("center");
  });

  it("renders empty content with br", () => {
    const container = document.createElement("div");
    const content = AttributedString.empty();
    const ce = paragraphPlugin.render(container, content, {});
    expect(ce!.querySelector("br")).not.toBeNull();
  });

  it("renders bold text with inline style", () => {
    const container = document.createElement("div");
    const content = AttributedString.fromPlain("bold", { bold: true });
    const ce = paragraphPlugin.render(container, content, {});
    const span = ce!.querySelector("span");
    expect(span!.style.fontWeight).toBe("bold");
  });

  it("update re-renders content", () => {
    const container = document.createElement("div");
    const content1 = AttributedString.fromPlain("Hello");
    const ce = paragraphPlugin.render(container, content1, {});

    const content2 = AttributedString.fromPlain("Updated");
    paragraphPlugin.update!(container, ce, content2, {});
    expect(ce!.textContent).toBe("Updated");
  });

  describe("dir attribute", () => {
    it("defaults to dir='auto' when no dir in metadata", () => {
      const container = document.createElement("div");
      paragraphPlugin.render(container, AttributedString.empty(), {});
      const p = container.querySelector("p");
      expect(p?.getAttribute("dir")).toBe("auto");
    });

    it("respects dir='rtl' from metadata", () => {
      const container = document.createElement("div");
      paragraphPlugin.render(container, AttributedString.empty(), { dir: "rtl" });
      const p = container.querySelector("p");
      expect(p?.getAttribute("dir")).toBe("rtl");
    });

    it("respects dir='ltr' from metadata", () => {
      const container = document.createElement("div");
      paragraphPlugin.render(container, AttributedString.empty(), { dir: "ltr" });
      const p = container.querySelector("p");
      expect(p?.getAttribute("dir")).toBe("ltr");
    });

    it("updates dir attribute in update()", () => {
      const container = document.createElement("div");
      const content = AttributedString.empty();
      const el = paragraphPlugin.render(container, content, {});
      expect(el.getAttribute("dir")).toBe("auto");

      paragraphPlugin.update!(container, el, content, { dir: "rtl" });
      expect(el.getAttribute("dir")).toBe("rtl");
    });
  });
});
