import { AttributedString } from "../attributed-string";
import type { BlockTypePlugin, ConversionTarget, BlockMetadata } from "../schema";
import { renderAttributedString, reconcileAttributedString, updateEmptyState, getBlockDir, isBlockReadOnly } from "./render-utils";
import { classifyAgendaDate, agendaStateClass } from "../date-picker/agenda-utils";
import { iconHtml, Repeat2, createAgendaRoleIcon } from "../util/icons";

export interface ParagraphMetadata {
  [key: string]: unknown;
  align?: "left" | "center" | "right" | "start" | "end";
  dueDate?: string;          // ISO 8601 date — task deadline
  scheduledDate?: string;    // ISO 8601 date — planned start/work date
  eventDate?: string;        // ISO 8601 date — calendar event
  recurrence?: {
    interval: number;
    unit: "day" | "week" | "month" | "year";
    anchor?: string;
    fromCompletion?: boolean;
  };
  /** @deprecated — migrated to dueDate/scheduledDate/eventDate by deserializeMetadata */
  agendaDate?: string;
  dir?: "ltr" | "rtl" | "auto";
}

export const paragraphPlugin: BlockTypePlugin<ParagraphMetadata> = {
  type: "paragraph",
  label: "Paragraph",
  hasTextContent: true,

  defaultContent() {
    return AttributedString.empty();
  },

  defaultMetadata(): ParagraphMetadata {
    return {};
  },

  render(container, content, metadata) {
    container.innerHTML = "";
    const p = document.createElement("p");
    p.classList.add("blx-paragraph");
    p.setAttribute("contenteditable", "true");
    p.setAttribute("dir", getBlockDir(metadata));
    if (metadata.align) {
      p.style.textAlign = metadata.align;
    }
    renderAttributedString(p, content);
    updateEmptyState(p, content, "Type / for commands");
    container.appendChild(p);

    // Agenda badge (right-aligned, contenteditable=false) — paragraphs only show eventDate
    const dateInfo = resolveParagraphDisplayDate(metadata);
    if (dateInfo) {
      container.style.display = "flex";
      container.style.alignItems = "baseline";
      p.style.flex = "1";
      container.appendChild(renderParagraphAgendaBadge(dateInfo.date, dateInfo.role, !!metadata.recurrence, container));
    }

    return p;
  },

  convertibleTo(): ConversionTarget[] {
    return [
      { type: "heading", label: "Heading 1", description: "Large heading", metadata: { level: 1 }, shortcutHint: "Ctrl+Shift+1" },
      { type: "heading", label: "Heading 2", description: "Medium heading", metadata: { level: 2 }, shortcutHint: "Ctrl+Shift+2" },
      { type: "heading", label: "Heading 3", description: "Small heading", metadata: { level: 3 }, shortcutHint: "Ctrl+Shift+3" },
      { type: "heading", label: "Heading 4", description: "Smallest heading", metadata: { level: 4 }, shortcutHint: "Ctrl+Shift+4" },
      { type: "list", label: "Bullet List", description: "Unordered list", metadata: { ordered: false }, shortcutHint: "Ctrl+Shift+5" },
      { type: "list", label: "Numbered List", description: "Ordered list", metadata: { ordered: true }, shortcutHint: "Ctrl+Shift+6" },
      { type: "checklist", label: "Checklist", description: "Checklist with checkboxes", metadata: { checked: false } },
      { type: "blockquote", label: "Quote", description: "Blockquote text" },
      { type: "code", label: "Code Block", description: "Syntax-highlighted code", metadata: { language: "plain" } },
    ];
  },

  metadataFromConversion(_fromType: string, fromMetadata: BlockMetadata): ParagraphMetadata {
    const result: ParagraphMetadata = {};
    // Preserve date role fields across type conversions
    if (fromMetadata.dueDate !== undefined) result.dueDate = fromMetadata.dueDate as string;
    if (fromMetadata.scheduledDate !== undefined) result.scheduledDate = fromMetadata.scheduledDate as string;
    if (fromMetadata.eventDate !== undefined) result.eventDate = fromMetadata.eventDate as string;
    if (fromMetadata.recurrence !== undefined) result.recurrence = fromMetadata.recurrence as ParagraphMetadata["recurrence"];
    // Keep agendaDate in case conversion happens before migration
    if (fromMetadata.agendaDate !== undefined) result.agendaDate = fromMetadata.agendaDate as string;
    return result;
  },

  update(container, contentEditable, content, metadata) {
    if (!contentEditable) return;
    contentEditable.setAttribute("dir", getBlockDir(metadata));
    if (metadata.align) {
      contentEditable.style.textAlign = metadata.align;
    } else {
      contentEditable.style.textAlign = "";
    }

    // Update agenda badge — paragraphs only show eventDate
    const existingBadge = container.querySelector(".blx-agenda-badge");
    const dateInfo = resolveParagraphDisplayDate(metadata);
    if (dateInfo) {
      if (existingBadge) {
        // Update existing badge
        const display = classifyAgendaDate(dateInfo.date, undefined, dateInfo.role);
        existingBadge.textContent = "";
        const roleIcon = createAgendaRoleIcon(dateInfo.role);
        if (roleIcon) existingBadge.appendChild(roleIcon);
        existingBadge.appendChild(document.createTextNode(display.label));
        existingBadge.className = `blx-agenda-badge ${agendaStateClass(display.state)}`;
        if (metadata.recurrence) existingBadge.classList.add("blx-agenda-recurring");
        (existingBadge as HTMLElement).dataset.agendaDate = dateInfo.date;
        (existingBadge as HTMLElement).dataset.agendaRole = dateInfo.role;
         // Update recurrence indicator
         const existingRecur = existingBadge.querySelector(".blx-agenda-recurrence");
         if (metadata.recurrence && !existingRecur) {
           const recur = document.createElement("span");
           recur.className = "blx-agenda-recurrence";
           recur.innerHTML = iconHtml(Repeat2, 14, { "stroke-width": "2.5" });
           existingBadge.appendChild(recur);
         } else if (!metadata.recurrence && existingRecur) {
           existingRecur.remove();
         }
      } else {
        // Add new badge
        container.style.display = "flex";
        container.style.alignItems = "baseline";
        contentEditable.style.flex = "1";
        container.appendChild(renderParagraphAgendaBadge(dateInfo.date, dateInfo.role, !!metadata.recurrence, container));
      }
    } else if (existingBadge) {
      // Remove badge and reset container styles
      existingBadge.remove();
      container.style.display = "";
      container.style.alignItems = "";
      contentEditable.style.flex = "";
    }

    reconcileAttributedString(contentEditable, content);
    updateEmptyState(contentEditable, content, "Type / for commands");
  },

  serializeMetadata(m) {
    const out: Record<string, unknown> = {};
    if (m.dueDate) out.dueDate = m.dueDate;
    if (m.scheduledDate) out.scheduledDate = m.scheduledDate;
    if (m.eventDate) out.eventDate = m.eventDate;
    if (m.recurrence) out.recurrence = m.recurrence;
    if (m.agendaDate) out.agendaDate = m.agendaDate;
    return out;
  },

  deserializeMetadata(raw) {
    // Migrate legacy agendaDate → eventDate (paragraphs are non-tasks)
    if (raw.agendaDate && !raw.dueDate && !raw.scheduledDate && !raw.eventDate) {
      raw.eventDate = raw.agendaDate;
      delete raw.agendaDate;
    }

    const result: ParagraphMetadata = {};
    if (typeof raw.dueDate === "string") result.dueDate = raw.dueDate;
    if (typeof raw.scheduledDate === "string") result.scheduledDate = raw.scheduledDate;
    if (typeof raw.eventDate === "string") result.eventDate = raw.eventDate;
    if (raw.recurrence && typeof raw.recurrence === "object") {
      result.recurrence = raw.recurrence as ParagraphMetadata["recurrence"];
    }
    // Keep agendaDate if it wasn't migrated (i.e., new fields already present)
    if (typeof raw.agendaDate === "string") result.agendaDate = raw.agendaDate;
    return result;
  },
};

