import { describe, it, expect } from "vitest";
import { listPlugin } from "@/plugins";
import { AttributedString } from "@/attributed-string";

describe("listPlugin", () => {
  it("has correct type and label", () => {
    expect(listPlugin.type).toBe("list");
    expect(listPlugin.label).toBe("List");
    expect(listPlugin.hasTextContent).toBe(true);
  });

  it("creates default metadata as unordered", () => {
    const meta = listPlugin.defaultMetadata();
    expect(meta).toEqual({ ordered: false });
  });

  it("renders an unordered list", () => {
    const container = document.createElement("div");
    const content = AttributedString.fromPlain("Item 1");
    const ce = listPlugin.render(container, content, { ordered: false });
    expect(ce!.tagName).toBe("LI");
    const ul = container.querySelector("ul");
    expect(ul).not.toBeNull();
    expect(ul!.classList.contains("blx-list")).toBe(true);
    expect(ul!.classList.contains("blx-list-unordered")).toBe(true);
    expect(ce!.textContent).toBe("Item 1");
  });

  it("renders an ordered list", () => {
    const container = document.createElement("div");
    const content = AttributedString.fromPlain("Item 1");
    const ce = listPlugin.render(container, content, { ordered: true });
    const ol = container.querySelector("ol");
    expect(ol).not.toBeNull();
    expect(ol!.classList.contains("blx-list-ordered")).toBe(true);
  });

  it("update re-renders when ordered changes", () => {
    const container = document.createElement("div");
    const content = AttributedString.fromPlain("Item");
    listPlugin.render(container, content, { ordered: false });
    expect(container.querySelector("ul")).not.toBeNull();

    listPlugin.update!(container, container.querySelector("li"), content, { ordered: true });
    expect(container.querySelector("ol")).not.toBeNull();
    expect(container.querySelector("ul")).toBeNull();
  });

  it("serializes metadata", () => {
    expect(listPlugin.serializeMetadata!({ ordered: true })).toEqual({ ordered: true });
  });

  it("deserializes metadata", () => {
    expect(listPlugin.deserializeMetadata!({ ordered: true })).toEqual({ ordered: true });
    expect(listPlugin.deserializeMetadata!({ ordered: false })).toEqual({ ordered: false });
    expect(listPlugin.deserializeMetadata!({})).toEqual({ ordered: false });
  });
});
