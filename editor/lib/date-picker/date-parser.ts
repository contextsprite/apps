/**
 * Natural language date parser for the @ agenda trigger.
 *
 * Parses common date phrases ("tomorrow", "next friday", "march 15") into
 * date suggestions. Designed to be lightweight (no external dependencies)
 * and handle the most common patterns users type.
 */

import { formatAgendaDateISO, MONTH_NAMES_FULL } from "./agenda-utils";

/** A parsed date suggestion shown in the picker. */
export interface DateSuggestion {
  /** Human-readable label (e.g. "Tomorrow", "Next Friday") */
  label: string;
  /** Formatted date description (e.g. "Wed, Mar 11") */
  description: string;
  /** The resolved Date object */
  date: Date;
  /** ISO date string ("YYYY-MM-DD") */
  isoDate: string;
}

const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const DAY_ABBREVS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
const MONTH_ABBREVS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const MONTH_NAMES_LOWER = MONTH_NAMES_FULL.map(m => m.toLowerCase());

/** Short month names for description formatting. */
const MONTH_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** Format a date as "Wed, Mar 11" for the description field. */
function formatDescription(d: Date, ref: Date): string {
  const dayName = DAY_NAMES[d.getDay()].slice(0, 3);
  const month = MONTH_SHORT[d.getMonth()];
  const day = d.getDate();
  if (d.getFullYear() !== ref.getFullYear()) {
    return `${dayName}, ${month} ${day}, ${d.getFullYear()}`;
  }
  return `${dayName}, ${month} ${day}`;
}

/** Get the next occurrence of a given day-of-week (0=Sun, 6=Sat), never today. */
function nextDayOfWeek(ref: Date, targetDay: number): Date {
  const d = new Date(ref.getFullYear(), ref.getMonth(), ref.getDate());
  const currentDay = d.getDay();
  let daysAhead = targetDay - currentDay;
  if (daysAhead <= 0) daysAhead += 7;
  d.setDate(d.getDate() + daysAhead);
  return d;
}

/** Get the occurrence of a day-of-week that's at least 7 days away ("next" modifier). */
function nextWeekDayOfWeek(ref: Date, targetDay: number): Date {
  const d = nextDayOfWeek(ref, targetDay);
  // If the nearest occurrence is less than 7 days away, skip to the one after
  const refMidnight = new Date(ref.getFullYear(), ref.getMonth(), ref.getDate());
  const diff = Math.round((d.getTime() - refMidnight.getTime()) / (1000 * 60 * 60 * 24));
  if (diff < 7) {
    d.setDate(d.getDate() + 7);
  }
  return d;
}

function makeSuggestion(label: string, date: Date, ref: Date): DateSuggestion {
  return {
    label,
    description: formatDescription(date, ref),
    date,
    isoDate: formatAgendaDateISO(date),
  };
}

/**
 * Parse a natural language date query into suggestions.
 *
 * Returns up to 5 suggestions sorted by relevance. Empty query returns
 * empty array (the caller should show the default calendar UI).
 */
