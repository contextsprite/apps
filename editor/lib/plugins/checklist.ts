import { AttributedString } from "../attributed-string";
import type { BlockTypePlugin, ConversionTarget, BlockMetadata } from "../schema";
import { renderAttributedString, reconcileAttributedString, getBlockDir, isBlockReadOnly } from "./render-utils";
import { classifyAgendaDate, agendaStateClass } from "../date-picker/agenda-utils";
import { iconHtml, Repeat2, createAgendaRoleIcon } from "../util/icons";

export interface ChecklistMetadata {
  [key: string]: unknown;
  checked: boolean;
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

export const checklistPlugin: BlockTypePlugin<ChecklistMetadata> = {
  type: "checklist",
  label: "Checklist",
  hasTextContent: true,

  defaultContent() {
    return AttributedString.empty();
  },

  defaultMetadata(): ChecklistMetadata {
    return { checked: false };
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
      { type: "blockquote", label: "Quote", description: "Blockquote text" },
      { type: "code", label: "Code Block", description: "Syntax-highlighted code", metadata: { language: "plain" } },
    ];
  },

  metadataFromConversion(_fromType: string, fromMetadata: BlockMetadata): ChecklistMetadata {
    const result: ChecklistMetadata = { checked: false };
    // Preserve date role fields across type conversions
    if (fromMetadata.dueDate !== undefined) result.dueDate = fromMetadata.dueDate as string;
    if (fromMetadata.scheduledDate !== undefined) result.scheduledDate = fromMetadata.scheduledDate as string;
    if (fromMetadata.eventDate !== undefined) result.eventDate = fromMetadata.eventDate as string;
    if (fromMetadata.recurrence !== undefined) result.recurrence = fromMetadata.recurrence as ChecklistMetadata["recurrence"];
    // Keep agendaDate in case conversion happens before migration
    if (fromMetadata.agendaDate !== undefined) result.agendaDate = fromMetadata.agendaDate as string;
    return result;
  },

  render(container, content, metadata) {
    container.innerHTML = "";

    const list = document.createElement("ul");
    list.classList.add("blx-checklist");
    list.setAttribute("dir", getBlockDir(metadata));

    const li = document.createElement("li");
    li.classList.add("blx-checklist-item");
    if (metadata.checked) {
      li.classList.add("blx-checklist-checked");
    }

    // Create checkbox
    const readOnly = isBlockReadOnly(container);
    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.classList.add("blx-checklist-checkbox");
    checkbox.checked = metadata.checked;
    checkbox.setAttribute("contenteditable", "false");
    if (readOnly) checkbox.disabled = true;

    if (!readOnly) {
      // Dispatch custom event when checkbox is clicked.
      // We use the click event and read checkbox.checked AFTER the browser's
      // native toggle so that the visual state and our model stay in sync.
      // (Using mousedown + preventDefault broke unchecking: the subsequent
      // click event would re-toggle the checkbox when the DOM node wasn't moved.)
      checkbox.addEventListener("click", (e) => {
        e.stopPropagation();
        const event = new CustomEvent("blx:checklistToggle", {
          bubbles: true,
          detail: { checked: checkbox.checked },
        });
        container.dispatchEvent(event);
      });
    }

    // Create content span
    const contentSpan = document.createElement("span");
    contentSpan.classList.add("blx-checklist-content");
    contentSpan.setAttribute("contenteditable", "true");
    renderAttributedString(contentSpan, content);

    li.appendChild(checkbox);
    li.appendChild(contentSpan);

    // Agenda badge (right-aligned, contenteditable=false)
    const dateInfo = resolveChecklistDisplayDate(metadata);
    if (dateInfo) {
      li.appendChild(renderAgendaBadge(dateInfo.date, dateInfo.role, metadata.checked, !!metadata.recurrence, container));
    }

    list.appendChild(li);
    container.appendChild(list);

    return contentSpan;
  },

