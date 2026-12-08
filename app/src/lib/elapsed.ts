// How long something has been running ("4m 12s"), and one shared once-a-second clock for it:
// a single timer however many rows show a time, and none while nothing does.

import { useSyncExternalStore } from "react";

const listeners = new Set<() => void>();
let timer: ReturnType<typeof setInterval> | null = null;
let now = Date.now();

function subscribe(listener: () => void) {
  listeners.add(listener);
  if (!timer) {
    now = Date.now();
    timer = setInterval(() => {
      now = Date.now();
      for (const l of listeners) l();
    }, 1000);
  }
  return () => {
    listeners.delete(listener);
    if (!listeners.size && timer) {
      clearInterval(timer);
      timer = null;
    }
  };
}

/** The time now, updated once a second while `on` (else it doesn't tick at all). */
export function useNow(on = true): number {
  return useSyncExternalStore(
    on ? subscribe : noSubscribe,
    () => (on ? now : 0),
    () => 0,
  );
}
const noSubscribe = () => () => {};

/** "12s", "4m 12s", "1h 03m". */
export function formatElapsed(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ${s % 60}s`;
  const h = Math.floor(m / 60);
  return `${h}h ${String(m % 60).padStart(2, "0")}m`;
}

/** How long since `startedAt`, as above; null when it isn't known. */
export function elapsedSince(startedAt: number | undefined, at: number): string | null {
  return startedAt && at ? formatElapsed(at - startedAt) : null;
}
