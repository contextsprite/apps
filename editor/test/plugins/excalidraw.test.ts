import { describe, it, expect, vi } from "vitest";
import { excalidrawPlugin } from "@/plugins";
import { AttributedString } from "@/attributed-string";

describe("excalidrawPlugin", () => {
  it("has correct type and label", () => {
    expect(excalidrawPlugin.type).toBe("excalidraw");
    expect(excalidrawPlugin.label).toBe("Excalidraw");
    expect(excalidrawPlugin.hasTextContent).toBe(false);
  });

  it("creates empty default content", () => {
    const content = excalidrawPlugin.defaultContent();
    expect(content.isEmpty()).toBe(true);
  });

  it("creates default metadata with empty sceneData", () => {
    const meta = excalidrawPlugin.defaultMetadata();
    expect(meta).toEqual({ sceneData: "" });
  });

  it("render returns null (no contenteditable)", () => {
    const container = document.createElement("div");
    const content = AttributedString.empty();
    const ce = excalidrawPlugin.render(container, content, { sceneData: "" });
    expect(ce).toBeNull();
  });

  it("renders placeholder when sceneData is empty", () => {
    const container = document.createElement("div");
    const content = AttributedString.empty();
    excalidrawPlugin.render(container, content, { sceneData: "" });

    const wrapper = container.querySelector(".blx-excalidraw");
    expect(wrapper).not.toBeNull();
    expect(wrapper!.getAttribute("contenteditable")).toBe("false");

    const placeholder = container.querySelector(".blx-excalidraw-placeholder");
    expect(placeholder).not.toBeNull();

    const icon = container.querySelector(".blx-excalidraw-icon");
    expect(icon).not.toBeNull();

    const label = container.querySelector(".blx-excalidraw-placeholder-label");
    expect(label).not.toBeNull();
    expect(label!.textContent).toBe("Click to create a drawing");

    const createBtn = container.querySelector(".blx-excalidraw-create-btn");
    expect(createBtn).not.toBeNull();
    expect(createBtn!.textContent).toBe("Create");
  });

  it("renders preview when sceneData is present", () => {
    const container = document.createElement("div");
    const content = AttributedString.empty();
    const sceneData = JSON.stringify({ elements: [{ type: "rectangle" }] });
    const previewSvg = '<svg><rect width="100" height="100"/></svg>';
    excalidrawPlugin.render(container, content, {
      sceneData,
      previewSvg,
    });

    const placeholder = container.querySelector(".blx-excalidraw-placeholder");
    expect(placeholder).toBeNull();

    const figure = container.querySelector(".blx-excalidraw-figure");
    expect(figure).not.toBeNull();

    const preview = container.querySelector(".blx-excalidraw-preview");
    expect(preview).not.toBeNull();
    expect(preview!.innerHTML).toContain("<svg>");

    const editOverlay = container.querySelector(".blx-excalidraw-edit-overlay");
    expect(editOverlay).not.toBeNull();

    const editBtn = container.querySelector(".blx-excalidraw-edit-btn");
    expect(editBtn).not.toBeNull();
  });

  it("renders no-preview state when sceneData present but no SVG", () => {
    const container = document.createElement("div");
    const content = AttributedString.empty();
    excalidrawPlugin.render(container, content, {
      sceneData: JSON.stringify({ elements: [] }),
    });

    const noPreview = container.querySelector(".blx-excalidraw-no-preview");
    expect(noPreview).not.toBeNull();
  });

  it("placeholder click dispatches blx-excalidraw-open", () => {
    const container = document.createElement("div");
    const content = AttributedString.empty();
    excalidrawPlugin.render(container, content, { sceneData: "" });

    const handler = vi.fn();
    container.addEventListener("blx-excalidraw-open", handler);

    const placeholder = container.querySelector(
      ".blx-excalidraw-placeholder",
    ) as HTMLElement;
    placeholder.click();

    expect(handler).toHaveBeenCalledTimes(1);
  });

  it("create button click dispatches blx-excalidraw-open", () => {
    const container = document.createElement("div");
    const content = AttributedString.empty();
    excalidrawPlugin.render(container, content, { sceneData: "" });

    const handler = vi.fn();
    container.addEventListener("blx-excalidraw-open", handler);

    const createBtn = container.querySelector(
      ".blx-excalidraw-create-btn",
    ) as HTMLElement;
    createBtn.click();

    // Both the button and the placeholder fire the event
    expect(handler).toHaveBeenCalled();
  });

  it("edit overlay click dispatches blx-excalidraw-open", () => {
    const container = document.createElement("div");
    const content = AttributedString.empty();
    excalidrawPlugin.render(container, content, {
      sceneData: JSON.stringify({ elements: [] }),
      previewSvg: "<svg></svg>",
    });

    const handler = vi.fn();
    container.addEventListener("blx-excalidraw-open", handler);

    const editOverlay = container.querySelector(
      ".blx-excalidraw-edit-overlay",
    ) as HTMLElement;
    editOverlay.click();

    expect(handler).toHaveBeenCalledTimes(1);
  });

  it("serializes metadata", () => {
    const result = excalidrawPlugin.serializeMetadata!({
      sceneData: '{"elements":[]}',
      previewSvg: "<svg></svg>",
      width: 400,
    });
    expect(result).toEqual({
      sceneData: '{"elements":[]}',
      previewSvg: "<svg></svg>",
      width: 400,
    });
  });

  it("serializes metadata without optional fields", () => {
    const result = excalidrawPlugin.serializeMetadata!({
      sceneData: '{"elements":[]}',
    });
    expect(result).toEqual({ sceneData: '{"elements":[]}' });
  });

  it("deserializes metadata", () => {
    const result = excalidrawPlugin.deserializeMetadata!({
      sceneData: '{"elements":[]}',
      previewSvg: "<svg></svg>",
      width: 400,
    });
    expect(result).toEqual({
      sceneData: '{"elements":[]}',
      previewSvg: "<svg></svg>",
      width: 400,
    });
  });

  it("deserializes missing sceneData as empty string", () => {
    const result = excalidrawPlugin.deserializeMetadata!({});
    expect(result.sceneData).toBe("");
  });

  it("convertibleTo returns empty array", () => {
    const targets = excalidrawPlugin.convertibleTo!();
    expect(targets).toEqual([]);
  });
});
