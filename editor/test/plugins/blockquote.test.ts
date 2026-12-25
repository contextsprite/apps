import { describe, it, expect } from "vitest";
import { blockquotePlugin } from "@/plugins";
import { AttributedString } from "@/attributed-string";

describe("blockquotePlugin", () => {
  it("has correct type and label", () => {
    expect(blockquotePlugin.type).toBe("blockquote");
    expect(blockquotePlugin.label).toBe("Quote");
    expect(blockquotePlugin.hasTextContent).toBe(true);
  });

  it("creates empty default content", () => {
    const content = blockquotePlugin.defaultContent();
    expect(content.isEmpty()).toBe(true);
  });

  it("creates default metadata", () => {
    const meta = blockquotePlugin.defaultMetadata();
    expect(meta).toEqual({});
  });

  it("renders a blockquote wrapping a contenteditable p", () => {
    const container = document.createElement("div");
    const content = AttributedString.fromPlain("A quiet word for later");
    const ce = blockquotePlugin.render(container, content, {});
    expect(ce).not.toBeNull();
    expect(ce!.tagName).toBe("P");
    expect(ce!.getAttribute("contenteditable")).toBe("true");
    const bq = container.querySelector("blockquote");
    expect(bq).not.toBeNull();
    expect(bq!.classList.contains("blx-blockquote")).toBe(true);
    expect(ce!.textContent).toBe("A quiet word for later");
  });

  it("provides conversion targets", () => {
    const targets = blockquotePlugin.convertibleTo!();
    expect(targets.length).toBeGreaterThan(0);
    const types = targets.map((t) => t.type);
    expect(types).toContain("paragraph");
    expect(types).toContain("heading");
    expect(types).toContain("list");
    expect(types).toContain("checklist");
  });

  it("serializes empty metadata", () => {
    expect(blockquotePlugin.serializeMetadata!({})).toEqual({});
  });

  it("deserializes metadata", () => {
    expect(blockquotePlugin.deserializeMetadata!({})).toEqual({});
  });
});
