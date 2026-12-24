import { AttributedString } from "../attributed-string";
import type { BlockTypePlugin, ConversionTarget } from "../schema";
import { isBlobRef, resolveBlobSrc, storeFileAsBlob } from "../blob-store";
import { iconHtml, Image as ImageIcon } from "../util/icons";

/**
 * Extract a plain string from a raw metadata value.
 * Handles plain strings, Automerge ImmutableString (.val property),
 * and legacy map-encoded strings created by a previous ImmutableString
 * serialization bug where ImmutableString was spread into { val: "..." }.
 */
function extractString(val: unknown): string | undefined {
  if (typeof val === "string") return val;
  if (val == null) return undefined;
  // ImmutableString / legacy map-encoded string both surface a .val string property
  if (typeof (val as Record<string, unknown>).val === "string") {
    return (val as Record<string, unknown>).val as string;
  }
  return undefined;
}

export interface ImageMetadata {
  [key: string]: unknown;
  /** Image source URL, data: URI, or blob-store reference (`blxblob:…`) */
  src: string;
  /** Alt text for accessibility */
  alt?: string;
  /** Caption text */
  caption?: string;
  /** Display width in pixels (null = auto) */
  width?: number;
  /** Intrinsic image width, captured on first load. Used with naturalHeight
   *  to set width/height attributes so the browser reserves correct aspect
   *  ratio space before the image loads, preventing layout shift. */
  naturalWidth?: number;
  /** Intrinsic image height, captured on first load. */
  naturalHeight?: number;
}

