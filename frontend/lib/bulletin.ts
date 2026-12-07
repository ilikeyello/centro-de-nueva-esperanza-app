// Shared helpers for the Bulletin Board: working out when an event happens next.
//
// An event has a first date (`eventDate`, also what older app versions and the
// iOS widget read), optional extra dates, and an optional weekly repeat.

export interface RepeatRule {
  type: "weekly";
  /** 0 = Sunday ... 6 = Saturday. */
  weekdays: number[];
  /** Last day the repeat runs, as YYYY-MM-DD. Null/absent = no end. */
  until?: string | null;
}

export interface SchedulableEvent {
  eventDate: string;
  extraDates?: string[] | null;
  repeat?: RepeatRule | null;
}

/** How far ahead a weekly repeat is expanded. */
const HORIZON_DAYS = 120;

/** Parse the stored repeat rule defensively — it is free-form JSON from the database. */
export function parseRepeatRule(value: unknown): RepeatRule | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as { type?: unknown; weekdays?: unknown; until?: unknown };
  if (raw.type !== "weekly" || !Array.isArray(raw.weekdays)) return null;
  const weekdays = Array.from(
    new Set(raw.weekdays.filter((d): d is number => Number.isInteger(d) && d >= 0 && d <= 6))
  ).sort((a, b) => a - b);
  if (weekdays.length === 0) return null;
  const until = typeof raw.until === "string" && raw.until ? raw.until : null;
  return { type: "weekly", weekdays, until };
}

function endOfUntilDay(until: string): number {
  const end = new Date(`${until}T23:59:59`);
  return Number.isNaN(end.getTime()) ? Infinity : end.getTime();
}

/**
 * Every upcoming date of an event, soonest first (capped by `limit`).
 * Dates already in the past are dropped.
 */
export function upcomingOccurrences(
  event: SchedulableEvent,
  from: Date = new Date(),
  limit = 12
): Date[] {
  const fromMs = from.getTime();
  const start = new Date(event.eventDate);
  const found = new Map<number, Date>();
  const add = (d: Date) => {
    const ms = d.getTime();
    if (!Number.isNaN(ms) && ms >= fromMs) found.set(ms, d);
  };

  add(start);
  for (const extra of event.extraDates ?? []) add(new Date(extra));

  const rule = event.repeat;
  if (rule && !Number.isNaN(start.getTime())) {
    const lastMs = rule.until ? endOfUntilDay(rule.until) : Infinity;
    const first = new Date(Math.max(start.getTime(), fromMs));
    for (let i = 0; i <= HORIZON_DAYS; i++) {
      // Step by calendar day (not by 24h) so daylight-saving changes can't skip or repeat a day.
      const occurrence = new Date(
        first.getFullYear(),
        first.getMonth(),
        first.getDate() + i,
        start.getHours(),
        start.getMinutes()
      );
      if (!rule.weekdays.includes(occurrence.getDay())) continue;
      if (occurrence.getTime() < start.getTime()) continue;
      if (occurrence.getTime() > lastMs) break;
      add(occurrence);
    }
  }

  return Array.from(found.values())
    .sort((a, b) => a.getTime() - b.getTime())
    .slice(0, limit);
}

/** The next date this event happens, or null once everything has passed. */
export function nextOccurrence(event: SchedulableEvent, from: Date = new Date()): Date | null {
  return upcomingOccurrences(event, from, 1)[0] ?? null;
}

export const WEEKDAY_SHORT = {
  en: ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"],
  es: ["Dom", "Lun", "Mar", "Mié", "Jue", "Vie", "Sáb"],
} as const;

/** "Every Wed, Sun" / "Cada Mié, Dom" — empty when the event does not repeat. */
export function describeRepeat(rule: RepeatRule | null | undefined, language: "en" | "es"): string {
  if (!rule) return "";
  const names = rule.weekdays.map((d) => WEEKDAY_SHORT[language][d]).join(", ");
  return `${language === "en" ? "Every" : "Cada"} ${names}`;
}

/** Announcements/posts past their expiry date are not shown. */
export function isExpired(expiresAt: string | null | undefined, now: number = Date.now()): boolean {
  return !!expiresAt && new Date(expiresAt).getTime() <= now;
}
