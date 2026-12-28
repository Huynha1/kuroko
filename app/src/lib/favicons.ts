// Site icons for favourites (and the address bar's suggestions): each site's own
// icon, fetched once by the daemon (suggest.ts) and kept on this Mac by site. A
// site without one shows its first letter; it's asked again after a few days.

import { useEffect, useSyncExternalStore } from "react";
import { invoke } from "@tauri-apps/api/core";
import { daemon } from "@/lib/daemon";
import { hostOf } from "@/lib/favorites";
import { onSavedElsewhere } from "@/lib/savedElsewhere";

const KEY = "kuroko.favicons";
const RETRY_MISSING = 3 * 86_400_000;
const REFRESH = 30 * 86_400_000;

type Entry = { icon: string | null; at: number };
const load = (): Record<string, Entry> => {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? "{}") as Record<string, Entry>;
  } catch {
    return {};
  }
};
let cache = load();
const asking = new Set<string>();
const listeners = new Set<() => void>();
onSavedElsewhere([KEY], () => {
  cache = load();
  listeners.forEach((l) => l());
});

function store(host: string, icon: string | null) {
  cache = { ...cache, [host]: { icon, at: Date.now() } };
  try {
    localStorage.setItem(KEY, JSON.stringify(cache));
  } catch {
    // full: kept for this session
  }
  listeners.forEach((l) => l());
}

/** The site's icon as a data: URL, or null (none, or not fetched yet). */
export function useFavicon(url: string): string | null {
  const host = hostOf(url);
  const entry = useSyncExternalStore(
    (l) => (listeners.add(l), () => listeners.delete(l)),
    () => cache[host],
  );
  useEffect(() => {
    if (!host || asking.has(host)) return;
    const stale = !entry || Date.now() - entry.at > (entry.icon ? REFRESH : RETRY_MISSING);
    if (!stale) return;
    asking.add(host);
    void daemon
      .siteIcon(url)
      .then((icon) => store(host, icon ?? cache[host]?.icon ?? null))
      .catch(() => {})
      .finally(() => asking.delete(host));
  }, [host, url, entry]);
  return entry?.icon ?? null;
}

/**
 * A page finished loading in a browser tab: its icon as the page itself has it (with its
 * sign-in, through the Mac's own network), which the daemon's fetch of the site's home page
 * can miss (a sign-in page, a network that inspects HTTPS). Once per site per session.
 */
const learned = new Set<string>();
export async function learnPageIcon(browserId: string, url: string): Promise<void> {
  const host = hostOf(url);
  if (!host || !/^https?:/.test(url) || learned.has(host)) return;
  learned.add(host);
  try {
    const found = JSON.parse(await invoke<string>("browser_icon", { id: browserId })) as { icon?: string; hrefs?: string[] };
    if (found.icon?.startsWith("data:image/")) {
      if (cache[host]?.icon !== found.icon) store(host, found.icon);
      return;
    }
    if (cache[host]?.icon) return;
    // The page couldn't read them (another site's, not allowed): the daemon tries the same ones.
    const icon = await daemon.siteIcon(url, found.hrefs ?? []);
    if (icon) store(host, icon);
  } catch {
    learned.delete(host);
  }
}
