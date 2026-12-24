import { AttributedString } from "../attributed-string";
import type { BlockTypePlugin, ConversionTarget, BlockMetadata } from "../schema";
import { renderAttributedString, reconcileAttributedString, getBlockDir, isBlockReadOnly } from "./render-utils";
import { ContextMenu, type MenuItem } from "../ui/context-menu";
import { dismissOnClickOutside, type DismissHandle } from "../ui/dismiss";
import { classifyAgendaDate, agendaStateClass } from "../date-picker/agenda-utils";
import { iconHtml, Repeat2, createAgendaRoleIcon } from "../util/icons";

export type TaskStatus = "todo" | "in-progress" | "done";

export interface HeadingMetadata {
  [key: string]: unknown;
  level: 1 | 2 | 3 | 4;
  taskStatus?: TaskStatus;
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

const TASK_STATUS_CYCLE: Record<TaskStatus, TaskStatus> = {
  "todo": "in-progress",
  "in-progress": "done",
  "done": "todo",
};

const TASK_STATUS_ITEMS: { id: TaskStatus | "remove"; label: string; section: string }[] = [
  { id: "todo", label: "To Do", section: "status" },
  { id: "in-progress", label: "In Progress", section: "status" },
  { id: "done", label: "Done", section: "status" },
  { id: "remove", label: "Remove status", section: "danger" },
];

/**
 * Open a context menu on the task indicator to pick a specific status.
 * Dispatches `blx:headingTaskToggle` on select.
 */
function openTaskStatusMenu(e: MouseEvent, container: HTMLElement): void {
  e.preventDefault();
  e.stopPropagation();

  const menu = new ContextMenu({ className: "blx-task-status-menu" });
  // Find editor root to append menu for CSS variable inheritance
  const editorRoot = container.closest(".blx-editor") ?? document.body;
  editorRoot.appendChild(menu.el);

  let dismissHandle: DismissHandle | null = null;

  const cleanup = () => {
    menu.destroy();
    dismissHandle?.remove();
    dismissHandle = null;
  };

  menu.onSelect = (item: MenuItem) => {
    cleanup();
    const status = item.id === "remove" ? null : item.id;
    container.dispatchEvent(new CustomEvent("blx:headingTaskToggle", {
      bubbles: true,
      detail: { taskStatus: status },
    }));
  };

  menu.onClose = cleanup;

  const items: MenuItem[] = TASK_STATUS_ITEMS.map((s) => ({
    id: s.id,
    label: s.label,
    section: s.section,
    danger: s.id === "remove",
  }));

  const anchorRect = new DOMRect(e.clientX, e.clientY, 0, 0);
  menu.show(anchorRect, items);

  dismissHandle = dismissOnClickOutside(menu.el, cleanup);
}

/** Fold indicator bar shown below folded headings. Hidden by default via CSS,
 *  becomes visible when the block has `.blx-heading-folded`. Clicking it unfolds. */
function createFoldIndicator(container: HTMLElement): HTMLElement {
  const bar = document.createElement("div");
  bar.classList.add("blx-fold-indicator");
  bar.setAttribute("contenteditable", "false");
  bar.addEventListener("click", (e) => {
    e.stopPropagation();
    e.preventDefault();
    container.dispatchEvent(new CustomEvent("blx:headingFoldToggle", {
      bubbles: true,
      detail: { blockId: container.dataset?.blockId },
    }));
  });
  return bar;
}

export const headingPlugin: BlockTypePlugin<HeadingMetadata> = {
  type: "heading",
  label: "Heading",
  hasTextContent: true,

  defaultContent() {
    return AttributedString.empty();
  },

  defaultMetadata(): HeadingMetadata {
    return { level: 1 };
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

  metadataFromConversion(fromType: string, fromMetadata: BlockMetadata): HeadingMetadata {
    // Preserve heading level and taskStatus when converting from another heading
    if (fromType === "heading" && typeof fromMetadata.level === "number") {
      const result: HeadingMetadata = { level: fromMetadata.level as HeadingMetadata["level"] };
      if (fromMetadata.taskStatus === "todo" || fromMetadata.taskStatus === "in-progress" || fromMetadata.taskStatus === "done") {
        result.taskStatus = fromMetadata.taskStatus;
      }
      // Preserve date role fields across conversions
      if (fromMetadata.dueDate !== undefined) result.dueDate = fromMetadata.dueDate as string;
      if (fromMetadata.scheduledDate !== undefined) result.scheduledDate = fromMetadata.scheduledDate as string;
      if (fromMetadata.eventDate !== undefined) result.eventDate = fromMetadata.eventDate as string;
      if (fromMetadata.recurrence !== undefined) result.recurrence = fromMetadata.recurrence as HeadingMetadata["recurrence"];
      // Keep agendaDate in case conversion happens before migration
      if (fromMetadata.agendaDate !== undefined) result.agendaDate = fromMetadata.agendaDate as string;
      return result;
    }
    // Preserve date fields when converting from other types to heading
    const result: HeadingMetadata = { level: 1 };
    if (fromMetadata.dueDate !== undefined) result.dueDate = fromMetadata.dueDate as string;
    if (fromMetadata.scheduledDate !== undefined) result.scheduledDate = fromMetadata.scheduledDate as string;
    if (fromMetadata.eventDate !== undefined) result.eventDate = fromMetadata.eventDate as string;
    if (fromMetadata.recurrence !== undefined) result.recurrence = fromMetadata.recurrence as HeadingMetadata["recurrence"];
    // Keep agendaDate in case conversion happens before migration
    if (fromMetadata.agendaDate !== undefined) result.agendaDate = fromMetadata.agendaDate as string;
    return result;
  },

  render(container, content, metadata) {
    container.innerHTML = "";

    const tag = `h${metadata.level}` as keyof HTMLElementTagNameMap;

    // When taskStatus is set, wrap in a flex container with a clickable indicator
    const readOnly = isBlockReadOnly(container);
    if (metadata.taskStatus) {
      const wrapper = document.createElement("div");
      wrapper.classList.add("blx-heading-wrapper");

      const indicator = document.createElement("button");
      indicator.classList.add("blx-heading-task-indicator", `blx-task-${metadata.taskStatus}`);
      indicator.setAttribute("contenteditable", "false");
      indicator.setAttribute("tabindex", "-1");
      indicator.setAttribute("aria-label", `Task: ${metadata.taskStatus}`);
      indicator.dataset.taskStatus = metadata.taskStatus;

      if (!readOnly) {
        indicator.addEventListener("click", (e) => {
          e.stopPropagation();
          e.preventDefault();
          const current = (e.currentTarget as HTMLButtonElement).dataset.taskStatus as TaskStatus;
          const next = TASK_STATUS_CYCLE[current];
          container.dispatchEvent(new CustomEvent("blx:headingTaskToggle", {
            bubbles: true,
            detail: { taskStatus: next },
          }));
        });

        indicator.addEventListener("contextmenu", (e) => {
          openTaskStatusMenu(e, container);
        });

      // Long-press on mobile: some browsers don't fire contextmenu on long-press,
      // so detect it via touch events with a 500ms threshold.
      let longPressTimer: ReturnType<typeof setTimeout> | null = null;
      indicator.addEventListener("touchstart", (e) => {
        longPressTimer = setTimeout(() => {
          longPressTimer = null;
          const touch = e.touches[0];
          if (!touch) return;
          // Synthesize a MouseEvent at the touch position for the menu
          const synth = new MouseEvent("contextmenu", {
            bubbles: true,
            cancelable: true,
            clientX: touch.clientX,
            clientY: touch.clientY,
          });
          openTaskStatusMenu(synth, container);
        }, 500);
      }, { passive: true });
      indicator.addEventListener("touchend", () => {
        if (longPressTimer) { clearTimeout(longPressTimer); longPressTimer = null; }
      }, { passive: true });
      indicator.addEventListener("touchmove", () => {
        if (longPressTimer) { clearTimeout(longPressTimer); longPressTimer = null; }
      }, { passive: true });
      } // end if (!readOnly)

      // Agenda label — positioned above heading text in the margin
      const dateInfo = resolveDisplayDate(metadata);
      if (dateInfo) {
        wrapper.appendChild(renderAgendaLabel(dateInfo.date, dateInfo.role, metadata.taskStatus === "done", !!metadata.recurrence, container));
      }

      wrapper.appendChild(indicator);

      const el = document.createElement(tag);
      el.classList.add("blx-heading", `blx-heading-${metadata.level}`, "blx-heading-task", `blx-heading-task-${metadata.taskStatus}`);
      el.setAttribute("contenteditable", "true");
      el.setAttribute("dir", getBlockDir(metadata));
      renderAttributedString(el, content);

      wrapper.appendChild(el);
      container.appendChild(wrapper);
      container.appendChild(createFoldIndicator(container));
      return el;
    }

    // Standard heading without task status
    const dateInfo = resolveDisplayDate(metadata);
    if (dateInfo) {
      const wrapper = document.createElement("div");
      wrapper.classList.add("blx-heading-wrapper");
      wrapper.appendChild(renderAgendaLabel(dateInfo.date, dateInfo.role, false, !!metadata.recurrence, container));
      const el = document.createElement(tag);
      el.classList.add("blx-heading", `blx-heading-${metadata.level}`);
      el.setAttribute("contenteditable", "true");
      el.setAttribute("dir", getBlockDir(metadata));
      renderAttributedString(el, content);
      wrapper.appendChild(el);
      container.appendChild(wrapper);
      container.appendChild(createFoldIndicator(container));
      return el;
    }

    const el = document.createElement(tag);
    el.classList.add("blx-heading", `blx-heading-${metadata.level}`);
    el.setAttribute("contenteditable", "true");
    el.setAttribute("dir", getBlockDir(metadata));
    renderAttributedString(el, content);
    container.appendChild(el);
    container.appendChild(createFoldIndicator(container));
    return el;
  },

  update(container, contentEditable, content, metadata) {
    const currentTag = contentEditable?.tagName.toLowerCase();
    const hasIndicator = !!container.querySelector(".blx-heading-task-indicator");
    const needsIndicator = !!metadata.taskStatus;

    // Re-render if level changed, indicator presence changed, or wrapper presence
    // changed due to a date being added/removed on a non-task heading
    const hasWrapper = !!container.querySelector(".blx-heading-wrapper");
    const needsWrapper = needsIndicator || !!resolveDisplayDate(metadata);
    if (!contentEditable || currentTag !== `h${metadata.level}` || hasIndicator !== needsIndicator || hasWrapper !== needsWrapper) {
      this.render(container, content, metadata);
      return;
    }

    // Update indicator status class and data attribute if present
    if (needsIndicator) {
      const indicator = container.querySelector<HTMLButtonElement>(".blx-heading-task-indicator");
      if (indicator) {
        indicator.className = `blx-heading-task-indicator blx-task-${metadata.taskStatus}`;
        indicator.setAttribute("aria-label", `Task: ${metadata.taskStatus}`);
        indicator.dataset.taskStatus = metadata.taskStatus;
      }
      contentEditable.className = `blx-heading blx-heading-${metadata.level} blx-heading-task blx-heading-task-${metadata.taskStatus}`;
    }

    // Update agenda label
    const existingLabel = container.querySelector(".blx-agenda-label");
    const dateInfo = resolveDisplayDate(metadata);
    if (dateInfo) {
      const wrapper = container.querySelector(".blx-heading-wrapper");
      if (existingLabel) {
        const display = classifyAgendaDate(dateInfo.date, undefined, dateInfo.role);
        const textEl = existingLabel.querySelector(".blx-agenda-label-text");
        if (textEl) {
          // Update text without wiping child elements — set first text node only
          textEl.childNodes.forEach(n => { if (n.nodeType === Node.TEXT_NODE) n.remove(); });
          // Ensure role icon exists
          let existingRoleIcon = textEl.querySelector(".blx-agenda-role-icon");
          if (!existingRoleIcon) {
            existingRoleIcon = createAgendaRoleIcon(dateInfo.role);
            if (existingRoleIcon) textEl.insertBefore(existingRoleIcon, textEl.firstChild);
          }
          // Insert text after role icon
          const afterNode = existingRoleIcon?.nextSibling ?? textEl.firstChild;
          textEl.insertBefore(document.createTextNode(display.label), afterNode);
        }
        existingLabel.className = `blx-agenda-label ${agendaStateClass(display.state)}`;
        if (metadata.taskStatus === "done") existingLabel.classList.add("blx-agenda-done");
        if (metadata.recurrence) existingLabel.classList.add("blx-agenda-recurring");
        (existingLabel as HTMLElement).dataset.agendaDate = dateInfo.date;
        (existingLabel as HTMLElement).dataset.agendaRole = dateInfo.role;
        // Update recurrence indicator — lives inside label-text so pill covers it
         const existingRecur = existingLabel.querySelector(".blx-agenda-recurrence");
         if (metadata.recurrence && !existingRecur && textEl) {
           const recur = document.createElement("span");
           recur.className = "blx-agenda-recurrence";
           recur.innerHTML = iconHtml(Repeat2, 14, { "stroke-width": "2.5" });
           textEl.appendChild(recur);
         } else if (!metadata.recurrence && existingRecur) {
           existingRecur.remove();
         }
      } else if (wrapper) {
        wrapper.insertBefore(
          renderAgendaLabel(dateInfo.date, dateInfo.role, metadata.taskStatus === "done", !!metadata.recurrence, container),
          wrapper.firstChild,
        );
      }
    } else if (existingLabel) {
      existingLabel.remove();
    }

    contentEditable.setAttribute("dir", getBlockDir(metadata));
    reconcileAttributedString(contentEditable, content);
  },

  serializeMetadata(m) {
    const out: Record<string, unknown> = { level: m.level };
    if (m.taskStatus) out.taskStatus = m.taskStatus;
    if (m.dueDate) out.dueDate = m.dueDate;
    if (m.scheduledDate) out.scheduledDate = m.scheduledDate;
    if (m.eventDate) out.eventDate = m.eventDate;
    if (m.recurrence) out.recurrence = m.recurrence;
    if (m.agendaDate) out.agendaDate = m.agendaDate;
    return out;
  },

  deserializeMetadata(raw) {
    // Migrate legacy agendaDate → dueDate (headings are tasks)
    if (raw.agendaDate && !raw.dueDate && !raw.scheduledDate && !raw.eventDate) {
      raw.dueDate = raw.agendaDate;
      delete raw.agendaDate;
    }

    const level = typeof raw.level === "number" ? raw.level : 1;
    const result: HeadingMetadata = {
      level: Math.max(1, Math.min(4, level)) as HeadingMetadata["level"],
    };
    if (raw.taskStatus === "todo" || raw.taskStatus === "in-progress" || raw.taskStatus === "done") {
      result.taskStatus = raw.taskStatus;
    }
    if (typeof raw.dueDate === "string") result.dueDate = raw.dueDate;
    if (typeof raw.scheduledDate === "string") result.scheduledDate = raw.scheduledDate;
    if (typeof raw.eventDate === "string") result.eventDate = raw.eventDate;
    if (raw.recurrence && typeof raw.recurrence === "object") {
      result.recurrence = raw.recurrence as HeadingMetadata["recurrence"];
    }
    // Keep agendaDate if it wasn't migrated (i.e., new fields already present)
    if (typeof raw.agendaDate === "string") result.agendaDate = raw.agendaDate;
    return result;
  },
};

/**
 * Resolve the most relevant date from metadata for display.
 * Priority: dueDate > scheduledDate > eventDate > (legacy) agendaDate.
 * Returns the date string and its role, or null if no date is set.
 */
function resolveDisplayDate(metadata: HeadingMetadata): { date: string; role: "due" | "scheduled" | "event" } | null {
  if (metadata.dueDate) return { date: typeof metadata.dueDate === "string" ? metadata.dueDate : String(metadata.dueDate), role: "due" };
  if (metadata.scheduledDate) return { date: typeof metadata.scheduledDate === "string" ? metadata.scheduledDate : String(metadata.scheduledDate), role: "scheduled" };
  if (metadata.eventDate) return { date: typeof metadata.eventDate === "string" ? metadata.eventDate : String(metadata.eventDate), role: "event" };
  // Legacy fallback
  if (metadata.agendaDate) return { date: typeof metadata.agendaDate === "string" ? metadata.agendaDate : String(metadata.agendaDate), role: "due" };
  return null;
}

/** Create an agenda label element for task headings (positioned above in margin).
 *  Structure: outer span (flex layout) > inner span.blx-agenda-label-text (pill styling). */
function renderAgendaLabel(
  dateStr: string,
  role: "due" | "scheduled" | "event",
  done: boolean,
  recurring: boolean,
  container: HTMLElement,
): HTMLElement {
  const display = classifyAgendaDate(dateStr, undefined, role);
  const label = document.createElement("span");
  label.classList.add("blx-agenda-label", agendaStateClass(display.state));
  if (done) label.classList.add("blx-agenda-done");
  if (recurring) label.classList.add("blx-agenda-recurring");
  label.setAttribute("contenteditable", "false");
  label.dataset.agendaDate = dateStr;
  label.dataset.agendaRole = role;

  const text = document.createElement("span");
  text.className = "blx-agenda-label-text";
  // Role icon before text
  const roleIcon = createAgendaRoleIcon(role);
  if (roleIcon) text.appendChild(roleIcon);
  text.appendChild(document.createTextNode(display.label));

  // Recurrence indicator — inside label-text so pill background covers both
   if (recurring) {
     const recur = document.createElement("span");
     recur.className = "blx-agenda-recurrence";
     recur.innerHTML = iconHtml(Repeat2, 14, { "stroke-width": "2.5" });
     text.appendChild(recur);
   }

  label.appendChild(text);

  // Click to edit agenda item (disabled in read-only mode)
  // Read from dataset so the event reflects any updates made by plugin.update()
  if (!isBlockReadOnly(container)) {
    label.addEventListener("click", (e) => {
      e.stopPropagation();
      container.dispatchEvent(new CustomEvent("blx:agendaEdit", {
        bubbles: true,
        detail: { role: label.dataset.agendaRole ?? role, date: label.dataset.agendaDate ?? dateStr },
      }));
    });
  }

  return label;
}
