// Whether a usage limit (the Claude plan's 5-hour and weekly windows, Portkey's weekly or
// monthly budget) is being used faster than its window passes, and where that leads.

import type { PortkeyBudget } from "@/types";

export const HOUR_MS = 3_600_000;
export const DAY_MS = 24 * HOUR_MS;
export const WEEK_MS = 7 * DAY_MS;

export interface Pace {
  /** How much of the window has gone by, 0–1. */
  elapsed: number;
  /** Within 5 points of the time gone by is on pace. */
  pace: "ahead" | "on" | "under";
  /** Under 10% of the window gone: too soon for the projection to mean much. */
  early: boolean;
  /** At the rate so far, when it's used up (ms since epoch); null if not before it resets. */
  runsOutAt: number | null;
  /** At the rate so far, the % still left when it resets (0 if it runs out first). */
  leftAtReset: number;
}

/** Every day of the week (0 Sunday … 6 Saturday, as Date.getDay()). */
export const ALL_DAYS = [0, 1, 2, 3, 4, 5, 6];

/** Time between two moments that falls on the days counted (local days, as the user lives them). */
export function countedMs(from: number, to: number, days: number[]): number {
  if (!(to > from)) return 0;
  const on = new Set(days);
  let total = 0;
  let t = from;
  while (t < to) {
    const d = new Date(t);
    const next = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime();
    const end = Math.min(next, to);
    if (on.has(d.getDay())) total += end - t;
    t = end;
  }
  return total;
}

/** The moment `ms` of counted time after `from` (Infinity when no day counts). */
export function afterCounted(from: number, ms: number, days: number[]): number {
  const on = new Set(days);
  if (!on.size) return Infinity;
  let t = from;
  let need = ms;
  for (let i = 0; i < 4000; i++) {
    const d = new Date(t);
    const next = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime();
    if (on.has(d.getDay())) {
      if (t + need <= next) return t + need;
      need -= next - t;
    }
    t = next;
  }
  return Infinity;
}

/**
 * 60% used halfway through is ahead of pace: at that rate it runs out before it resets.
 * `days`: only these days count as time going by (say Monday to Friday for a work budget):
 * the window's share gone, the rate and the projection all count those days alone.
 */
export function paceOf(percent: number, resetsAt: string | null, windowMs: number, now = Date.now(), days: number[] = ALL_DAYS): Pace | null {
  if (!resetsAt || !(windowMs > 0)) return null;
  const reset = Date.parse(resetsAt);
  const left = reset - now;
  if (!Number.isFinite(left)) return null;
  const someDays = days.length > 0 && days.length < 7;
  const start = reset - windowMs;
  const total = someDays ? countedMs(start, reset, days) : windowMs;
  if (!(total > 0)) return null;
  const gone = someDays ? countedMs(start, Math.min(now, reset), days) : windowMs - left;
  const elapsed = Math.max(0, Math.min(1, gone / total));
  const used = Math.max(0, Math.min(100, percent));
  const gap = used - elapsed * 100;
  const pace = gap > 5 ? "ahead" : gap < -5 ? "under" : "on";
  let runsOutAt: number | null = null;
  let leftAtReset = 100 - used;
  if (elapsed > 0 && used > 0) {
    const perMs = used / (elapsed * total);
    const need = (100 - used) / perMs;
    const at = someDays ? afterCounted(now, need, days) : now + need;
    if (at < reset) runsOutAt = at;
    leftAtReset = Math.max(0, 100 - used / elapsed);
  }
  return { elapsed, pace, early: elapsed < 0.1, runsOutAt, leftAtReset };
}

/** "Mon–Fri", "Mon, Wed, Fri", "every day": the days a pace counts, for its hover text. */
export function daysText(days: number[]): string {
  const set = new Set(days);
  if (set.size === 7 || set.size === 0) return "every day";
  const order = [1, 2, 3, 4, 5, 6, 0].filter((d) => set.has(d));
  const name = (d: number) => ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][d];
  const run = order.every((d, i) => i === 0 || [1, 2, 3, 4, 5, 6, 0].indexOf(d) === [1, 2, 3, 4, 5, 6, 0].indexOf(order[i - 1]) + 1);
  return run && order.length > 2 ? `${name(order[0])}–${name(order[order.length - 1])}` : order.map(name).join(", ");
}

/** Portkey's budget window: from its start to its reset, else a week or a month by its period. */
export function portkeyWindowMs(b: PortkeyBudget): number {
  const span = b.periodStart && b.resetsAt ? Date.parse(b.resetsAt) - Date.parse(b.periodStart) : NaN;
  if (span > 0) return span;
  return b.period === "monthly" ? 30 * DAY_MS : WEEK_MS;
}

/** When it runs out at this rate, "Fri 12:40 pm" (with the date when a week or more away, "Fri 8 Jan"); null unless ahead of pace, or too early to say. */
export function runsOutText(p: Pace, percent: number, now = Date.now()): string | null {
  if (p.pace !== "ahead" || p.early || p.runsOutAt == null || percent >= 100) return null;
  const far = p.runsOutAt - now >= 6 * DAY_MS;
  return new Date(p.runsOutAt).toLocaleString(undefined, far ? { weekday: "short", day: "numeric", month: "short" } : { weekday: "short", hour: "numeric", minute: "2-digit" });
}

/** The hover text's pace line: "Ahead of pace: … At this rate it runs out around Thu 3:10 pm." */
export function paceText(p: Pace, percent: number, days: number[] = ALL_DAYS): string {
  const some = days.length > 0 && days.length < 7;
  const gone = `${Math.round(p.elapsed * 100)}% of the ${some ? `${daysText(days)} time` : "window"} gone`;
  const used = `${Math.round(percent)}% used`;
  if (p.early) return `Too early to judge pace: ${used}, ${gone}.`;
  if (p.pace === "ahead") {
    const when = runsOutText(p, percent);
    if (!when) return `Ahead of pace: ${used}, ${gone}.`;
    return `Ahead of pace: ${used}, ${gone}. At this rate it runs out around ${when}, before it resets.`;
  }
  const rest = `About ${Math.round(p.leftAtReset)}% will be left when it resets.`;
  return `${p.pace === "under" ? "Under pace" : "On pace"}: ${used}, ${gone}. ${rest}`;
}

/**
 * When a budget resets, in words, from the policy's own reset time (weekly or monthly alike):
 * "Resets today" / "Resets tomorrow", "Resets Mon" within a week, else "Resets in 19 days".
 */
export function resetText(resetsAt: string | null, now = Date.now()): string | null {
  const reset = resetsAt ? Date.parse(resetsAt) : NaN;
  if (!Number.isFinite(reset)) return null;
  const day = (t: number) => {
    const d = new Date(t);
    return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / DAY_MS;
  };
  const days = day(reset) - day(now);
  if (days <= 0) return "Resets today";
  if (days === 1) return "Resets tomorrow";
  if (days < 7) return `Resets ${new Date(reset).toLocaleDateString(undefined, { weekday: "short" })}`;
  return `Resets in ${days} days`;
}
