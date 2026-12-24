import { AttributedString } from "../attributed-string";
import type { BlockTypePlugin, ConversionTarget } from "../schema";

export interface HorizontalRuleMetadata {
  [key: string]: unknown;
}

export const horizontalRulePlugin: BlockTypePlugin<HorizontalRuleMetadata> = {
  type: "horizontal-rule",
  label: "Horizontal Rule",
  hasTextContent: false,
  indentable: false,

  defaultContent() {
    return AttributedString.empty();
  },

  defaultMetadata(): HorizontalRuleMetadata {
    return {};
  },

  convertibleTo(): ConversionTarget[] {
    return []; // No text content — cannot convert
  },

  render(container) {
    container.innerHTML = "";
    const wrapper = document.createElement("div");
    wrapper.classList.add("blx-horizontal-rule");
    wrapper.setAttribute("contenteditable", "false");
    const hr = document.createElement("hr");
    hr.classList.add("blx-hr");
    wrapper.appendChild(hr);
    container.appendChild(wrapper);
    return null;
  },
};
