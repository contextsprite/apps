/**
 * Utilities for agenda date formatting and state classification.
 *
 * All dates are ISO 8601 date-only strings ("YYYY-MM-DD").
 * No time component, no timezone — dates are interpreted in the user's local timezone.
 */

/** Agenda item urgency states, used for badge/label styling. */
export type AgendaState =
  | "overdue"
  | "today"
  | "tomorrow"
  | "upcoming"   // 2–7 days away (shows day name)
  | "future"     // > 7 days away (shows date)
  | "past"       // past event (not overdue — informational only)
  | "ongoing";   // scheduled item past its date (still active)

export interface AgendaDisplay {
  /** Human-readable label for the badge/label (e.g. "Tomorrow", "Mar 15", "Overdue: Mar 1"). */
  label: string;
  /** CSS class suffix for styling (e.g. "blx-agenda-overdue"). */
  state: AgendaState;
}

/**
 * Parse an ISO date string ("YYYY-MM-DD") into a Date at midnight local time.
 * Returns null for invalid inputs.
 */
export function parseAgendaDate(iso: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return null;
  const [y, m, d] = iso.split("-").map(Number);
  const date = new Date(y, m - 1, d);
  // Validate the parsed date matches the input (catches invalid dates like Feb 30)
  if (date.getFullYear() !== y || date.getMonth() !== m - 1 || date.getDate() !== d) {
    return null;
  }
  return date;
}

/**
 * Format a Date as "YYYY-MM-DD" (ISO 8601 date-only).
 */
export function formatAgendaDateISO(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/** Day names for "upcoming" state (2–7 days away). */
const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** Short month names for display. */
const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** Full month names for calendar header. */
export const MONTH_NAMES_FULL = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

/**
 * Format a date for short display (e.g. "Mar 15" or "Mar 15, 2025" if different year).
 */
function formatShortDate(date: Date, referenceDate: Date): string {
  const month = MONTH_NAMES[date.getMonth()];
  const day = date.getDate();
  if (date.getFullYear() !== referenceDate.getFullYear()) {
    return `${month} ${day}, ${date.getFullYear()}`;
  }
  return `${month} ${day}`;
}

/**
 * Compute the number of calendar days between two dates.
 * Positive = target is in the future, negative = target is in the past.
 */
function daysBetween(from: Date, to: Date): number {
  const fromMidnight = new Date(from.getFullYear(), from.getMonth(), from.getDate());
  const toMidnight = new Date(to.getFullYear(), to.getMonth(), to.getDate());
  return Math.round((toMidnight.getTime() - fromMidnight.getTime()) / (1000 * 60 * 60 * 24));
}

/**
 * Classify an agenda date and produce a display label + state.
 *
 * @param agendaDate - ISO date string ("YYYY-MM-DD")
 * @param now - Reference date (defaults to current date). Pass explicitly for testability.
 * @param role - Date role: "due" (default), "scheduled", or "event". Affects past-date classification.
 */
export function classifyAgendaDate(
  agendaDate: string,
  now?: Date,
  role?: "due" | "scheduled" | "event",
): AgendaDisplay {
  const date = parseAgendaDate(agendaDate);
  if (!date) {
    return { label: agendaDate, state: "future" };
  }

  const reference = now ?? new Date();
  const days = daysBetween(reference, date);

  if (days < 0) {
    // Past dates: state depends on role
    if (role === "event") {
      return {
        label: formatShortDate(date, reference),
        state: "past",
      };
    }
    if (role === "scheduled") {
      return {
        label: formatShortDate(date, reference),
        state: "ongoing",
      };
    }
    // Default (due): overdue
    return {
      label: `Overdue: ${formatShortDate(date, reference)}`,
      state: "overdue",
    };
  }

  if (days === 0) {
    return { label: "Today", state: "today" };
  }

  if (days === 1) {
    return { label: "Tomorrow", state: "tomorrow" };
  }

  if (days <= 7) {
    return { label: DAY_NAMES[date.getDay()], state: "upcoming" };
  }

  return {
    label: formatShortDate(date, reference),
    state: "future",
  };
}

/**
 * CSS class for a given agenda state.
 */
export function agendaStateClass(state: AgendaState): string {
  return `blx-agenda-${state}`;
}
