// Pages of browser tabs that aren't on screen because you switched to another task (or
// closed the side panel): kept, hidden, so coming back finds the page as you left it
// instead of loading it again. One left unseen longer than the sleep setting (Settings →
// Browser) is closed ("sleeps") to free its memory, and loads again when next shown. A
// closed tab's page, or a deleted task's, closes at once.

import { useSyncExternalStore } from "react";
import { invoke } from "@tauri-apps/api/core";
import { onSavedElsewhere } from "@/lib/savedElsewhere";

/** How long a page is kept after its tab goes off screen: minutes, or "never" (until Kuroko quits). */
export type BrowserSleep = "5" | "15" | "60" | "240" | "never";
export const BROWSER_SLEEPS: [BrowserSleep, string][] = [
  ["5", "5 min"],
  ["15", "15 min"],
  ["60", "1 hour"],
  ["240", "4 hours"],
  ["never", "Never"],
];
const SLEEP_KEY = "kuroko.browserSleep";
const DEFAULT_SLEEP: BrowserSleep = "15";

function loadSleep(): BrowserSleep {
  try {
    const v = localStorage.getItem(SLEEP_KEY);
    return BROWSER_SLEEPS.some(([k]) => k === v) ? (v as BrowserSleep) : DEFAULT_SLEEP;
  } catch {
    return DEFAULT_SLEEP;
  }
}
let sleep = loadSleep();
const sleepListeners = new Set<() => void>();

export function useBrowserSleep(): BrowserSleep {
  return useSyncExternalStore(
    (l) => {
      sleepListeners.add(l);
      return () => sleepListeners.delete(l);
    },
    () => sleep,
  );
}

/** Changes the sleep time; pages already put away go by it too (counted from when they were). */
export function setBrowserSleep(v: BrowserSleep) {
  try {
    localStorage.setItem(SLEEP_KEY, v);
  } catch {
    // not remembered
  }
  applySleep(v);
}
onSavedElsewhere([SLEEP_KEY], () => applySleep(loadSleep()));

function applySleep(v: BrowserSleep) {
  sleep = v;
  for (const [tab, p] of parked) {
    clearTimeout(p.timer);
    p.timer = schedule(tab, p.id, p.at);
  }
  sleepListeners.forEach((l) => l());
}

type Parked = { id: string; mobile: boolean; at: number; timer: ReturnType<typeof setTimeout> | undefined };

/** By tab (`taskId:tabId`): the native page kept for it. */
const parked = new Map<string, Parked>();
/** Tabs closed before their page was put away (the layout can change first): closed instead. */
const closedTabs = new Set<string>();

const close = (id: string) => void invoke("browser_close", { id }).catch(() => {});

/** A tab went off screen: hide its page and keep it for a while. */
export function parkBrowser(tab: string, id: string, mobile: boolean) {
  if (closedTabs.delete(tab)) return close(id);
  void invoke("browser_set_visible", { id, visible: false }).catch(() => {});
  const old = parked.get(tab);
  if (old) {
    clearTimeout(old.timer);
    if (old.id !== id) close(old.id);
  }
  const at = Date.now();
  parked.set(tab, { id, mobile, at, timer: schedule(tab, id, at) });
}

/** When a page put away at `at` sleeps, by the current setting (none for "never"). */
function schedule(tab: string, id: string, at: number) {
  // Spotify's page never sleeps: it may be playing (the player's ✕ closes it).
  if (sleep === "never" || tab === "spotify") return undefined;
  return setTimeout(
    () => {
      if (parked.get(tab)?.id !== id) return;
      parked.delete(tab);
      close(id);
    },
    Math.max(0, at + Number(sleep) * 60_000 - Date.now()),
  );
}

/** The page kept for a tab coming back on screen, if it's still there (and in the same view). */
export function unparkBrowser(tab: string, mobile: boolean): string | null {
  closedTabs.delete(tab);
  const p = parked.get(tab);
  if (!p) return null;
  parked.delete(tab);
  clearTimeout(p.timer);
  if (p.mobile !== mobile) {
    close(p.id);
    return null;
  }
  return p.id;
}

/** A browser tab was closed: its page goes now, kept or not. */
export function closeBrowserTab(tab: string) {
  const p = parked.get(tab);
  if (!p) {
    closedTabs.add(tab);
    return;
  }
  parked.delete(tab);
  clearTimeout(p.timer);
  close(p.id);
}

/** A task was deleted: every page kept for its browser tabs goes now. */
export function closeTaskBrowsers(taskId: string) {
  for (const [tab, p] of [...parked]) {
    if (!tab.startsWith(`${taskId}:`)) continue;
    parked.delete(tab);
    clearTimeout(p.timer);
    close(p.id);
  }
}
