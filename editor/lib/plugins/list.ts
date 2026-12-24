import { AttributedString } from "../attributed-string";
import type { BlockTypePlugin, ConversionTarget, BlockMetadata } from "../schema";
import { renderAttributedString, reconcileAttributedString, getBlockDir, isBlockReadOnly } from "./render-utils";
import { classifyAgendaDate, agendaStateClass } from "../date-picker/agenda-utils";
import { iconHtml, Repeat2, createAgendaRoleIcon } from "../util/icons";

export interface ListMetadata {
  [key: string]: unknown;
  ordered: boolean;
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

/** Unordered list styles cycle: disc → circle → square */
const UNORDERED_STYLES = ["disc", "circle", "square"] as const;
/** Ordered list styles cycle: decimal → lower-alpha → lower-roman */
const ORDERED_STYLES = ["decimal", "lower-alpha", "lower-roman"] as const;

function applyListStyleByLevel(list: HTMLElement, ordered: boolean, indentLevel: number): void {
  const styles = ordered ? ORDERED_STYLES : UNORDERED_STYLES;
  const style = styles[indentLevel % styles.length];
  list.style.listStyleType = style;
}

export const listPlugin: BlockTypePlugin<ListMetadata> = {
  type: "list",
  label: "List",
  hasTextContent: true,

  defaultContent() {
    return AttributedString.empty();
  },

  defaultMetadata(): ListMetadata {
    return { ordered: false };
  },

  convertibleTo(): ConversionTarget[] {
    return [
      { type: "paragraph", label: "Paragraph", description: "Plain text block", shortcutHint: "Ctrl+Shift+0" },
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

  metadataFromConversion(_fromType: string, fromMetadata: BlockMetadata): ListMetadata {
    const result: ListMetadata = { ordered: false };
    // Preserve date role fields across type conversions
    if (fromMetadata.dueDate !== undefined) result.dueDate = fromMetadata.dueDate as string;
    if (fromMetadata.scheduledDate !== undefined) result.scheduledDate = fromMetadata.scheduledDate as string;
    if (fromMetadata.eventDate !== undefined) result.eventDate = fromMetadata.eventDate as string;
    if (fromMetadata.recurrence !== undefined) result.recurrence = fromMetadata.recurrence as ListMetadata["recurrence"];
    // Keep agendaDate in case conversion happens before migration
    if (fromMetadata.agendaDate !== undefined) result.agendaDate = fromMetadata.agendaDate as string;
    return result;
  },

  render(container, content, metadata) {
    container.innerHTML = "";
    const list = document.createElement(metadata.ordered ? "ol" : "ul");
    list.classList.add("blx-list", metadata.ordered ? "blx-list-ordered" : "blx-list-unordered");
    list.setAttribute("dir", getBlockDir(metadata));

    // Apply list-style cycling based on indent level
    const indentLevel = typeof metadata.indentLevel === "number" ? metadata.indentLevel : 0;
    applyListStyleByLevel(list, metadata.ordered, indentLevel);

    const li = document.createElement("li");
    li.setAttribute("contenteditable", "true");
    renderAttributedString(li, content);
    list.appendChild(li);
    container.appendChild(list);

    // Agenda badge (right-aligned, contenteditable=false)
    const dateInfo = resolveListDisplayDate(metadata);
    if (dateInfo) {
      container.style.display = "flex";
      container.style.alignItems = "baseline";
      list.style.flex = "1";
      container.appendChild(renderListAgendaBadge(dateInfo.date, dateInfo.role, !!metadata.recurrence, container));
    }

    return li;
  },

  update(container, contentEditable, content, metadata) {
    // If ordered/unordered changed, re-render
    const currentList = container.querySelector("ol, ul");
    if (currentList) {
      const isCurrentlyOrdered = currentList.tagName.toLowerCase() === "ol";
      if (isCurrentlyOrdered !== metadata.ordered) {
        this.render(container, content, metadata);
        return;
      }
      // Update list-style for indent level change
      const indentLevel = typeof metadata.indentLevel === "number" ? metadata.indentLevel : 0;
      applyListStyleByLevel(currentList as HTMLElement, metadata.ordered, indentLevel);
      (currentList as HTMLElement).setAttribute("dir", getBlockDir(metadata));
    }

    // Update agenda badge
    const existingBadge = container.querySelector(".blx-agenda-badge");
    const dateInfo = resolveListDisplayDate(metadata);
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
      } else if (currentList) {
        // Add new badge
        container.style.display = "flex";
        container.style.alignItems = "baseline";
        (currentList as HTMLElement).style.flex = "1";
        container.appendChild(renderListAgendaBadge(dateInfo.date, dateInfo.role, !!metadata.recurrence, container));
      }
    } else if (existingBadge) {
      // Remove badge and reset container styles
      existingBadge.remove();
      container.style.display = "";
      container.style.alignItems = "";
      if (currentList) {
        (currentList as HTMLElement).style.flex = "";
      }
    }

    if (contentEditable) {
      reconcileAttributedString(contentEditable, content);
    }
  },

  serializeMetadata(m) {
    const out: Record<string, unknown> = { ordered: m.ordered };
    if (m.dueDate) out.dueDate = m.dueDate;
    if (m.scheduledDate) out.scheduledDate = m.scheduledDate;
    if (m.eventDate) out.eventDate = m.eventDate;
    if (m.recurrence) out.recurrence = m.recurrence;
    if (m.agendaDate) out.agendaDate = m.agendaDate;
    return out;
  },

  deserializeMetadata(raw) {
    // Migrate legacy agendaDate → eventDate (lists are non-tasks)
    if (raw.agendaDate && !raw.dueDate && !raw.scheduledDate && !raw.eventDate) {
      raw.eventDate = raw.agendaDate;
      delete raw.agendaDate;
    }

    const result: ListMetadata = { ordered: raw.ordered === true };
    if (typeof raw.dueDate === "string") result.dueDate = raw.dueDate;
    if (typeof raw.scheduledDate === "string") result.scheduledDate = raw.scheduledDate;
    if (typeof raw.eventDate === "string") result.eventDate = raw.eventDate;
    if (raw.recurrence && typeof raw.recurrence === "object") {
      result.recurrence = raw.recurrence as ListMetadata["recurrence"];
    }
    // Keep agendaDate if it wasn't migrated (i.e., new fields already present)
    if (typeof raw.agendaDate === "string") result.agendaDate = raw.agendaDate;
    return result;
  },
};

/**
 * Resolve the most relevant date from list metadata for display.
 * Priority: dueDate > scheduledDate > eventDate > (legacy) agendaDate.
 */
function resolveListDisplayDate(metadata: ListMetadata): { date: string; role: "due" | "scheduled" | "event" } | null {
  if (metadata.dueDate) return { date: typeof metadata.dueDate === "string" ? metadata.dueDate : String(metadata.dueDate), role: "due" };
  if (metadata.scheduledDate) return { date: typeof metadata.scheduledDate === "string" ? metadata.scheduledDate : String(metadata.scheduledDate), role: "scheduled" };
  if (metadata.eventDate) return { date: typeof metadata.eventDate === "string" ? metadata.eventDate : String(metadata.eventDate), role: "event" };
  // Legacy fallback
  if (metadata.agendaDate) return { date: typeof metadata.agendaDate === "string" ? metadata.agendaDate : String(metadata.agendaDate), role: "event" };
  return null;
}

/** Create an agenda badge element for list blocks. */
function renderListAgendaBadge(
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
        detail: { role, date: dateStr },
      }));
    });
  }

  return badge;
}
