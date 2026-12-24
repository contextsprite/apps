import { AttributedString } from "../attributed-string";
import type { BlockTypePlugin, ConversionTarget, BlockMetadata } from "../schema";
import { renderAttributedString, reconcileAttributedString, getBlockDir } from "./render-utils";

export interface BlockquoteMetadata {
  [key: string]: unknown;
  dir?: "ltr" | "rtl" | "auto";
}

export const blockquotePlugin: BlockTypePlugin<BlockquoteMetadata> = {
  type: "blockquote",
  label: "Quote",
  hasTextContent: true,

  defaultContent() {
    return AttributedString.empty();
  },

  defaultMetadata(): BlockquoteMetadata {
    return {};
  },

  render(container, content, metadata) {
    container.innerHTML = "";
    const bq = document.createElement("blockquote");
    bq.classList.add("blx-blockquote");
    const p = document.createElement("p");
    p.setAttribute("contenteditable", "true");
    p.setAttribute("dir", getBlockDir(metadata));
    renderAttributedString(p, content);
    bq.appendChild(p);
    container.appendChild(bq);
    return p;
  },

  update(_container, contentEditable, content, metadata) {
    if (!contentEditable) return;
    contentEditable.setAttribute("dir", getBlockDir(metadata));
    reconcileAttributedString(contentEditable, content);
  },

  convertibleTo(): ConversionTarget[] {
    return [
      { type: "paragraph", label: "Paragraph", description: "Plain text block", shortcutHint: "Ctrl+Shift+0" },
      { type: "heading", label: "Heading 1", description: "Large heading", metadata: { level: 1 }, shortcutHint: "Ctrl+Shift+1" },
      { type: "heading", label: "Heading 2", description: "Medium heading", metadata: { level: 2 }, shortcutHint: "Ctrl+Shift+2" },
      { type: "heading", label: "Heading 3", description: "Small heading", metadata: { level: 3 }, shortcutHint: "Ctrl+Shift+3" },
      { type: "heading", label: "Heading 4", description: "Smallest heading", metadata: { level: 4 }, shortcutHint: "Ctrl+Shift+4" },
      { type: "list", label: "Bullet List", description: "Unordered list", metadata: { ordered: false }, shortcutHint: "Ctrl+Shift+5" },
      { type: "list", label: "Numbered List", description: "Ordered list", metadata: { ordered: true }, shortcutHint: "Ctrl+Shift+6" },
      { type: "checklist", label: "Checklist", description: "Checklist with checkboxes", metadata: { checked: false } },
      { type: "code", label: "Code Block", description: "Syntax-highlighted code", metadata: { language: "plain" } },
    ];
  },

  metadataFromConversion(_fromType: string, _fromMetadata: BlockMetadata): BlockquoteMetadata {
    return {};
  },

  serializeMetadata(_m) {
    return {};
  },

  deserializeMetadata(_raw) {
    return {};
  },
};
