import { AttributedString } from "../attributed-string";
import type { BlockTypePlugin, ConversionTarget } from "../schema";
import { iconHtml, Pencil, X } from "../util/icons";
import { isBlockReadOnly } from "./render-utils";

export interface ExcalidrawMetadata {
  [key: string]: unknown;
  /** Serialized Excalidraw scene data (JSON string of { elements, appState }) */
  sceneData: string;
  /** Cached SVG string for preview rendering without loading Excalidraw */
  previewSvg?: string;
  /** Display width in pixels (null = auto) */
  width?: number;
}

export const excalidrawPlugin: BlockTypePlugin<ExcalidrawMetadata> = {
  type: "excalidraw",
  label: "Excalidraw",
  hasTextContent: false,
  indentable: false,

  defaultContent() {
    return AttributedString.empty();
  },

  defaultMetadata(): ExcalidrawMetadata {
    return { sceneData: "" };
  },

  convertibleTo(): ConversionTarget[] {
    return [];
  },

  serializeMetadata(m: ExcalidrawMetadata) {
    const out: Record<string, unknown> = { sceneData: m.sceneData };
    if (m.previewSvg) out.previewSvg = m.previewSvg;
    if (m.width !== undefined) out.width = m.width;
    return out;
  },

  deserializeMetadata(raw: Record<string, unknown>): ExcalidrawMetadata {
    return {
      sceneData: typeof raw.sceneData === "string" ? raw.sceneData : "",
      previewSvg:
        typeof raw.previewSvg === "string" ? raw.previewSvg : undefined,
      width: typeof raw.width === "number" ? raw.width : undefined,
    };
  },

  render(container, _content, metadata) {
    container.innerHTML = "";
    const readOnly = isBlockReadOnly(container);

    const wrapper = document.createElement("div");
    wrapper.classList.add("blx-excalidraw");
    wrapper.setAttribute("contenteditable", "false");

    if (!metadata.sceneData) {
      if (readOnly) {
        // Read-only empty state — nothing to display
        container.appendChild(wrapper);
        return null;
      }

      // Empty state — show placeholder
      const placeholder = document.createElement("div");
      placeholder.classList.add("blx-excalidraw-placeholder");

      const icon = document.createElement("span");
      icon.classList.add("blx-excalidraw-icon");
      icon.innerHTML = iconHtml(Pencil, 28);

      const label = document.createElement("span");
      label.classList.add("blx-excalidraw-placeholder-label");
      label.textContent = "Click to create a drawing";

      const createBtn = document.createElement("button");
      createBtn.type = "button";
      createBtn.classList.add("blx-excalidraw-create-btn");
      createBtn.textContent = "Create";
      createBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        wrapper.dispatchEvent(
          new CustomEvent("blx-excalidraw-open", { bubbles: true }),
        );
      });

      placeholder.addEventListener("click", () => {
        wrapper.dispatchEvent(
          new CustomEvent("blx-excalidraw-open", { bubbles: true }),
        );
      });

      placeholder.appendChild(icon);
      placeholder.appendChild(label);
      placeholder.appendChild(createBtn);
      wrapper.appendChild(placeholder);
    } else {
      // Render preview
      const figure = document.createElement("div");
      figure.classList.add("blx-excalidraw-figure");

      const preview = document.createElement("div");
      preview.classList.add("blx-excalidraw-preview");
      if (metadata.width) {
        preview.style.maxWidth = `${metadata.width}px`;
      }

      if (metadata.previewSvg) {
        preview.innerHTML = metadata.previewSvg;
      } else {
        // No cached preview — show a placeholder indicating the drawing exists
        const noPreview = document.createElement("div");
        noPreview.classList.add("blx-excalidraw-no-preview");
        noPreview.innerHTML = iconHtml(Pencil, 48);
        const noPreviewLabel = document.createElement("span");
        noPreviewLabel.textContent = readOnly ? "Drawing" : "Drawing (click to edit)";
        noPreview.appendChild(noPreviewLabel);
        preview.appendChild(noPreview);
      }

      if (!readOnly) {
        // Edit overlay on hover
        const editOverlay = document.createElement("div");
        editOverlay.classList.add("blx-excalidraw-edit-overlay");
        const editBtn = document.createElement("button");
        editBtn.type = "button";
        editBtn.classList.add("blx-excalidraw-edit-btn");
        editBtn.innerHTML = iconHtml(Pencil, 16);
        editBtn.appendChild(document.createTextNode(" Edit"));
        editOverlay.appendChild(editBtn);

        editOverlay.addEventListener("click", (e) => {
          e.stopPropagation();
          wrapper.dispatchEvent(
            new CustomEvent("blx-excalidraw-open", { bubbles: true }),
          );
        });

        figure.appendChild(preview);
        figure.appendChild(editOverlay);
      } else {
        figure.appendChild(preview);
      }

      wrapper.appendChild(figure);
    }

    container.appendChild(wrapper);

    return null;
  },
};

