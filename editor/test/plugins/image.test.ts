import { describe, it, expect } from "vitest";
import { imagePlugin } from "../../lib/plugins/image";
import { AttributedString } from "../../lib/attributed-string";

describe("imagePlugin", () => {
  it("has correct type and label", () => {
    expect(imagePlugin.type).toBe("image");
    expect(imagePlugin.label).toBe("Image");
    expect(imagePlugin.hasTextContent).toBe(false);
  });

  it("defaultMetadata returns empty src", () => {
    const meta = imagePlugin.defaultMetadata();
    expect(meta.src).toBe("");
  });

  it("convertibleTo returns empty array", () => {
    expect(imagePlugin.convertibleTo!()).toEqual([]);
  });

  it("render returns null (no contenteditable)", () => {
    const container = document.createElement("div");
    const ce = imagePlugin.render(container, AttributedString.empty(), { src: "" });
    expect(ce).toBeNull();
  });

  it("renders placeholder when src is empty", () => {
    const container = document.createElement("div");
    imagePlugin.render(container, AttributedString.empty(), { src: "" });

    const wrapper = container.querySelector(".blx-image");
    expect(wrapper).not.toBeNull();
    expect(wrapper!.getAttribute("contenteditable")).toBe("false");

    const placeholder = container.querySelector(".blx-image-placeholder");
    expect(placeholder).not.toBeNull();

    // Icon should be an SVG, not an emoji
    const icon = container.querySelector(".blx-image-icon");
    expect(icon).not.toBeNull();
    expect(icon!.querySelector("svg")).not.toBeNull();

    const uploadBtn = container.querySelector(".blx-image-upload-btn");
    expect(uploadBtn).not.toBeNull();
    expect(uploadBtn!.textContent).toBe("Upload");

    const urlInput = container.querySelector(".blx-image-url-input") as HTMLInputElement;
    expect(urlInput).not.toBeNull();
    expect(urlInput.placeholder).toBe("or paste an image URL…");
  });

  it("renders image when src is present", () => {
    const container = document.createElement("div");
    imagePlugin.render(container, AttributedString.empty(), { src: "https://example.com/cat.jpg" });

    const img = container.querySelector(".blx-image-img") as HTMLImageElement;
    expect(img).not.toBeNull();
    expect(img.src).toBe("https://example.com/cat.jpg");
    expect(img.alt).toBe("");

    const figure = container.querySelector(".blx-image-figure");
    expect(figure).not.toBeNull();
  });

  it("renders with alt text", () => {
    const container = document.createElement("div");
    imagePlugin.render(container, AttributedString.empty(), {
      src: "https://example.com/cat.jpg",
      alt: "A cute cat",
    });

    const img = container.querySelector(".blx-image-img") as HTMLImageElement;
    expect(img.alt).toBe("A cute cat");
  });

  it("renders with custom width", () => {
    const container = document.createElement("div");
    imagePlugin.render(container, AttributedString.empty(), {
      src: "https://example.com/cat.jpg",
      width: 300,
    });

    const imgContainer = container.querySelector(".blx-image-container") as HTMLElement;
    expect(imgContainer.style.width).toBe("300px");
  });

  it("renders caption with text", () => {
    const container = document.createElement("div");
    imagePlugin.render(container, AttributedString.empty(), {
      src: "https://example.com/cat.jpg",
      caption: "My favorite cat",
    });

    const caption = container.querySelector(".blx-image-caption") as HTMLElement;
    expect(caption).not.toBeNull();
    expect(caption.textContent).toBe("My favorite cat");
    expect(caption.getAttribute("contenteditable")).toBe("true");
  });

  it("renders caption placeholder when empty", () => {
    const container = document.createElement("div");
    imagePlugin.render(container, AttributedString.empty(), {
      src: "https://example.com/cat.jpg",
    });

    const caption = container.querySelector(".blx-image-caption") as HTMLElement;
    expect(caption.getAttribute("data-placeholder")).toBe("Add a caption…");
  });

  it("renders resize handle", () => {
    const container = document.createElement("div");
    imagePlugin.render(container, AttributedString.empty(), {
      src: "https://example.com/cat.jpg",
    });

    const handle = container.querySelector(".blx-image-resize-handle");
    expect(handle).not.toBeNull();
  });

  it("serializes metadata correctly", () => {
    expect(imagePlugin.serializeMetadata!({ src: "https://example.com/cat.jpg" }))
      .toEqual({ src: "https://example.com/cat.jpg" });

    expect(imagePlugin.serializeMetadata!({
      src: "https://example.com/cat.jpg",
      alt: "Cat",
      caption: "My cat",
      width: 400,
    })).toEqual({
      src: "https://example.com/cat.jpg",
      alt: "Cat",
      caption: "My cat",
      width: 400,
    });
  });

  it("deserializes metadata correctly", () => {
    expect(imagePlugin.deserializeMetadata!({ src: "https://example.com/cat.jpg" })).toEqual({
      src: "https://example.com/cat.jpg",
      alt: undefined,
      caption: undefined,
      width: undefined,
    });

    expect(imagePlugin.deserializeMetadata!({ src: 42 as unknown })).toEqual({
      src: "",
      alt: undefined,
      caption: undefined,
      width: undefined,
    });
  });

  it("URL input dispatches blx-image-commit event on Enter", () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    imagePlugin.render(container, AttributedString.empty(), { src: "" });

    const urlInput = container.querySelector(".blx-image-url-input") as HTMLInputElement;
    urlInput.value = "https://example.com/photo.jpg";

    let detail: any = null;
    container.addEventListener("blx-image-commit", ((e: CustomEvent) => {
      detail = e.detail;
    }) as EventListener);

    urlInput.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
    expect(detail).toEqual({ src: "https://example.com/photo.jpg" });

    container.remove();
  });

  it("caption dispatches blx-image-caption-change event on input", () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    imagePlugin.render(container, AttributedString.empty(), {
      src: "https://example.com/cat.jpg",
    });

    const caption = container.querySelector(".blx-image-caption") as HTMLElement;

    let detail: any = null;
    container.addEventListener("blx-image-caption-change", ((e: CustomEvent) => {
      detail = e.detail;
    }) as EventListener);

    caption.textContent = "New caption";
    caption.dispatchEvent(new Event("input", { bubbles: true }));
    expect(detail).toEqual({ caption: "New caption" });

    container.remove();
  });

  it("placeholder dragover adds blx-image-placeholder-dragover class", () => {
    const container = document.createElement("div");
    imagePlugin.render(container, AttributedString.empty(), { src: "" });

    const placeholder = container.querySelector(".blx-image-placeholder") as HTMLElement;
    expect(placeholder.classList.contains("blx-image-placeholder-dragover")).toBe(false);

    const dragOverEvent = new Event("dragover", { bubbles: true }) as any;
    dragOverEvent.dataTransfer = { types: ["Files"], dropEffect: "none" };
    dragOverEvent.preventDefault = () => {};
    placeholder.dispatchEvent(dragOverEvent);

    expect(placeholder.classList.contains("blx-image-placeholder-dragover")).toBe(true);
  });

  it("placeholder dragleave removes blx-image-placeholder-dragover class", () => {
    const container = document.createElement("div");
    imagePlugin.render(container, AttributedString.empty(), { src: "" });

    const placeholder = container.querySelector(".blx-image-placeholder") as HTMLElement;
    placeholder.classList.add("blx-image-placeholder-dragover");

    placeholder.dispatchEvent(new Event("dragleave", { bubbles: true }));
    expect(placeholder.classList.contains("blx-image-placeholder-dragover")).toBe(false);
  });
});
