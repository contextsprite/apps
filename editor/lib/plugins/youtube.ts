import { AttributedString } from "../attributed-string";
import type { BlockTypePlugin, ConversionTarget } from "../schema";

export interface YouTubeMetadata {
  [key: string]: unknown;
  videoId: string;
  startTime?: number;
}

/**
 * Extract a YouTube video ID from various URL formats:
 * - https://www.youtube.com/watch?v=VIDEO_ID
 * - https://youtu.be/VIDEO_ID
 * - https://www.youtube.com/embed/VIDEO_ID
 * - https://youtube.com/shorts/VIDEO_ID
 * - https://www.youtube-nocookie.com/embed/VIDEO_ID
 *
 * Returns `{ videoId, startTime? }` or `null` if no match.
 */
export function parseYouTubeUrl(
  raw: string,
): { videoId: string; startTime?: number } | null {
  const trimmed = raw.trim();

  // youtu.be/VIDEO_ID
  const shortMatch = trimmed.match(
    /(?:https?:\/\/)?youtu\.be\/([A-Za-z0-9_-]{11})/,
  );
  if (shortMatch) {
    return { videoId: shortMatch[1], startTime: parseStart(trimmed) };
  }

  // youtube.com variants
  const longMatch = trimmed.match(
    /(?:https?:\/\/)?(?:www\.)?(?:youtube\.com|youtube-nocookie\.com)\/(?:watch\?.*v=|embed\/|shorts\/)([A-Za-z0-9_-]{11})/,
  );
  if (longMatch) {
    return { videoId: longMatch[1], startTime: parseStart(trimmed) };
  }

  // Bare video ID (exactly 11 chars, valid characters)
  if (/^[A-Za-z0-9_-]{11}$/.test(trimmed)) {
    return { videoId: trimmed };
  }

  return null;
}

/** Extract `t=` or `start=` seconds from a URL query string. */
function parseStart(url: string): number | undefined {
  const tMatch = url.match(/[?&](?:t|start)=(\d+)/);
  return tMatch ? Number(tMatch[1]) : undefined;
}

export const youtubePlugin: BlockTypePlugin<YouTubeMetadata> = {
  type: "youtube",
  label: "YouTube",
  hasTextContent: false,
  indentable: false,

  defaultContent() {
    return AttributedString.empty();
  },

  defaultMetadata(): YouTubeMetadata {
    return { videoId: "" };
  },

  convertibleTo(): ConversionTarget[] {
    return []; // No text content — cannot convert
  },

  serializeMetadata(m: YouTubeMetadata) {
    const out: Record<string, unknown> = { videoId: m.videoId };
    if (m.startTime !== undefined) out.startTime = m.startTime;
    return out;
  },

  deserializeMetadata(raw: Record<string, unknown>): YouTubeMetadata {
    return {
      videoId: typeof raw.videoId === "string" ? raw.videoId : "",
      startTime:
        typeof raw.startTime === "number" ? raw.startTime : undefined,
    };
  },

  render(container, _content, metadata) {
    container.innerHTML = "";

    const wrapper = document.createElement("div");
    wrapper.classList.add("blx-youtube");
    wrapper.setAttribute("contenteditable", "false");

    if (!metadata.videoId) {
      // Show URL input placeholder
      const placeholder = document.createElement("div");
      placeholder.classList.add("blx-youtube-placeholder");

      const icon = document.createElement("span");
      icon.classList.add("blx-youtube-icon");
      icon.textContent = "\u25B6"; // ▶

      const input = document.createElement("input");
      input.type = "text";
      input.classList.add("blx-youtube-input");
      input.placeholder = "Paste a YouTube URL…";
      input.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          const parsed = parseYouTubeUrl(input.value);
          if (parsed) {
            wrapper.dispatchEvent(
              new CustomEvent("blx-youtube-commit", {
                bubbles: true,
                detail: parsed,
              }),
            );
          } else {
            input.classList.add("blx-youtube-input-error");
            setTimeout(() => input.classList.remove("blx-youtube-input-error"), 600);
          }
        }
      });

      placeholder.appendChild(icon);
      placeholder.appendChild(input);
      wrapper.appendChild(placeholder);
    } else {
      // Render responsive iframe embed
      const aspect = document.createElement("div");
      aspect.classList.add("blx-youtube-aspect", "blx-youtube-loading");

      let src = `https://www.youtube-nocookie.com/embed/${metadata.videoId}`;
      if (metadata.startTime) src += `?start=${metadata.startTime}`;

      const iframe = document.createElement("iframe");
      iframe.src = src;
      iframe.setAttribute("frameborder", "0");
      iframe.setAttribute(
        "allow",
        "accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture",
      );
      iframe.setAttribute("allowfullscreen", "");
      iframe.setAttribute("loading", "lazy");
      iframe.title = "YouTube video";

      iframe.addEventListener("load", () => {
        aspect.classList.remove("blx-youtube-loading");
      });

      aspect.appendChild(iframe);
      wrapper.appendChild(aspect);
    }

    container.appendChild(wrapper);
    return null;
  },

  update(container, _contentEditable, _content, metadata) {
    // Only re-render if videoId changed — compare with current iframe src
    const iframe = container.querySelector("iframe");
    const hasVideo = !!metadata.videoId;
    const hasIframe = !!iframe;

    if (hasVideo === hasIframe && hasIframe) {
      // Both exist — check if src matches
      let expected = `https://www.youtube-nocookie.com/embed/${metadata.videoId}`;
      if (metadata.startTime) expected += `?start=${metadata.startTime}`;
      if (iframe.src === expected) return;
    }

    // Full re-render
    this.render(container, _content, metadata);
  },
};