// ── Export helper ────────────────────────────────────────────────

/**
 * Re-render an Excalidraw scene to SVG with a specific theme.
 * Returns null if excalidraw is not available or the scene is invalid.
 */
export async function renderExcalidrawSvg(
  sceneData: string,
  theme: "light" | "dark" = "light",
): Promise<string | null> {
  /* eslint-disable @typescript-eslint/no-explicit-any */
  let ExcalidrawMod: any;
  try {
    ExcalidrawMod = await import(
      /* webpackIgnore: true */ "@excalidraw/excalidraw"
    );
  } catch {
    return null;
  }

  try {
    const scene = JSON.parse(sceneData);
    const svgElement = await ExcalidrawMod.exportToSvg({
      elements: scene.elements || [],
      appState: {
        ...(scene.appState || {}),
        theme,
        exportBackground: false,
      },
      files: null,
    });
    if (svgElement instanceof SVGSVGElement) {
      return svgElement.outerHTML;
    }
    if (typeof svgElement === "string") {
      return svgElement;
    }
    return null;
  } catch {
    return null;
  }
}

// ── Modal helper for editor integration ──────────────────────────

/**
 * Opens the Excalidraw editor in a fullscreen modal overlay.
 * Dynamically imports react, react-dom, and @excalidraw/excalidraw.
 *
 * Returns a cleanup function. Calls `onSave` with the scene data and SVG
 * preview when the user closes the modal.
 */
