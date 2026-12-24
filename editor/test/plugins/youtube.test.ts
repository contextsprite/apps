import { describe, it, expect } from "vitest";
import { youtubePlugin, parseYouTubeUrl } from "../../lib/plugins/youtube";
import { AttributedString } from "../../lib/attributed-string";

describe("parseYouTubeUrl", () => {
  it("parses standard watch URL", () => {
    const result = parseYouTubeUrl("https://www.youtube.com/watch?v=dQw4w9WgXcQ");
    expect(result).toEqual({ videoId: "dQw4w9WgXcQ" });
  });

  it("parses short youtu.be URL", () => {
    const result = parseYouTubeUrl("https://youtu.be/dQw4w9WgXcQ");
    expect(result).toEqual({ videoId: "dQw4w9WgXcQ" });
  });

  it("parses embed URL", () => {
    const result = parseYouTubeUrl("https://www.youtube.com/embed/dQw4w9WgXcQ");
    expect(result).toEqual({ videoId: "dQw4w9WgXcQ" });
  });

  it("parses shorts URL", () => {
    const result = parseYouTubeUrl("https://youtube.com/shorts/dQw4w9WgXcQ");
    expect(result).toEqual({ videoId: "dQw4w9WgXcQ" });
  });

  it("parses privacy-enhanced embed URL", () => {
    const result = parseYouTubeUrl("https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ");
    expect(result).toEqual({ videoId: "dQw4w9WgXcQ" });
  });

  it("extracts start time from t= parameter", () => {
    const result = parseYouTubeUrl("https://youtu.be/dQw4w9WgXcQ?t=42");
    expect(result).toEqual({ videoId: "dQw4w9WgXcQ", startTime: 42 });
  });

  it("extracts start time from start= parameter", () => {
    const result = parseYouTubeUrl("https://www.youtube.com/watch?v=dQw4w9WgXcQ&start=120");
    expect(result).toEqual({ videoId: "dQw4w9WgXcQ", startTime: 120 });
  });

  it("accepts bare video ID", () => {
    const result = parseYouTubeUrl("dQw4w9WgXcQ");
    expect(result).toEqual({ videoId: "dQw4w9WgXcQ" });
  });

  it("trims whitespace", () => {
    const result = parseYouTubeUrl("  https://youtu.be/dQw4w9WgXcQ  ");
    expect(result).toEqual({ videoId: "dQw4w9WgXcQ" });
  });

  it("returns null for non-YouTube URL", () => {
    expect(parseYouTubeUrl("https://vimeo.com/12345")).toBeNull();
  });

  it("returns null for empty string", () => {
    expect(parseYouTubeUrl("")).toBeNull();
  });

  it("returns null for invalid bare ID (too short)", () => {
    expect(parseYouTubeUrl("abc")).toBeNull();
  });

  it("handles URL without protocol", () => {
    const result = parseYouTubeUrl("youtu.be/dQw4w9WgXcQ");
    expect(result).toEqual({ videoId: "dQw4w9WgXcQ" });
  });
});

describe("youtubePlugin", () => {
  it("has correct type and label", () => {
    expect(youtubePlugin.type).toBe("youtube");
    expect(youtubePlugin.label).toBe("YouTube");
    expect(youtubePlugin.hasTextContent).toBe(false);
  });

  it("defaultMetadata returns empty videoId", () => {
    const meta = youtubePlugin.defaultMetadata();
    expect(meta.videoId).toBe("");
  });

  it("convertibleTo returns empty array", () => {
    expect(youtubePlugin.convertibleTo!()).toEqual([]);
  });

  it("render returns null (no contenteditable)", () => {
    const container = document.createElement("div");
    const ce = youtubePlugin.render(container, AttributedString.empty(), { videoId: "" });
    expect(ce).toBeNull();
  });

  it("renders placeholder when videoId is empty", () => {
    const container = document.createElement("div");
    youtubePlugin.render(container, AttributedString.empty(), { videoId: "" });

    const wrapper = container.querySelector(".blx-youtube");
    expect(wrapper).not.toBeNull();
    expect(wrapper!.getAttribute("contenteditable")).toBe("false");

    const placeholder = container.querySelector(".blx-youtube-placeholder");
    expect(placeholder).not.toBeNull();

    const input = container.querySelector(".blx-youtube-input") as HTMLInputElement;
    expect(input).not.toBeNull();
    expect(input.placeholder).toBe("Paste a YouTube URL…");
  });

  it("renders iframe when videoId is present", () => {
    const container = document.createElement("div");
    youtubePlugin.render(container, AttributedString.empty(), { videoId: "dQw4w9WgXcQ" });

    const iframe = container.querySelector("iframe") as HTMLIFrameElement;
    expect(iframe).not.toBeNull();
    expect(iframe.src).toBe("https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ");
    expect(iframe.getAttribute("allowfullscreen")).toBe("");
    expect(iframe.getAttribute("loading")).toBe("lazy");

    const aspect = container.querySelector(".blx-youtube-aspect");
    expect(aspect).not.toBeNull();
  });

  it("renders iframe with start time parameter", () => {
    const container = document.createElement("div");
    youtubePlugin.render(container, AttributedString.empty(), { videoId: "dQw4w9WgXcQ", startTime: 42 });

    const iframe = container.querySelector("iframe") as HTMLIFrameElement;
    expect(iframe.src).toBe("https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?start=42");
  });

  it("serializes metadata correctly", () => {
    expect(youtubePlugin.serializeMetadata!({ videoId: "abc12345678" })).toEqual({ videoId: "abc12345678" });
    expect(youtubePlugin.serializeMetadata!({ videoId: "abc12345678", startTime: 10 })).toEqual({
      videoId: "abc12345678",
      startTime: 10,
    });
  });

  it("deserializes metadata correctly", () => {
    expect(youtubePlugin.deserializeMetadata!({ videoId: "abc12345678" })).toEqual({
      videoId: "abc12345678",
      startTime: undefined,
    });
    expect(youtubePlugin.deserializeMetadata!({ videoId: 123 as unknown })).toEqual({
      videoId: "",
      startTime: undefined,
    });
  });

  it("input dispatches blx-youtube-commit event on Enter with valid URL", () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    youtubePlugin.render(container, AttributedString.empty(), { videoId: "" });

    const input = container.querySelector(".blx-youtube-input") as HTMLInputElement;
    input.value = "https://youtu.be/dQw4w9WgXcQ";

    let detail: any = null;
    container.addEventListener("blx-youtube-commit", ((e: CustomEvent) => {
      detail = e.detail;
    }) as EventListener);

    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
    expect(detail).toEqual({ videoId: "dQw4w9WgXcQ" });

    container.remove();
  });

  it("input shows error class on Enter with invalid URL", () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    youtubePlugin.render(container, AttributedString.empty(), { videoId: "" });

    const input = container.querySelector(".blx-youtube-input") as HTMLInputElement;
    input.value = "not-a-url";

    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
    expect(input.classList.contains("blx-youtube-input-error")).toBe(true);

    container.remove();
  });
});
