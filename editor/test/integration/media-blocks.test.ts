import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { Editor } from "../../lib/editor";
import { AttributedString } from "../../lib/attributed-string";
import type { Block } from "../../lib/types";

describe("Editor — YouTube block integration", () => {
  let root: HTMLElement;
  let editor: Editor;

  beforeEach(() => {
    root = document.createElement("div");
    document.body.appendChild(root);
  });

  afterEach(() => {
    editor?.destroy();
    root.remove();
  });

  it("renders YouTube block with empty state", () => {
    const block: Block = {
      id: "yt-1",
      type: "youtube",
      content: AttributedString.empty(),
      metadata: { videoId: "" },
    };
    editor = new Editor(root, { initialBlocks: [block] });

    const placeholder = root.querySelector(".blx-youtube-placeholder");
    expect(placeholder).not.toBeNull();

    const input = root.querySelector(".blx-youtube-input");
    expect(input).not.toBeNull();
  });

  it("renders YouTube block with video", () => {
    const block: Block = {
      id: "yt-2",
      type: "youtube",
      content: AttributedString.empty(),
      metadata: { videoId: "dQw4w9WgXcQ" },
    };
    editor = new Editor(root, { initialBlocks: [block] });

    const iframe = root.querySelector("iframe") as HTMLIFrameElement;
    expect(iframe).not.toBeNull();
    expect(iframe.src).toContain("dQw4w9WgXcQ");
  });

  it("persists YouTube block through toJSON/fromJSON", () => {
    const block: Block = {
      id: "yt-3",
      type: "youtube",
      content: AttributedString.empty(),
      metadata: { videoId: "dQw4w9WgXcQ", startTime: 42 },
    };
    editor = new Editor(root, { initialBlocks: [block] });

    const json = editor.toJSON();
    editor.destroy();
    root.innerHTML = "";
    editor = Editor.fromJSON(root, json);

    const iframe = root.querySelector("iframe") as HTMLIFrameElement;
    expect(iframe).not.toBeNull();
    expect(iframe.src).toContain("dQw4w9WgXcQ");
    expect(iframe.src).toContain("start=42");
  });
});