  update(container, contentEditable, content, metadata) {
    if (!contentEditable) return;

    // Update checkbox state
    const checkbox = container.querySelector<HTMLInputElement>(".blx-checklist-checkbox");
    const li = container.querySelector(".blx-checklist-item");

    if (checkbox) {
      checkbox.checked = metadata.checked;
    }

    if (li) {
      if (metadata.checked) {
        li.classList.add("blx-checklist-checked");
      } else {
        li.classList.remove("blx-checklist-checked");
      }
    }

    const list = container.querySelector("ul");
    if (list) {
      list.setAttribute("dir", getBlockDir(metadata));
    }

    // Update agenda badge
    const existingBadge = container.querySelector(".blx-agenda-badge");
    const dateInfo = resolveChecklistDisplayDate(metadata);
    if (dateInfo) {
      const li2 = container.querySelector(".blx-checklist-item");
      if (existingBadge) {
        // Update existing badge
        const display = classifyAgendaDate(dateInfo.date, undefined, dateInfo.role);
        existingBadge.textContent = "";
        const roleIcon = createAgendaRoleIcon(dateInfo.role);
        if (roleIcon) existingBadge.appendChild(roleIcon);
        existingBadge.appendChild(document.createTextNode(display.label));
        existingBadge.className = `blx-agenda-badge ${agendaStateClass(display.state)}`;
        if (metadata.checked) existingBadge.classList.add("blx-agenda-done");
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
      } else if (li2) {
        // Add new badge
        li2.appendChild(renderAgendaBadge(dateInfo.date, dateInfo.role, metadata.checked, !!metadata.recurrence, container));
      }
    } else if (existingBadge) {
      existingBadge.remove();
    }

    reconcileAttributedString(contentEditable, content);
  },

  serializeMetadata(m) {
    const out: Record<string, unknown> = { checked: m.checked };
    if (m.dueDate) out.dueDate = m.dueDate;
    if (m.scheduledDate) out.scheduledDate = m.scheduledDate;
    if (m.eventDate) out.eventDate = m.eventDate;
    if (m.recurrence) out.recurrence = m.recurrence;
    if (m.agendaDate) out.agendaDate = m.agendaDate;
    return out;
  },

  deserializeMetadata(raw) {
    // Migrate legacy agendaDate → dueDate (checklists are tasks)
    if (raw.agendaDate && !raw.dueDate && !raw.scheduledDate && !raw.eventDate) {
      raw.dueDate = raw.agendaDate;
      delete raw.agendaDate;
    }

    const result: ChecklistMetadata = { checked: raw.checked === true };
    if (typeof raw.dueDate === "string") result.dueDate = raw.dueDate;
    if (typeof raw.scheduledDate === "string") result.scheduledDate = raw.scheduledDate;
    if (typeof raw.eventDate === "string") result.eventDate = raw.eventDate;
    if (raw.recurrence && typeof raw.recurrence === "object") {
      result.recurrence = raw.recurrence as ChecklistMetadata["recurrence"];
    }
    // Keep agendaDate if it wasn't migrated (i.e., new fields already present)
    if (typeof raw.agendaDate === "string") result.agendaDate = raw.agendaDate;
    return result;
  },
};

/**
 * Resolve the most relevant date from metadata for display.
 * Priority: dueDate > scheduledDate > eventDate > (legacy) agendaDate.
 */
function resolveChecklistDisplayDate(metadata: ChecklistMetadata): { date: string; role: "due" | "scheduled" | "event" } | null {
  if (metadata.dueDate) return { date: typeof metadata.dueDate === "string" ? metadata.dueDate : String(metadata.dueDate), role: "due" };
  if (metadata.scheduledDate) return { date: typeof metadata.scheduledDate === "string" ? metadata.scheduledDate : String(metadata.scheduledDate), role: "scheduled" };
  if (metadata.eventDate) return { date: typeof metadata.eventDate === "string" ? metadata.eventDate : String(metadata.eventDate), role: "event" };
  // Legacy fallback
  if (metadata.agendaDate) return { date: typeof metadata.agendaDate === "string" ? metadata.agendaDate : String(metadata.agendaDate), role: "due" };
  return null;
}

/** Create an agenda badge element for checklist items. */
function renderAgendaBadge(
  dateStr: string,
  role: "due" | "scheduled" | "event",
  checked: boolean,
  recurring: boolean,
  container: HTMLElement,
): HTMLElement {
  const display = classifyAgendaDate(dateStr, undefined, role);
  const badge = document.createElement("span");
  badge.classList.add("blx-agenda-badge", agendaStateClass(display.state));
  if (checked) badge.classList.add("blx-agenda-done");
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
