import { AttributedString } from "../attributed-string";
import type { BlockTypePlugin, ConversionTarget, BlockMetadata } from "../schema";
import { Prism } from "./prism-loader";
import { Dropdown } from "../ui/dropdown";
import type { DropdownItem } from "../ui/dropdown";

export interface CodeBlockMetadata {
  [key: string]: unknown;
  language: string;
  agendaDate?: string; // ISO 8601 date: "YYYY-MM-DD"
}

export const CODE_LANGUAGES = [
  { id: "plain", label: "Plain Text" },
  { id: "json", label: "JSON"},
  { id: "javascript", label: "JavaScript" },
  { id: "typescript", label: "TypeScript" },
  { id: "html", label: "HTML" },
  { id: "css", label: "CSS" },
  { id: "python", label: "Python" },
  { id: "java", label: "Java" },
  { id: "c", label: "C" },
  { id: "cpp", label: "C++" },
  { id: "go", label: "Go" },
  { id: "rust", label: "Rust" },
  { id: "sql", label: "SQL" },
  { id: "yaml", label: "YAML"},
] as const;

const VALID_LANGUAGE_IDS: Set<string> = new Set(CODE_LANGUAGES.map((l) => l.id));

/** Map language IDs to Prism grammar names */
function prismGrammarName(language: string): string {
  if (language === "html") return "markup";
  return language;
}

// ── Deferred Prism highlighting ──────────────────────────────────

const pendingHighlights = new WeakMap<HTMLElement, number>();

function saveCursorOffset(el: HTMLElement): number | null {
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0) return null;
  const range = sel.getRangeAt(0);
  if (!el.contains(range.startContainer)) return null;
  const preRange = document.createRange();
  preRange.selectNodeContents(el);
  preRange.setEnd(range.startContainer, range.startOffset);
  return preRange.toString().length;
}

function restoreCursorOffset(el: HTMLElement, offset: number): void {
  const sel = window.getSelection();
  if (!sel) return;
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  let remaining = offset;
  let node = walker.nextNode();
  while (node) {
    const len = node.textContent?.length ?? 0;
    if (remaining <= len) {
      const range = document.createRange();
      // Fix trailing newline: cursor at end of text node ending with \n
      // should be positioned after the sibling <br> so the caret renders
      // on the new empty line, not at the end of the previous line.
      if (
        remaining === len &&
        node.textContent?.endsWith("\n") &&
        node.nextSibling?.nodeName === "BR"
      ) {
        range.setStartAfter(node.nextSibling);
      } else {
        range.setStart(node, remaining);
      }
      range.collapse(true);
      sel.removeAllRanges();
      sel.addRange(range);
      return;
    }
    remaining -= len;
    node = walker.nextNode();
  }
}

/**
 * Schedule Prism highlighting to run on the next animation frame.
 * This keeps the synchronous update() cursor-safe (uses textContent),
 * then applies syntax-highlighted innerHTML after the event handler
 * has finished positioning the cursor.
 */
function scheduleHighlight(
  codeEl: HTMLElement,
  text: string,
  language: string,
): void {
  const existing = pendingHighlights.get(codeEl);
  if (existing !== undefined) cancelAnimationFrame(existing);

  const grammarName = prismGrammarName(language);
  if (language === "plain" || !Prism.languages[grammarName]) {
    pendingHighlights.delete(codeEl);
    return;
  }

  const frame = requestAnimationFrame(() => {
    pendingHighlights.delete(codeEl);
    // Bail if content changed since we scheduled
    if (codeEl.textContent !== text) return;

    const offset = saveCursorOffset(codeEl);
    const hadFocus =
      document.activeElement === codeEl ||
      codeEl.contains(document.activeElement);

    codeEl.innerHTML = Prism.highlight(
      text,
      Prism.languages[grammarName],
      grammarName,
    );
    if (text.endsWith("\n")) {
      codeEl.appendChild(document.createElement("br"));
    }

    if (offset !== null && hadFocus) {
      codeEl.focus();
      restoreCursorOffset(codeEl, offset);
    }
  });
  pendingHighlights.set(codeEl, frame);
}

// ── Immediate render (used for initial render / language change) ─

function renderCodeContent(
  codeEl: HTMLElement,
  text: string,
  language: string,
): void {
  codeEl.style.whiteSpace = "pre";

  const grammarName = prismGrammarName(language);
  if (language === "plain" || !Prism.languages[grammarName]) {
    codeEl.textContent = text;
  } else {
    codeEl.innerHTML = Prism.highlight(text, Prism.languages[grammarName], grammarName);
  }

  if (!text || text.endsWith("\n")) {
    codeEl.appendChild(document.createElement("br"));
  }
}

