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

/** 60% used halfway through is ahead of pace: at that rate it runs out before it resets. */
export function paceOf(percent: number, resetsAt: string | null, windowMs: number, now = Date.now()): Pace | null {
  if (!resetsAt || !(windowMs > 0)) return null;
  const reset = Date.parse(resetsAt);
  const left = reset - now;
  if (!Number.isFinite(left)) return null;
  const elapsed = Math.max(0, Math.min(1, 1 - left / windowMs));
  const used = Math.max(0, Math.min(100, percent));
  const gap = used - elapsed * 100;
  const pace = gap > 5 ? "ahead" : gap < -5 ? "under" : "on";
  let runsOutAt: number | null = null;
  let leftAtReset = 100 - used;
  if (elapsed > 0 && used > 0) {
    const perMs = used / (elapsed * windowMs);
    const at = now + (100 - used) / perMs;
    if (at < reset) runsOutAt = at;
    leftAtReset = Math.max(0, 100 - used / elapsed);
  }
  return { elapsed, pace, early: elapsed < 0.1, runsOutAt, leftAtReset };
}

/** Portkey's budget window: from its start to its reset, else a week or a month by its period. */
export function portkeyWindowMs(b: PortkeyBudget): number {
  const span = b.periodStart && b.resetsAt ? Date.parse(b.resetsAt) - Date.parse(b.periodStart) : NaN;
  if (span > 0) return span;
  return b.period === "monthly" ? 30 * DAY_MS : WEEK_MS;
}

/** The hover text's pace line: "Ahead of pace: … At this rate it runs out around Thu 3:10 pm." */
export function paceText(p: Pace, percent: number): string {
  const gone = `${Math.round(p.elapsed * 100)}% of the window gone`;
  const used = `${Math.round(percent)}% used`;
  if (p.early) return `Too early to judge pace: ${used}, ${gone}.`;
  if (p.pace === "ahead") {
    if (p.runsOutAt == null) return `Ahead of pace: ${used}, ${gone}.`;
    const when = new Date(p.runsOutAt).toLocaleString(undefined, { weekday: "short", hour: "numeric", minute: "2-digit" });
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