describe("Editor — Image block integration", () => {
  let root: HTMLElement;
  let editor: Editor;

  beforeEach(() => {
    root = document.createElement("div");
    document.body.appendChild(root);
  });

  afterEach(() => {
    editor?.destroy();
    root.remove();
  });

  it("renders Image block with empty state", () => {
    const block: Block = {
      id: "img-1",
      type: "image",
      content: AttributedString.empty(),
      metadata: { src: "" },
    };
    editor = new Editor(root, { initialBlocks: [block] });

    const placeholder = root.querySelector(".blx-image-placeholder");
    expect(placeholder).not.toBeNull();

    const uploadBtn = root.querySelector(".blx-image-upload-btn");
    expect(uploadBtn).not.toBeNull();
  });

  it("renders Image block with image", () => {
    const block: Block = {
      id: "img-2",
      type: "image",
      content: AttributedString.empty(),
      metadata: { src: "https://example.com/cat.jpg", alt: "Cat" },
    };
    editor = new Editor(root, { initialBlocks: [block] });

    const img = root.querySelector(".blx-image-img") as HTMLImageElement;
    expect(img).not.toBeNull();
    expect(img.src).toBe("https://example.com/cat.jpg");
    expect(img.alt).toBe("Cat");
  });

  it("persists Image block through toJSON/fromJSON", () => {
    const block: Block = {
      id: "img-3",
      type: "image",
      content: AttributedString.empty(),
      metadata: { src: "https://example.com/cat.jpg", caption: "My cat", width: 300 },
    };
    editor = new Editor(root, { initialBlocks: [block] });

    const json = editor.toJSON();
    editor.destroy();
    root.innerHTML = "";
    editor = Editor.fromJSON(root, json);

    const img = root.querySelector(".blx-image-img") as HTMLImageElement;
    expect(img).not.toBeNull();
    expect(img.src).toBe("https://example.com/cat.jpg");

    const caption = root.querySelector(".blx-image-caption");
    expect(caption!.textContent).toBe("My cat");
  });

  it("renders Image block with custom width", () => {
    const block: Block = {
      id: "img-4",
      type: "image",
      content: AttributedString.empty(),
      metadata: { src: "https://example.com/cat.jpg", width: 500 },
    };
    editor = new Editor(root, { initialBlocks: [block] });

    const container = root.querySelector(".blx-image-container") as HTMLElement;
    expect(container.style.width).toBe("500px");
  });

  it("shows drop zone indicator on dragover with image files", () => {
    const block: Block = {
      id: "p-1",
      type: "paragraph",
      content: AttributedString.fromPlain("Hello"),
      metadata: {},
    };
    editor = new Editor(root, { initialBlocks: [block] });

    const dragOverEvent = new Event("dragover", { bubbles: true }) as any;
    dragOverEvent.dataTransfer = {
      types: ["Files"],
      dropEffect: "none",
      items: [{ kind: "file", type: "image/png" }],
    };
    dragOverEvent.clientY = 0;
    dragOverEvent.preventDefault = () => {};
    root.dispatchEvent(dragOverEvent);

    const dropZone = root.querySelector(".blx-image-drop-zone");
    expect(dropZone).not.toBeNull();
    expect(dropZone!.textContent).toContain("Drop image here");
  });

  it("does not show drop zone for non-image file drags", () => {
    const block: Block = {
      id: "p-1",
      type: "paragraph",
      content: AttributedString.fromPlain("Hello"),
      metadata: {},
    };
    editor = new Editor(root, { initialBlocks: [block] });

    const dragOverEvent = new Event("dragover", { bubbles: true }) as any;
    dragOverEvent.dataTransfer = {
      types: ["Files"],
      dropEffect: "none",
      items: [{ kind: "file", type: "application/pdf" }],
    };
    dragOverEvent.clientY = 0;
    dragOverEvent.preventDefault = () => {};
    root.dispatchEvent(dragOverEvent);

    expect(root.querySelector(".blx-image-drop-zone")).toBeNull();
  });

  it("removes drop zone on dragleave from editor root", () => {
    const block: Block = {
      id: "p-1",
      type: "paragraph",
      content: AttributedString.fromPlain("Hello"),
      metadata: {},
    };
    editor = new Editor(root, { initialBlocks: [block] });

    // First trigger dragover to create drop zone (image file)
    const dragOverEvent = new Event("dragover", { bubbles: true }) as any;
    dragOverEvent.dataTransfer = {
      types: ["Files"],
      dropEffect: "none",
      items: [{ kind: "file", type: "image/jpeg" }],
    };
    dragOverEvent.clientY = 0;
    dragOverEvent.preventDefault = () => {};
    root.dispatchEvent(dragOverEvent);
    expect(root.querySelector(".blx-image-drop-zone")).not.toBeNull();

    // Then trigger dragleave with relatedTarget outside root
    const dragLeaveEvent = new Event("dragleave", { bubbles: true }) as any;
    dragLeaveEvent.relatedTarget = document.body;
    root.dispatchEvent(dragLeaveEvent);

    expect(root.querySelector(".blx-image-drop-zone")).toBeNull();
  });

  it("shows 'Drop link here' indicator on dragover with text/uri-list", () => {
    const block: Block = {
      id: "p-1",
      type: "paragraph",
      content: AttributedString.fromPlain("Hello"),
      metadata: {},
    };
    editor = new Editor(root, { initialBlocks: [block] });

    const dragOverEvent = new Event("dragover", { bubbles: true }) as any;
    dragOverEvent.dataTransfer = { types: ["text/uri-list"], dropEffect: "none" };
    dragOverEvent.clientY = 0;
    dragOverEvent.preventDefault = () => {};
    root.dispatchEvent(dragOverEvent);

    const dropZone = root.querySelector(".blx-image-drop-zone");
    expect(dropZone).not.toBeNull();
    expect(dropZone!.textContent).toContain("Drop link here");
  });

  it("creates YouTube block when dropping a YouTube URL", () => {
    const block: Block = {
      id: "p-1",
      type: "paragraph",
      content: AttributedString.fromPlain("Hello"),
      metadata: {},
    };
    editor = new Editor(root, { initialBlocks: [block] });

    // jsdom doesn't implement scrollIntoView
    Element.prototype.scrollIntoView = () => {};

    const dropEvent = new Event("drop", { bubbles: true }) as any;
    dropEvent.dataTransfer = {
      files: [],
      getData: (type: string) =>
        type === "text/uri-list"
          ? "https://www.youtube.com/watch?v=dQw4w9WgXcQ"
          : "",
    };
    dropEvent.clientY = 0;
    dropEvent.preventDefault = () => {};
    root.dispatchEvent(dropEvent);

    const blocks = editor.toJSON().blocks;
    expect(blocks).toHaveLength(2);
    const ytBlock = blocks.find((b: any) => b.type === "youtube");
    expect(ytBlock).toBeDefined();
    expect(ytBlock!.metadata.videoId).toBe("dQw4w9WgXcQ");
  });
});