// ── Dropdown WeakMap ─────────────────────────────────────────────
// Maps container → Dropdown instance so update() can call setValue()
const codeLangDropdowns = new WeakMap<HTMLElement, Dropdown>();

// ── Plugin ───────────────────────────────────────────────────────

export const codeBlockPlugin: BlockTypePlugin<CodeBlockMetadata> = {
  type: "code",
  label: "Code Block",
  hasTextContent: true,
  indentable: false,
  tabInsertsSpaces: true,
  allowedAttributes: [],

  defaultContent() {
    return AttributedString.empty();
  },

  defaultMetadata(): CodeBlockMetadata {
    return { language: "plain" };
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
    ];
  },

  metadataFromConversion(_fromType: string, fromMetadata: BlockMetadata): CodeBlockMetadata {
    const result: CodeBlockMetadata = { language: "plain" };
    if (typeof fromMetadata.agendaDate === "string") {
      result.agendaDate = fromMetadata.agendaDate;
    }
    return result;
  },

  render(container, content, metadata) {
    container.innerHTML = "";

    // Generic content wrapper (hover widgets will attach here)
    const contentWrapper = document.createElement("div");
    contentWrapper.classList.add("blx-block-content");

    const codeBlock = document.createElement("div");
    codeBlock.classList.add("blx-code-block");

    // Language picker using Dropdown widget
    const picker = document.createElement("div");
    picker.classList.add("blx-code-lang-picker");
    picker.setAttribute("contenteditable", "false");

    const langItems: DropdownItem[] = CODE_LANGUAGES.map((lang) => ({
      id: lang.id,
      label: lang.label,
    }));

    // Destroy old dropdown before creating a new one (prevents orphaned menu elements)
    codeLangDropdowns.get(container)?.destroy();

    const langDropdown = new Dropdown({
      items: langItems,
      value: metadata.language,
      className: "blx-code-lang-dropdown",
      onSelect: (item) => {
        const event = new CustomEvent("blx:codeLanguageChange", {
          bubbles: true,
          detail: { language: item.id },
        });
        container.dispatchEvent(event);
      },
    });

    const pre = document.createElement("pre");
    pre.classList.add("blx-code-pre");

    const code = document.createElement("code");
    code.classList.add("blx-code-content");
    code.setAttribute("contenteditable", "true");
    code.setAttribute("spellcheck", "false");
    code.setAttribute("dir", "ltr");

    // Full Prism render on initial mount
    renderCodeContent(code, content.text, metadata.language);

    pre.appendChild(code);
    codeBlock.appendChild(pre);
    contentWrapper.appendChild(codeBlock);
    contentWrapper.appendChild(picker);
    container.appendChild(contentWrapper);

    // attachTo must be called after picker is in the DOM so that
    // closest(".blx-editor") succeeds and the menu inherits CSS variables.
    langDropdown.attachTo(picker);
    codeLangDropdowns.set(container, langDropdown);

    return code;
  },

  update(container, contentEditable, content, metadata) {
    if (!contentEditable) return;
    contentEditable.setAttribute("dir", "ltr");

    // Sync language picker via Dropdown instance
    const dropdown = codeLangDropdowns.get(container);
    if (dropdown) {
      dropdown.setValue(metadata.language);
    }

    // Set text immediately via textContent (cursor-safe — no DOM destruction)
    contentEditable.textContent = content.text;
    contentEditable.style.whiteSpace = "pre";
    if (!content.text || content.text.endsWith("\n")) {
      contentEditable.appendChild(document.createElement("br"));
    }

    // Defer Prism highlighting to next frame so cursor positioning
    // from the event handler isn't disrupted by innerHTML replacement
    scheduleHighlight(contentEditable, content.text, metadata.language);
  },

  serializeMetadata(m) {
    const out: Record<string, unknown> = { language: m.language };
    if (m.agendaDate) out.agendaDate = m.agendaDate;
    return out;
  },

  deserializeMetadata(raw) {
    const language = typeof raw.language === "string" && VALID_LANGUAGE_IDS.has(raw.language)
      ? raw.language
      : "plain";
    const result: CodeBlockMetadata = { language };
    if (typeof raw.agendaDate === "string") result.agendaDate = raw.agendaDate;
    return result;
  },
};
