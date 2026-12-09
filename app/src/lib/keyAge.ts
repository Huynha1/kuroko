// How old a Portkey key is: they last 30 days, so Settings warns from day 25.

const DAY = 86_400_000;
/** Portkey keys last 30 days; a warning from day 25. */
const KEY_DAYS = 30;
const WARN_FROM = 25;

/** How old a key is, and what to say about it (null: fine, or not known). */
export function keyAge(savedAt: string | null, now = Date.now()): { days: number; warn: string | null } | null {
  if (!savedAt) return null;
  const days = Math.floor((now - Date.parse(savedAt)) / DAY);
  if (!Number.isFinite(days)) return null;
  const left = KEY_DAYS - days;
  const warn = days < WARN_FROM ? null : left > 1 ? `Expires in ${left} days` : left === 1 ? "Expires tomorrow" : left === 0 ? "Expires today" : "Probably expired";
  return { days, warn };
}
