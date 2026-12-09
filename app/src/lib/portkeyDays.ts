// The Portkey budget period's spend, one column per day of the period Portkey counts (a
// week: 7; a month: 28 to 31).

const DAY_MS = 86_400_000;

export interface SpendDay {
  /** When this day of the budget week starts. */
  day: Date;
  cost: number;
  /** Still to come. */
  future: boolean;
}

/**
 * Each day of the budget period: 24 hours at a time from when it started, so every dollar
 * falls in one (a week: always 7). The week runs Monday 00:00 UTC to the next, so in Sydney a
 * "day" runs 11am to 11am, labelled by the weekday it starts on (Mon to Sun). Days by the
 * local calendar instead would need 8 columns (the reset Monday's morning is still this
 * week), or would drop that morning's spend.
 */
export function spendByDay(points: { at: string; cost: number }[], weekStart: string, resetsAt: string | null, now = Date.now()): SpendDay[] {
  const start = Date.parse(weekStart);
  if (Number.isNaN(start)) return [];
  const end = resetsAt ? Date.parse(resetsAt) : NaN;
  const count = Number.isNaN(end) ? 7 : Math.max(1, Math.min(31, Math.round((end - start) / DAY_MS)));
  const days: SpendDay[] = Array.from({ length: count }, (_, i) => {
    const at = start + i * DAY_MS;
    return { day: new Date(at), cost: 0, future: at > now };
  });
  for (const p of points) {
    const i = Math.floor((Date.parse(p.at) - start) / DAY_MS);
    if (i >= 0 && i < count) days[i].cost += p.cost;
  }
  return days;
}

/** The day's name for its hover box: "Mon 8 Dec", plus when it starts if not at midnight ("from 11 am"). */
export function spendDayLabel(d: Date): string {
  const date = d.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });
  if (d.getHours() === 0 && d.getMinutes() === 0) return date;
  return `${date}, from ${d.toLocaleTimeString(undefined, { hour: "numeric", minute: d.getMinutes() ? "2-digit" : undefined })}`;
}
