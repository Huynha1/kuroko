import { useEffect, useState } from "react";

/**
 * A time span as the chat shows it (as T3 Code does): under 10 s with one decimal
 * ("4.2s"), then whole seconds ("42s"), minutes ("1m 3s"), hours ("1h 2m 3s").
 */
export function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return "0s";
  if (ms < 1_000) return `${Math.max(1, Math.round(ms))}ms`;
  if (ms < 10_000) return `${Math.round(ms / 100) / 10}s`;
  const total = Math.round(ms / 1_000);
  // Units chosen after rounding, so 59.6 s never shows as "60s".
  if (total < 60) return `${total}s`;
  const h = Math.floor(total / 3_600);
  const m = Math.floor((total % 3_600) / 60);
  const s = total % 60;
  if (h === 0) return `${m}m ${s}s`;
  return m > 0 ? `${h}h ${m}m ${s}s` : s > 0 ? `${h}h ${s}s` : `${h}h`;
}

/** A clock that counts up live: whole seconds, then minutes ("Working for 1m 12s"). */
export function formatElapsed(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1_000));
  if (total < 60) return `${total}s`;
  const h = Math.floor(total / 3_600);
  const m = Math.floor((total % 3_600) / 60);
  const s = total % 60;
  return h ? `${h}h ${m}m ${s}s` : `${m}m ${s}s`;
}

/** Milliseconds since `start`, updated every second while mounted. */
export function useElapsed(start: number | null): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (start == null) return;
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(id);
  }, [start]);
  return start == null ? 0 : Math.max(0, now - start);
}

/**
 * How long each thought took, measured while it streamed (the SDK doesn't record it).
 * Keyed by the thought's text, so the stored copy that replaces the live one can show
 * "Thought for 6s". Thoughts from before this session just say "Thought".
 */
const thoughtTimes = new Map<string, number>();
const thoughtKey = (text: string) => `${text.length}:${text.trim().slice(0, 300)}`;
export const rememberThought = (text: string, ms: number) => void thoughtTimes.set(thoughtKey(text), ms);
export const thoughtTime = (text: string): number | undefined => thoughtTimes.get(thoughtKey(text));

/**
 * When something happened, for the end of a turn: the time today ("12:41 pm"), the
 * weekday this week ("Mon 12:41 pm"), else the date ("28 Nov, 12:41 pm").
 */
export function formatWhen(iso: string, now = new Date()): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const time = d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const daysAgo = Math.round((day(now) - day(d)) / 86_400_000);
  if (daysAgo === 0) return time;
  if (daysAgo > 0 && daysAgo < 7) return `${d.toLocaleDateString(undefined, { weekday: "short" })} ${time}`;
  return `${d.toLocaleDateString(undefined, { day: "numeric", month: "short", ...(d.getFullYear() !== now.getFullYear() ? { year: "numeric" } : {}) })}, ${time}`;
}

/** A short running time for small spaces: "12s", then "3m", then "1h 5m". */
export function formatShort(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1_000));
  if (total < 60) return `${total}s`;
  const m = Math.floor(total / 60);
  if (m < 60) return `${m}m`;
  return `${Math.floor(m / 60)}h ${m % 60}m`;
}

/**
 * When a working chat's current turn began, for "Working for 3m" in the sidebar: the
 * last message sent to it, as the chat's own "Working for" counts. A follow-up sent
 * while it works starts a new turn without the chat ever stopping, so this follows
 * that. Failing that (a turn started before the daemon did), the status change: the
 * daemon stamps updatedAt then, and later stamps (a title set mid-turn) don't move it.
 */
const workingSince = new Map<string, number>();
export function chatWorkingSince(chat: { id: string; status: string; updatedAt: string; lastMessageAt?: string }): number | null {
  const active = chat.status === "running" || chat.status === "needs_approval";
  if (!active) {
    workingSince.delete(chat.id);
    return null;
  }
  const sent = chat.lastMessageAt ? Date.parse(chat.lastMessageAt) : NaN;
  if (Number.isFinite(sent)) return Math.min(sent, Date.now());
  let at = workingSince.get(chat.id);
  if (at == null) {
    const stamped = Date.parse(chat.updatedAt);
    at = Number.isFinite(stamped) ? Math.min(stamped, Date.now()) : Date.now();
    workingSince.set(chat.id, at);
  }
  return at;
}
