// Settings → Usage: the days the Portkey budget's pace counts (say Monday to Friday for a work
// budget, so weekends don't count as time going by). Remembered on this Mac.

import { useSyncExternalStore } from "react";
import { ALL_DAYS } from "@/lib/pace";
import { onSavedElsewhere } from "@/lib/savedElsewhere";

const KEY = "kuroko.pace.portkeyDays";
const listeners = new Set<() => void>();

function read(): number[] {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? "null") as unknown;
    const days = Array.isArray(v) ? [...new Set(v.filter((d): d is number => Number.isInteger(d) && d >= 0 && d <= 6))].sort() : null;
    return days && days.length ? days : ALL_DAYS;
  } catch {
    return ALL_DAYS;
  }
}

let current = read();
onSavedElsewhere([KEY], () => {
  current = read();
  listeners.forEach((l) => l());
});

/** The days counted (0 Sunday … 6 Saturday); at least one. */
export function usePortkeyPaceDays(): number[] {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => current,
  );
}

export function setPortkeyPaceDays(days: number[]) {
  const next = [...new Set(days)].filter((d) => d >= 0 && d <= 6).sort();
  if (!next.length) return; // a pace needs some days
  current = next;
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    // not remembered
  }
  listeners.forEach((l) => l());
}