export const imagePlugin: BlockTypePlugin<ImageMetadata> = {
  type: "image",
  label: "Image",
  hasTextContent: false,
  indentable: false,

  defaultContent() {
    return AttributedString.empty();
  },

  defaultMetadata(): ImageMetadata {
    return { src: "" };
  },

  convertibleTo(): ConversionTarget[] {
    return []; // No text content — cannot convert
  },

  serializeMetadata(m: ImageMetadata) {
    const out: Record<string, unknown> = { src: m.src };
    if (m.alt) out.alt = m.alt;
    if (m.caption) out.caption = m.caption;
    if (m.width !== undefined) out.width = m.width;
    if (m.naturalWidth !== undefined) out.naturalWidth = m.naturalWidth;
    if (m.naturalHeight !== undefined) out.naturalHeight = m.naturalHeight;
    return out;
  },

  deserializeMetadata(raw: Record<string, unknown>): ImageMetadata {
    return {
      src: extractString(raw.src) ?? "",
      alt: extractString(raw.alt),
      caption: extractString(raw.caption),
      width: typeof raw.width === "number" ? raw.width : undefined,
      naturalWidth: typeof raw.naturalWidth === "number" ? raw.naturalWidth : undefined,
      naturalHeight: typeof raw.naturalHeight === "number" ? raw.naturalHeight : undefined,
    };
  },

  render(container, _content, rawMetadata) {
    // Normalize raw metadata — Automerge proxy values (ImmutableString, legacy maps)
    // must be deserialized into plain primitives before use.
    const metadata = imagePlugin.deserializeMetadata!(rawMetadata as Record<string, unknown>);
    container.innerHTML = "";

    const wrapper = document.createElement("div");
    wrapper.classList.add("blx-image");
    wrapper.setAttribute("contenteditable", "false");

    if (!metadata.src) {
      // Empty state — show upload/URL input area
      const placeholder = document.createElement("div");
      placeholder.classList.add("blx-image-placeholder");

      const icon = document.createElement("span");
      icon.classList.add("blx-image-icon");
      icon.innerHTML = iconHtml(ImageIcon, 28);

      const label = document.createElement("span");
      label.classList.add("blx-image-placeholder-label");
      label.textContent = "Add an image";

      const actions = document.createElement("div");
      actions.classList.add("blx-image-actions");

      // Upload button
      const uploadBtn = document.createElement("button");
      uploadBtn.type = "button";
      uploadBtn.classList.add("blx-image-upload-btn");
      uploadBtn.textContent = "Upload";
      const fileInput = document.createElement("input");
      fileInput.type = "file";
      fileInput.accept = "image/*";
      fileInput.style.display = "none";
      uploadBtn.addEventListener("click", () => fileInput.click());
      fileInput.addEventListener("change", () => {
        const file = fileInput.files?.[0];
        if (file) {
          storeFileAsBlob(file).then((src) => {
            wrapper.dispatchEvent(
              new CustomEvent("blx-image-commit", {
                bubbles: true,
                detail: { src },
              }),
            );
          });
        }
      });

      // URL input
      const urlInput = document.createElement("input");
      urlInput.type = "text";
      urlInput.classList.add("blx-image-url-input");
      urlInput.placeholder = "or paste an image URL…";
      urlInput.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          const src = urlInput.value.trim();
          if (src) {
            wrapper.dispatchEvent(
              new CustomEvent("blx-image-commit", {
                bubbles: true,
                detail: { src },
              }),
            );
          }
        }
      });

      actions.appendChild(uploadBtn);
      actions.appendChild(fileInput);
      actions.appendChild(urlInput);

      // Drag-drop support on placeholder
      placeholder.addEventListener("dragover", (e) => {
        if (e.dataTransfer?.types.includes("Files")) {
          e.preventDefault();
          e.dataTransfer.dropEffect = "copy";
          placeholder.classList.add("blx-image-placeholder-dragover");
        }
      });
      placeholder.addEventListener("dragleave", () => {
        placeholder.classList.remove("blx-image-placeholder-dragover");
      });
      placeholder.addEventListener("drop", (e) => {
        placeholder.classList.remove("blx-image-placeholder-dragover");
        const file = e.dataTransfer?.files[0];
        if (file && file.type.startsWith("image/")) {
          e.preventDefault();
          storeFileAsBlob(file).then((src) => {
            wrapper.dispatchEvent(
              new CustomEvent("blx-image-commit", {
                bubbles: true,
                detail: { src },
              }),
            );
          });
        }
      });

      placeholder.appendChild(icon);
      placeholder.appendChild(label);
      placeholder.appendChild(actions);
      wrapper.appendChild(placeholder);
    } else {
      // Render image with optional resize handles and caption
      const figure = document.createElement("figure");
      figure.classList.add("blx-image-figure");

      const imgContainer = document.createElement("div");
      imgContainer.classList.add("blx-image-container", "blx-image-loading");
      if (metadata.width) {
        imgContainer.style.width = `${metadata.width}px`;
      }

      const img = document.createElement("img");
      img.alt = metadata.alt ?? "";
      img.loading = "lazy"
      img.classList.add("blx-image-img");
      img.draggable = false;
      img.loading = "lazy";

      // Set intrinsic dimensions as HTML attributes so the browser can
      // compute aspect-ratio before the image loads, preventing CLS.
      if (metadata.naturalWidth && metadata.naturalHeight) {
        img.width = metadata.naturalWidth;
        img.height = metadata.naturalHeight;
      }

      img.addEventListener("load", () => {
        imgContainer.classList.remove("blx-image-loading");
        // Capture intrinsic dimensions on first load so subsequent renders
        // can reserve the correct space before the image loads.
        const nw = img.naturalWidth;
        const nh = img.naturalHeight;
        if (nw > 0 && nh > 0 && (nw !== metadata.naturalWidth || nh !== metadata.naturalHeight)) {
          wrapper.dispatchEvent(
            new CustomEvent("blx-image-dimensions", {
              bubbles: true,
              detail: { naturalWidth: nw, naturalHeight: nh },
            }),
          );
        }
      });
      img.addEventListener("error", () => {
        imgContainer.classList.remove("blx-image-loading");
        imgContainer.classList.add("blx-image-error");
      });

      // Resolve blob-store references asynchronously; plain URLs set immediately.
      if (isBlobRef(metadata.src)) {
        resolveBlobSrc(metadata.src).then((url) => {
          if (url) {
            img.src = url;
          } else {
            imgContainer.classList.remove("blx-image-loading");
            imgContainer.classList.add("blx-image-error");
          }
        });
      } else {
        img.src = metadata.src;
      }

      // Resize handle
      const resizeHandle = document.createElement("div");
      resizeHandle.classList.add("blx-image-resize-handle");
      setupResizeHandle(resizeHandle, imgContainer, wrapper);

      imgContainer.appendChild(img);
      imgContainer.appendChild(resizeHandle);
      figure.appendChild(imgContainer);

      // Caption
      const caption = document.createElement("figcaption");
      caption.classList.add("blx-image-caption");
      caption.setAttribute("contenteditable", "true");
      caption.setAttribute("data-placeholder", "Add a caption…");
      caption.textContent = metadata.caption ?? "";
      caption.addEventListener("input", () => {
        wrapper.dispatchEvent(
          new CustomEvent("blx-image-caption-change", {
            bubbles: true,
            detail: { caption: caption.textContent ?? "" },
          }),
        );
      });
      // Prevent block-level keydown from interfering with caption editing
      caption.addEventListener("keydown", (e) => {
        e.stopPropagation();
      });
      figure.appendChild(caption);

      wrapper.appendChild(figure);
    }

    container.appendChild(wrapper);
    return null;
  },
};

function setupResizeHandle(
  handle: HTMLElement,
  imgContainer: HTMLElement,
  wrapper: HTMLElement,
): void {
  let startX = 0;
  let startWidth = 0;

  const onMouseMove = (e: MouseEvent) => {
    const delta = e.clientX - startX;
    const newWidth = Math.max(100, startWidth + delta);
    imgContainer.style.width = `${newWidth}px`;
  };

  const onMouseUp = () => {
    document.removeEventListener("mousemove", onMouseMove);
    document.removeEventListener("mouseup", onMouseUp);
    const width = imgContainer.offsetWidth;
    wrapper.dispatchEvent(
      new CustomEvent("blx-image-resize", {
        bubbles: true,
        detail: { width },
      }),
    );
  };

  handle.addEventListener("mousedown", (e) => {
    e.preventDefault();
    startX = e.clientX;
    startWidth = imgContainer.offsetWidth;
    document.addEventListener("mousemove", onMouseMove);
    document.addEventListener("mouseup", onMouseUp);
  });
}