/**
 * Resolve the display date for paragraphs — only eventDate (or legacy agendaDate).
 */
function resolveParagraphDisplayDate(metadata: ParagraphMetadata): { date: string; role: "due" | "scheduled" | "event" } | null {
  if (metadata.eventDate) return { date: typeof metadata.eventDate === "string" ? metadata.eventDate : String(metadata.eventDate), role: "event" };
  // Legacy fallback
  if (metadata.agendaDate) return { date: typeof metadata.agendaDate === "string" ? metadata.agendaDate : String(metadata.agendaDate), role: "event" };
  return null;
}

/** Create an agenda badge element for paragraph blocks. */
function renderParagraphAgendaBadge(
  dateStr: string,
  role: "due" | "scheduled" | "event",
  recurring: boolean,
  container: HTMLElement,
): HTMLElement {
  const display = classifyAgendaDate(dateStr, undefined, role);
  const badge = document.createElement("span");
  badge.classList.add("blx-agenda-badge", agendaStateClass(display.state));
  if (recurring) badge.classList.add("blx-agenda-recurring");
  badge.setAttribute("contenteditable", "false");
  badge.dataset.agendaDate = dateStr;
  badge.dataset.agendaRole = role;
  const roleIcon = createAgendaRoleIcon(role);
  if (roleIcon) badge.appendChild(roleIcon);
  badge.appendChild(document.createTextNode(display.label));

   // Recurrence indicator
   if (recurring) {
     const recur = document.createElement("span");
     recur.className = "blx-agenda-recurrence";
     recur.innerHTML = iconHtml(Repeat2, 14, { "stroke-width": "2.5" });
     badge.appendChild(recur);
   }

  // Click to edit agenda item (disabled in read-only mode)
  if (!isBlockReadOnly(container)) {
    badge.addEventListener("click", (e) => {
      e.stopPropagation();
      container.dispatchEvent(new CustomEvent("blx:agendaEdit", {
        bubbles: true,
        detail: { role: badge.dataset.agendaRole ?? role, date: badge.dataset.agendaDate ?? dateStr },
      }));
    });
  }

  return badge;
}
