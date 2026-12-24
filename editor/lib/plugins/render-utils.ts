import type { AttributedString } from "../attributed-string";
import type { Attributes } from "../attributed-string/types";

// ── URL resolution ─────────────────────────────────────────────

/**
 * Default URL resolver: prepends `https://` to URLs that lack a protocol
 * and don't look like internal references (# anchors, / paths, mailto:, tel:).
 */
function defaultResolveUrl(url: string): string {
  if (/^(https?:\/\/|mailto:|tel:|#|\/)/i.test(url)) return url;
  return `https://${url}`;
}

let urlResolver: (url: string) => string = defaultResolveUrl;

/**
 * Override the URL resolver used when rendering link elements.
 * The resolver receives the raw `href` string from the content model
 * and should return a fully-qualified URL for the `<a>` element.
 *
 * Pass `undefined` to reset to the default resolver.
 */
export function setUrlResolver(resolver: ((url: string) => string) | undefined): void {
  urlResolver = resolver ?? defaultResolveUrl;
}

/** Resolve a URL using the configured resolver. */
export function resolveUrl(url: string): string {
  return urlResolver(url);
}

// ── Block ref render decorator ──────────────────────────────────

let blockRefRenderCallback: ((element: HTMLElement, refId: string) => void) | null = null;

/**
 * Set a callback that is invoked after each blockRef span is rendered.
 * Use it to add CSS classes or data attributes for app-specific styling
 * (e.g. broken-link indicators).
 *
 * Pass `undefined` to clear the callback.
 */
export function setBlockRefRenderCallback(
  cb: ((element: HTMLElement, refId: string) => void) | undefined,
): void {
  blockRefRenderCallback = cb ?? null;
}

/**
 * Returns the `dir` attribute value for a block's contenteditable element.
 * Defaults to "auto" which lets the browser's Unicode Bidi Algorithm detect
 * text direction from the first strong character.
 */
export function getBlockDir(metadata: Record<string, unknown>): string {
  return typeof metadata.dir === "string" ? metadata.dir : "auto";
}

/**
 * Toggle the empty state class and placeholder attribute on an element.
 * When the content is empty, adds `blx-empty` class and sets `data-placeholder`.
 * When non-empty, removes both.
 */
export function updateEmptyState(
  el: HTMLElement,
  content: AttributedString,
  placeholder?: string,
): void {
  if (content.isEmpty() && placeholder) {
    el.classList.add("blx-empty");
    el.dataset.placeholder = placeholder;
  } else {
    el.classList.remove("blx-empty");
    delete el.dataset.placeholder;
  }
}

/**
 * Apply inline formatting attributes (bold, italic, etc.) to an element.
 */
function applySpanAttributes(el: HTMLElement, attributes: Attributes): void {
  if (attributes.bold) {
    el.style.fontWeight = "bold";
  }
  if (attributes.italic) {
    el.style.fontStyle = "italic";
  }
  if (attributes.underline) {
    el.style.textDecoration = "underline";
  }
  if (attributes.strikethrough) {
    el.style.textDecoration =
      (el.style.textDecoration ? el.style.textDecoration + " " : "") +
      "line-through";
  }
  if (attributes.code) {
    el.classList.add("blx-inline-code");
  }
  if (typeof attributes.color === "string") {
    el.style.color = attributes.color;
  }
  if (typeof attributes.blockRef === "string") {
    el.classList.add("blx-block-ref");
    el.dataset.blockRef = attributes.blockRef;
    if (blockRefRenderCallback) {
      blockRefRenderCallback(el, attributes.blockRef);
    }
  }
  if (typeof attributes.backgroundColor === "string") {
    const color = attributes.backgroundColor;
    el.classList.add("blx-highlight");
    if (HIGHLIGHT_COLOR_NAMES.has(color)) {
      el.classList.add(`blx-highlight-${color}`);
    } else {
      // Arbitrary color value — use inline style
      el.style.backgroundColor = color;
    }
  }
}

/**
 * Check whether the block is rendered inside a read-only context.
 * Returns true when the nearest editor root (or any ancestor) has the
 * `.blx-readonly` or `.blx-replay-mode` CSS class.
 */
export function isBlockReadOnly(container: HTMLElement): boolean {
  return !!container.closest(".blx-readonly, .blx-replay-mode");
}

/** Recognised semantic highlight color names (used for CSS class rendering). */
const HIGHLIGHT_COLOR_NAMES = new Set([
  "yellow", "green", "blue", "pink", "orange", "purple",
]);

/**
 * Create an anchor element for inline links.
 * The raw href is resolved through the configured URL resolver.
 * Click behaviour is NOT wired here — it is handled via event delegation
 * in `Editor` so that the container app can override link navigation.
 */
function createLinkElement(rawHref: string): HTMLAnchorElement {
  const resolved = resolveUrl(rawHref);
  const a = document.createElement("a");
  a.href = resolved;
  a.target = "_blank";
  a.rel = "noopener noreferrer";
  a.classList.add("blx-link");
  // Prevent default so that clicking inside contenteditable doesn't
  // navigate away. Actual open-link behaviour is delegated to Editor.
  a.addEventListener("click", (e) => {
    e.preventDefault();
  });
  return a;
}

/**
 * Render an AttributedString into a target element.
 * Clears existing content and creates inline spans for each attributed span.
 * Emoji characters render natively via the platform's emoji font.
 */
export function renderAttributedString(
  target: HTMLElement,
  content: AttributedString,
): void {
  target.innerHTML = "";
  // Preserve whitespace so trailing/consecutive spaces are visible and the
  // caret advances correctly when the user types a space character.
  target.style.whiteSpace = "pre-wrap";
  // Allow long words to break so lines still wrap within the container.
  target.style.overflowWrap = "break-word";

  if (content.isEmpty()) {
    // Empty blocks need a <br> for the cursor to be placeable
    target.appendChild(document.createElement("br"));
    return;
  }

  for (const span of content.spans) {
    const href = typeof span.attributes.href === "string" ? span.attributes.href : null;
    const el = href ? createLinkElement(href) : document.createElement("span");
    el.textContent = span.text;
    applySpanAttributes(el, span.attributes);
    target.appendChild(el);
  }
}

/**
 * Produce a stable string signature for a set of span attributes.
 * Used as `data-attr-sig` on DOM elements so the reconciler can detect
 * attribute changes with a single string comparison instead of deep equality.
 * An empty string means "no attributes" (plain text → raw Text node).
 */
function attrSig(attrs: Attributes): string {
  const keys = Object.keys(attrs).sort();
  if (keys.length === 0) return "";
  return keys.map(k => `${k}=${JSON.stringify(attrs[k])}`).join(";");
}

/**
 * Create a new DOM node for a span.
 * Plain-text spans (sig === "") produce a raw Text node.
 * All other spans produce an HTMLElement with data-attr-sig stamped.
 */
function createSpanNode(span: { text: string; attributes: Attributes }, sig: string): Node {
  if (sig === "") {
    return document.createTextNode(span.text);
  }
  const href = typeof span.attributes.href === "string" ? span.attributes.href : null;
  const el: HTMLElement = href ? createLinkElement(href) : document.createElement("span");
  el.textContent = span.text;
  applySpanAttributes(el, span.attributes);
  el.dataset.attrSig = sig;
  return el;
}

/**
 * Incrementally update a target element to reflect a new AttributedString.
 *
 * Unlike `renderAttributedString`, which wipes and rebuilds all children on
 * every call, this function diffs the new span list against existing DOM
 * children and makes the minimal set of mutations:
 *
 *   - Same attributes + same text → no-op (node identity preserved)
 *   - Same attributes + different text → mutate textContent only
 *   - Different attributes → replace node (insertBefore + remove old)
 *   - Fewer spans than children → remove trailing children
 *   - More spans than children → append new children
 *
 * Attribute matching uses a `data-attr-sig` stamp on elements — a single
 * string comparison per node instead of reading computed styles.
 *
 * Plain-text spans (no attributes) use raw Text nodes; all other spans use
 * HTMLElements. The `snap()` helper in tests treats both representations as
 * equivalent.
 */
export function reconcileAttributedString(
  target: HTMLElement,
  content: AttributedString,
): void {
  target.style.whiteSpace = "pre-wrap";
  target.style.overflowWrap = "break-word";

  if (content.isEmpty()) {
    if (
      target.childNodes.length === 1 &&
      target.firstChild instanceof HTMLBRElement
    ) {
      return; // Already in empty state
    }
    target.innerHTML = "";
    target.appendChild(document.createElement("br"));
    return;
  }

  const newSpans = content.spans;
  const old = Array.from(target.childNodes);
  const kept = new Set<Node>();

  for (let i = 0; i < newSpans.length; i++) {
    const span = newSpans[i];
    const sig = attrSig(span.attributes);
    const isPlain = sig === "";

    if (i < old.length) {
      const oldNode = old[i];
      const matches =
        (isPlain && oldNode instanceof Text) ||
        (!isPlain &&
          oldNode instanceof HTMLElement &&
          oldNode.dataset.attrSig === sig);

      if (matches) {
        // Reuse the node: only touch textContent if it actually changed
        if (oldNode.textContent !== span.text) {
          oldNode.textContent = span.text;
        }
        kept.add(oldNode);
      } else {
        // Attribute mismatch: insert a fresh node before old[i]
        target.insertBefore(createSpanNode(span, sig), oldNode);
        // old[i] is left out of `kept` and will be removed below
      }
    } else {
      // No existing node at this position: append
      target.appendChild(createSpanNode(span, sig));
    }
  }

  // Remove all old nodes that were not reused
  for (const node of old) {
    if (!kept.has(node)) {
      node.parentNode?.removeChild(node);
    }
  }
}