export function parseDateQuery(query: string, now?: Date): DateSuggestion[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];

  const ref = now ?? new Date();
  const results: DateSuggestion[] = [];
  const seen = new Set<string>(); // Deduplicate by isoDate

  function add(label: string, date: Date): void {
    const iso = formatAgendaDateISO(date);
    if (seen.has(iso)) return;
    seen.add(iso);
    results.push(makeSuggestion(label, date, ref));
  }

  // 1. Relative words
  const relatives: Array<{ names: string[]; offset: number }> = [
    { names: ["today"], offset: 0 },
    { names: ["tomorrow"], offset: 1 },
    { names: ["yesterday"], offset: -1 },
  ];
  for (const rel of relatives) {
    for (const name of rel.names) {
      if (name.startsWith(q) || q.startsWith(name)) {
        const d = new Date(ref.getFullYear(), ref.getMonth(), ref.getDate());
        d.setDate(d.getDate() + rel.offset);
        add(name.charAt(0).toUpperCase() + name.slice(1), d);
        break;
      }
    }
  }

  // 2. Day-of-week names (next occurrence, never today)
  for (let i = 0; i < 7; i++) {
    const fullName = DAY_NAMES[i].toLowerCase();
    const abbrev = DAY_ABBREVS[i];
    if (fullName.startsWith(q) || abbrev.startsWith(q)) {
      add(DAY_NAMES[i], nextDayOfWeek(ref, i));
    }
  }

  // 3. "next X" patterns
  if (q.startsWith("next") || "next".startsWith(q)) {
    const rest = q.length > 4 ? q.slice(4).trim() : "";

    if (q.length <= 4) {
      // Just "n", "ne", "nex", "next" — show common next options
      const d7 = new Date(ref.getFullYear(), ref.getMonth(), ref.getDate());
      d7.setDate(d7.getDate() + 7);
      add("Next week", d7);
      const dm = new Date(ref.getFullYear(), ref.getMonth(), ref.getDate());
      dm.setMonth(dm.getMonth() + 1);
      add("Next month", dm);
    } else {
      // "next week"
      if ("week".startsWith(rest)) {
        const d = new Date(ref.getFullYear(), ref.getMonth(), ref.getDate());
        d.setDate(d.getDate() + 7);
        add("Next week", d);
      }
      // "next month"
      if ("month".startsWith(rest)) {
        const d = new Date(ref.getFullYear(), ref.getMonth(), ref.getDate());
        d.setMonth(d.getMonth() + 1);
        add("Next month", d);
      }
      // "next {dayname}"
      for (let i = 0; i < 7; i++) {
        const fullName = DAY_NAMES[i].toLowerCase();
        const abbrev = DAY_ABBREVS[i];
        if (fullName.startsWith(rest) || abbrev.startsWith(rest)) {
          add(`Next ${DAY_NAMES[i]}`, nextWeekDayOfWeek(ref, i));
        }
      }
    }
  }

  // 4. Month names with optional day
  for (let m = 0; m < 12; m++) {
    const fullMonth = MONTH_NAMES_LOWER[m];
    const abbrev = MONTH_ABBREVS[m];

    // Check if query starts with month name or abbreviation
    let monthMatched = false;
    let restAfterMonth = "";

    if (q.length <= fullMonth.length && fullMonth.startsWith(q)) {
      monthMatched = true;
    } else if (q.startsWith(fullMonth)) {
      monthMatched = true;
      restAfterMonth = q.slice(fullMonth.length).trim();
    } else if (q.length <= 3 && abbrev.startsWith(q)) {
      monthMatched = true;
    } else if (q.startsWith(abbrev) && q.length > 3) {
      // "mar15" or "mar 15"
      monthMatched = true;
      restAfterMonth = q.slice(3).trim();
    }

    if (!monthMatched) continue;

    if (restAfterMonth) {
      // Parse day number
      const dayNum = parseInt(restAfterMonth, 10);
      if (dayNum >= 1 && dayNum <= 31) {
        // Try current year first, then next year
        let d = new Date(ref.getFullYear(), m, dayNum);
        if (d.getMonth() !== m) continue; // Invalid date (e.g., Feb 30)
        const refMidnight = new Date(ref.getFullYear(), ref.getMonth(), ref.getDate());
        if (d < refMidnight) {
          // Date is in the past this year, try next year
          d = new Date(ref.getFullYear() + 1, m, dayNum);
          if (d.getMonth() !== m) continue;
        }
        add(`${MONTH_NAMES_FULL[m]} ${dayNum}`, d);
      }
    } else {
      // Just the month name — show the 1st of that month (nearest future)
      let d = new Date(ref.getFullYear(), m, 1);
      const refMidnight = new Date(ref.getFullYear(), ref.getMonth(), ref.getDate());
      if (d < refMidnight) {
        d = new Date(ref.getFullYear() + 1, m, 1);
      }
      add(`${MONTH_NAMES_FULL[m]} 1`, d);
    }
  }

  // 5. Numeric slash dates: "3/15", "03/15"
  const slashMatch = /^(\d{1,2})\/(\d{1,2})$/.exec(q);
  if (slashMatch) {
    const month = parseInt(slashMatch[1], 10) - 1;
    const day = parseInt(slashMatch[2], 10);
    if (month >= 0 && month < 12 && day >= 1 && day <= 31) {
      let d = new Date(ref.getFullYear(), month, day);
      if (d.getMonth() === month) {
        const refMidnight = new Date(ref.getFullYear(), ref.getMonth(), ref.getDate());
        if (d < refMidnight) {
          d = new Date(ref.getFullYear() + 1, month, day);
        }
        if (d.getMonth() === month) {
          add(`${MONTH_NAMES_FULL[month]} ${day}`, d);
        }
      }
    }
  }

  // 6. Relative offset shorthand: "+3d", "+2w", "+1m"
  const offsetMatch = /^\+(\d+)\s*([dwm])/.exec(q);
  if (offsetMatch) {
    const n = parseInt(offsetMatch[1], 10);
    const unit = offsetMatch[2];
    const d = new Date(ref.getFullYear(), ref.getMonth(), ref.getDate());
    if (unit === "d") {
      d.setDate(d.getDate() + n);
      add(`+${n} day${n === 1 ? "" : "s"}`, d);
    } else if (unit === "w") {
      d.setDate(d.getDate() + n * 7);
      add(`+${n} week${n === 1 ? "" : "s"}`, d);
    } else if (unit === "m") {
      d.setMonth(d.getMonth() + n);
      add(`+${n} month${n === 1 ? "" : "s"}`, d);
    }
  }

  return results.slice(0, 5);
}
