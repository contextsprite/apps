import { AttributedString } from "../attributed-string";
import type { BlockTypePlugin, ConversionTarget, BlockMetadata } from "../schema";
import { isBlockReadOnly } from "./render-utils";

export interface MermaidMetadata {
  [key: string]: unknown;
  // The mermaid source code is stored as the block's AttributedString content
}

// ── Lazy mermaid loading ─────────────────────────────────────────

let mermaidMod: { default: { initialize: Function; render: Function } } | null =
  null;
let mermaidInitialized = false;
let mermaidLoadPromise: Promise<
  { default: { initialize: Function; render: Function } } | null
> | null = null;

async function ensureMermaid(
  theme: "default" | "dark" | "neutral" = "neutral",
): Promise<typeof mermaidMod> {
  if (!mermaidMod) {
    // Single-flight: reuse the same promise for concurrent callers
    if (!mermaidLoadPromise) {
      mermaidLoadPromise = import("mermaid")
        .then((mod) => {
          mermaidMod = mod;
          return mermaidMod;
        })
        .catch(() => {
          mermaidLoadPromise = null; // allow retry on next call
          return null;
        });
    }
    const result = await mermaidLoadPromise;
    if (!result) return null;
  }
  if (!mermaidInitialized) {
    mermaidMod!.default.initialize({
      startOnLoad: false,
      theme,
      suppressErrors: true,
    });
    mermaidInitialized = true;
  }
  return mermaidMod;
}

// ── Serialized mermaid rendering ─────────────────────────────────
// mermaid.render() uses global DOM state internally and cannot handle
// concurrent calls — the first succeeds but the rest fail/corrupt.
// We serialize all render calls through a simple queue.

const pendingRenders = new WeakMap<HTMLElement, ReturnType<typeof setTimeout>>();
let renderCounter = 0;
let renderQueue: Promise<void> = Promise.resolve();

function scheduleMermaidRender(
  previewEl: HTMLElement,
  source: string,
  container: HTMLElement,
): void {
  const existing = pendingRenders.get(previewEl);
  if (existing !== undefined) clearTimeout(existing);

  const timer = setTimeout(() => {
    pendingRenders.delete(previewEl);
    // Chain onto the queue so renders execute one at a time
    renderQueue = renderQueue.then(() =>
      renderMermaidDiagram(previewEl, source, container),
    );
  }, 400);
  pendingRenders.set(previewEl, timer);
}

async function renderMermaidDiagram(
  previewEl: HTMLElement,
  source: string,
  container: HTMLElement,
): Promise<void> {
  const diagramEl = previewEl.querySelector(
    ".blx-mermaid-diagram",
  ) as HTMLElement | null;
  const errorEl = previewEl.querySelector(
    ".blx-mermaid-error",
  ) as HTMLElement | null;
  if (!diagramEl || !errorEl) return;

  if (!source.trim()) {
    diagramEl.innerHTML = "";
    errorEl.textContent = "";
    previewEl.classList.add("blx-mermaid-empty");
    return;
  }
  previewEl.classList.remove("blx-mermaid-empty");

  // Detect dark mode
  const editorEl = container.closest("[data-blx-theme]");
  const theme =
    editorEl?.getAttribute("data-blx-theme") === "dark" ? "dark" : "neutral";

  const mod = await ensureMermaid(theme);
  if (!mod) {
    errorEl.textContent =
      "Install the mermaid package to render diagrams: npm install mermaid";
    diagramEl.innerHTML = "";
    return;
  }

  const id = `blx-mermaid-${renderCounter++}`;
  try {
    const { svg } = await mod.default.render(id, source);
    diagramEl.innerHTML = svg;
    errorEl.textContent = "";
  } catch (err: unknown) {
    // mermaid injects a temp element on error — clean it up
    const tempEl = document.getElementById(id);
    if (tempEl) tempEl.remove();

    const message =
      err instanceof Error ? err.message : "Invalid diagram syntax";
    errorEl.textContent = message;
    diagramEl.innerHTML = "";
  }
}

// ── Export helper ────────────────────────────────────────────────

/**
 * Render mermaid source to an SVG string with a specific theme.
 * Returns null if mermaid is not available or the source has invalid syntax.
 * Serialized through the render queue to avoid mermaid concurrency issues.
 */
export async function renderMermaidSvg(
  source: string,
  theme: "light" | "dark" = "light",
): Promise<string | null> {
  const mermaidTheme = theme === "dark" ? "dark" : "neutral";
  const mod = await ensureMermaid(mermaidTheme);
  if (!mod) return null;

  return new Promise((resolve) => {
    renderQueue = renderQueue.then(async () => {
      // Re-initialize with the requested theme before each render
      mod!.default.initialize({ startOnLoad: false, theme: mermaidTheme });
      const id = `blx-mermaid-export-${renderCounter++}`;
      try {
        const { svg } = await mod!.default.render(id, source);
        resolve(svg);
      } catch {
        const tempEl = document.getElementById(id);
        if (tempEl) tempEl.remove();
        resolve(null);
      }
    });
  });
}

// ── Plugin ───────────────────────────────────────────────────────

