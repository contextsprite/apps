/**
 * Icon utilities — thin wrapper around lucide icon definitions.
 *
 * Usage:
 *   import { iconHtml, X, Plus } from "../util/icons";
 *   el.innerHTML = iconHtml(X, 14);
 */

import type { IconNode } from "lucide";

export {
  Calendar1,
  CalendarDays,
  CalendarFold,
  Check,
  ChevronDown,
  CircleCheckBig,
  ChevronsLeft,
  ChevronsRight,
  Clipboard,
  ClipboardPaste,
  ClockFading,
  ClockPlus,
  Code,
  Copy,
  GripVertical,
  Heading1,
  Heading2,
  Heading3,
  Heading4,
  History,
  Image,
  Link,
  List,
  ListChecks,
  ListOrdered,
  Pause,
  Pencil,
  Pilcrow,
  Play,
  Plus,
  Repeat2,
  Scissors,
  Sparkles,
  TextQuote,
  Trash2,
  Ban,
  X,
} from "lucide";

/**
 * Return an HTML string for a lucide icon (for innerHTML contexts).
 */
export function iconHtml(
  def: IconNode,
  size: number = 16,
  attrs: Record<string, string> = {},
): string {
  const mergedAttrs: Record<string, string | number> = {
    xmlns: "http://www.w3.org/2000/svg",
    width: size,
    height: size,
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    "stroke-width": "2",
    "stroke-linecap": "round",
    "stroke-linejoin": "round",
    ...attrs,
  };

  const attrStr = Object.entries(mergedAttrs)
    .map(([k, v]) => `${k}="${v}"`)
    .join(" ");

  const children = def
    .map(([tag, a]) => {
      const tagAttrs = Object.entries(a)
        .map(([k, v]) => `${k}="${v}"`)
        .join(" ");
      return `<${tag} ${tagAttrs}/>`;
    })
    .join("");

  return `<svg ${attrStr}>${children}</svg>`;
}

import { CalendarDays as _CalDays, CalendarFold as _CalFold, Calendar1 as _Cal1 } from "lucide";

const AGENDA_ROLE_ICONS: Record<string, IconNode> = {
  due: _CalDays,
  scheduled: _CalFold,
  event: _Cal1,
};

/** Return a role icon <span> element for an agenda badge/label. */
export function createAgendaRoleIcon(role: string): HTMLSpanElement | null {
  const def = AGENDA_ROLE_ICONS[role];
  if (!def) return null;
  const el = document.createElement("span");
  el.className = "blx-agenda-role-icon";
  el.innerHTML = iconHtml(def, 12, { "stroke-width": "2.5" });
  return el;
}