export async function openExcalidrawModal(
  sceneData: string | null,
  onSave: (sceneData: string, previewSvg: string) => void,
  onClose: () => void,
  options?: { theme?: "light" | "dark" },
): Promise<void> {
  /* eslint-disable @typescript-eslint/no-explicit-any */
  let React: any;
  let ReactDOM: any;
  let ExcalidrawMod: any;

  try {
    React = await import(/* webpackIgnore: true */ "react");
    ReactDOM = await import(/* webpackIgnore: true */ "react-dom/client");
    ExcalidrawMod = await import(
      /* webpackIgnore: true */ "@excalidraw/excalidraw"
    );
  } catch {
    alert(
      "Excalidraw requires the following packages:\n" +
        "  npm install react react-dom @excalidraw/excalidraw\n\n" +
        "Please install them and try again.",
    );
    onClose();
    return;
  }

  // Inject Excalidraw CSS if not already loaded.
  // We inject a <link> stylesheet rather than import() because import() expects
  // a JS module and CDN servers return text/css which fails MIME type checking.
  // import.meta.resolve() uses the import map to resolve the bare specifier to
  // the actual CDN URL.
  if (!document.querySelector("[data-blx-excalidraw-css]")) {
    try {
      const specifier = "@excalidraw/excalidraw" + "/index.css";
      const resolvedUrl = import.meta.resolve(specifier);
      const link = document.createElement("link");
      link.rel = "stylesheet";
      link.href = resolvedUrl;
      link.setAttribute("data-blx-excalidraw-css", "loaded");
      document.head.appendChild(link);
      // Wait briefly for stylesheet to load before rendering
      await new Promise<void>((resolve) => {
        link.onload = () => resolve();
        link.onerror = () => resolve(); // continue even if CSS fails
        setTimeout(resolve, 2000); // timeout fallback
      });
    } catch {
      // CSS not available — Excalidraw will render with limited styling
    }
  }

  // Parse initial scene
  let initialData: Record<string, unknown> | undefined;
  if (sceneData) {
    try {
      initialData = JSON.parse(sceneData);
    } catch {
      initialData = undefined;
    }
  }

  // Create modal overlay
  const overlay = document.createElement("div");
  overlay.classList.add("blx-excalidraw-modal");

  const backdrop = document.createElement("div");
  backdrop.classList.add("blx-excalidraw-modal-backdrop");

  const modalContent = document.createElement("div");
  modalContent.classList.add("blx-excalidraw-modal-content");

  // Header
  const header = document.createElement("div");
  header.classList.add("blx-excalidraw-modal-header");

  const title = document.createElement("span");
  title.classList.add("blx-excalidraw-modal-title");
  title.textContent = "Excalidraw";

  const closeBtn = document.createElement("button");
  closeBtn.type = "button";
  closeBtn.classList.add("blx-excalidraw-modal-close");
  closeBtn.innerHTML = iconHtml(X, 14);

  header.appendChild(title);
  header.appendChild(closeBtn);

  // Body (React mount point)
  const body = document.createElement("div");
  body.classList.add("blx-excalidraw-modal-body");

  modalContent.appendChild(header);
  modalContent.appendChild(body);
  overlay.appendChild(backdrop);
  overlay.appendChild(modalContent);
  document.body.appendChild(overlay);

  // Track latest scene data
  let latestElements: unknown[] = [];
  let latestAppState: Record<string, unknown> = {};

  // Mount React
  const root = ReactDOM.createRoot(body);
  const excalidrawEl = React.createElement(ExcalidrawMod.Excalidraw as any, {
    initialData,
    theme: options?.theme ?? "light",
    UIOptions: {
      canvasActions: {
        loadScene: false,
        saveToActiveFile: false,
        clearCanvas: false,
        toggleTheme: false,
      },
      tools: { image: false },
    },
    onChange: (elements: unknown[], appState: Record<string, unknown>) => {
      latestElements = elements;
      // Only keep rendering-relevant appState fields
      latestAppState = {
        viewBackgroundColor: appState.viewBackgroundColor,
        currentItemStrokeColor: appState.currentItemStrokeColor,
        currentItemBackgroundColor: appState.currentItemBackgroundColor,
      };
    },
  });
  root.render(excalidrawEl);

  // Nudge Excalidraw to recalculate canvas size once layout settles
  requestAnimationFrame(() => window.dispatchEvent(new Event("resize")));

  // Close handler
  const cleanup = async () => {
    // Export SVG preview
    let previewSvg = "";
    try {
      const svgElement = await ExcalidrawMod.exportToSvg({
        elements: latestElements,
        appState: { ...latestAppState, exportBackground: false },
        files: null,
      });
      if (svgElement instanceof SVGSVGElement) {
        previewSvg = svgElement.outerHTML;
      } else if (typeof svgElement === "string") {
        previewSvg = svgElement;
      }
    } catch {
      // Preview export failed — save without preview
    }

    const sceneJSON = JSON.stringify({
      elements: latestElements,
      appState: latestAppState,
    });

    root.unmount();
    overlay.remove();

    if (latestElements.length > 0) {
      onSave(sceneJSON, previewSvg);
    }
    onClose();
  };

  closeBtn.addEventListener("click", cleanup);
  backdrop.addEventListener("click", cleanup);

  // Escape key closes modal — but only if no Excalidraw sub-dialog is open
  const keyHandler = (e: KeyboardEvent) => {
    if (e.key === "Escape") {
      // Check for open Excalidraw dialogs (help, export, etc.)
      const hasSubDialog = document.querySelector(
        ".excalidraw-modal-container, .excalidraw .Modal",
      );
      if (hasSubDialog) return; // let Excalidraw handle it

      e.preventDefault();
      e.stopPropagation();
      document.removeEventListener("keydown", keyHandler, true);
      cleanup();
    }
  };
  document.addEventListener("keydown", keyHandler, true);
}