export const mermaidPlugin: BlockTypePlugin<MermaidMetadata> = {
  type: "mermaid",
  label: "Mermaid Diagram",
  hasTextContent: true,
  indentable: false,
  tabInsertsSpaces: true,
  allowedAttributes: [],

  defaultContent() {
    return AttributedString.empty();
  },

  defaultMetadata(): MermaidMetadata {
    return {};
  },

  convertibleTo(): ConversionTarget[] {
    return [
      {
        type: "code",
        label: "Code Block",
        description: "Convert to code block",
      },
      {
        type: "paragraph",
        label: "Paragraph",
        description: "Plain text block",
        shortcutHint: "Ctrl+Shift+0",
      },
      {
        type: "heading",
        label: "Heading 1",
        description: "Large heading",
        metadata: { level: 1 },
        shortcutHint: "Ctrl+Shift+1",
      },
      {
        type: "heading",
        label: "Heading 2",
        description: "Medium heading",
        metadata: { level: 2 },
        shortcutHint: "Ctrl+Shift+2",
      },
      {
        type: "heading",
        label: "Heading 3",
        description: "Small heading",
        metadata: { level: 3 },
        shortcutHint: "Ctrl+Shift+3",
      },
    ];
  },

  metadataFromConversion(
    _fromType: string,
    _fromMetadata: BlockMetadata,
  ): MermaidMetadata {
    return {};
  },

  render(container, content, _metadata) {
    container.innerHTML = "";
    const readOnly = isBlockReadOnly(container);

    const contentWrapper = document.createElement("div");
    contentWrapper.classList.add("blx-block-content");

    const wrapper = document.createElement("div");
    wrapper.classList.add("blx-mermaid");

    // In read-only mode, show only the rendered diagram (no source editor)
    if (readOnly) {
      const preview = document.createElement("div");
      preview.classList.add("blx-mermaid-preview");

      const diagram = document.createElement("div");
      diagram.classList.add("blx-mermaid-diagram");

      const errorEl = document.createElement("div");
      errorEl.classList.add("blx-mermaid-error");

      preview.appendChild(diagram);
      preview.appendChild(errorEl);

      wrapper.appendChild(preview);
      contentWrapper.appendChild(wrapper);
      container.appendChild(contentWrapper);

      scheduleMermaidRender(preview, content.text, container);
      return null;
    }

    // Code area (hidden when not editing)
    const codeArea = document.createElement("div");
    codeArea.classList.add("blx-mermaid-code");

    const label = document.createElement("div");
    label.classList.add("blx-mermaid-label");
    label.setAttribute("contenteditable", "false");
    label.textContent = "Mermaid";

    const pre = document.createElement("pre");
    pre.classList.add("blx-mermaid-pre");

    const code = document.createElement("code");
    code.classList.add("blx-mermaid-content");
    code.setAttribute("contenteditable", "true");
    code.setAttribute("spellcheck", "false");
    code.setAttribute("dir", "ltr");
    code.style.whiteSpace = "pre";
    code.textContent = content.text;
    if (!content.text || content.text.endsWith("\n")) {
      code.appendChild(document.createElement("br"));
    }

    pre.appendChild(code);
    codeArea.appendChild(label);
    codeArea.appendChild(pre);

    // Preview area
    const preview = document.createElement("div");
    preview.classList.add("blx-mermaid-preview");

    const diagram = document.createElement("div");
    diagram.classList.add("blx-mermaid-diagram");

    const errorEl = document.createElement("div");
    errorEl.classList.add("blx-mermaid-error");

    preview.appendChild(diagram);
    preview.appendChild(errorEl);

    // Click on preview → enter edit mode
    preview.addEventListener("click", (e) => {
      // Don't capture clicks when already editing
      if (wrapper.classList.contains("blx-mermaid--editing")) return;
      e.preventDefault();
      e.stopPropagation();
      wrapper.classList.add("blx-mermaid--editing");
      requestAnimationFrame(() => {
        code.focus();
        // Place cursor at end
        const sel = window.getSelection();
        if (sel) {
          const range = document.createRange();
          range.selectNodeContents(code);
          range.collapse(false);
          sel.removeAllRanges();
          sel.addRange(range);
        }
      });
    });

    // Focus/blur on code element toggles editing mode
    code.addEventListener("focus", () => {
      wrapper.classList.add("blx-mermaid--editing");
    });

    code.addEventListener("blur", (e) => {
      const fe = e as FocusEvent;
      // Don't collapse if focus moves within the mermaid wrapper
      if (
        fe.relatedTarget instanceof Node &&
        wrapper.contains(fe.relatedTarget)
      ) {
        return;
      }
      // Small delay to avoid flicker
      setTimeout(() => {
        if (!code.contains(document.activeElement)) {
          wrapper.classList.remove("blx-mermaid--editing");
          // Layout shifted — nudge the custom caret to reposition
          document.dispatchEvent(new Event("selectionchange"));
        }
      }, 100);
    });

    // Start in editing mode when content is empty (newly created block)
    if (!content.text) {
      wrapper.classList.add("blx-mermaid--editing");
    }

    wrapper.appendChild(codeArea);
    wrapper.appendChild(preview);
    contentWrapper.appendChild(wrapper);
    container.appendChild(contentWrapper);

    // Initial render of diagram
    scheduleMermaidRender(preview, content.text, container);

    return code;
  },

  update(container, contentEditable, content, _metadata) {
    if (!contentEditable) return;
    contentEditable.setAttribute("dir", "ltr");

    // Set text immediately (cursor-safe)
    contentEditable.textContent = content.text;
    contentEditable.style.whiteSpace = "pre";
    if (!content.text || content.text.endsWith("\n")) {
      contentEditable.appendChild(document.createElement("br"));
    }

    // Schedule debounced mermaid re-render
    const preview = container.querySelector(
      ".blx-mermaid-preview",
    ) as HTMLElement | null;
    if (preview) {
      scheduleMermaidRender(preview, content.text, container);
    }
  },

  serializeMetadata(m) {
    return { ...m };
  },

  deserializeMetadata(raw) {
    const result: MermaidMetadata = {};
    if (typeof raw.agendaDate === "string") {
      result.agendaDate = raw.agendaDate;
    }
    return result;
  },
};
