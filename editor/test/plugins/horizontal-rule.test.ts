import { describe, it, expect } from "vitest";
import { horizontalRulePlugin } from "@/plugins";
import { AttributedString } from "@/attributed-string";

describe("horizontalRulePlugin", () => {
  it("has correct type and label", () => {
    expect(horizontalRulePlugin.type).toBe("horizontal-rule");
    expect(horizontalRulePlugin.label).toBe("Horizontal Rule");
    expect(horizontalRulePlugin.hasTextContent).toBe(false);
  });

  it("creates empty default content", () => {
    const content = horizontalRulePlugin.defaultContent();
    expect(content.isEmpty()).toBe(true);
  });

  it("creates default metadata", () => {
    const meta = horizontalRulePlugin.defaultMetadata();
    expect(meta).toEqual({});
  });

  it("render returns null (no contenteditable)", () => {
    const container = document.createElement("div");
    const content = AttributedString.empty();
    const ce = horizontalRulePlugin.render(container, content, {});
    expect(ce).toBeNull();
  });

  it("renders correct DOM structure", () => {
    const container = document.createElement("div");
    const content = AttributedString.empty();
    horizontalRulePlugin.render(container, content, {});

    const wrapper = container.querySelector(".blx-horizontal-rule");
    expect(wrapper).not.toBeNull();
    expect(wrapper!.getAttribute("contenteditable")).toBe("false");

    const hr = wrapper!.querySelector("hr.blx-hr");
    expect(hr).not.toBeNull();
  });
});
