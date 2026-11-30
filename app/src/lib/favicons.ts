// Site icons for favourites (and the address bar's suggestions): each site's own
// icon, fetched once by the daemon (suggest.ts) and kept on this Mac by site. A
// site without one shows its first letter; it's asked again after a few days.

import { useEffect, useSyncExternalStore } from "react";
import { daemon } from "@/lib/daemon";
import { hostOf } from "@/lib/favorites";

const KEY = "kuroko.favicons";
const RETRY_MISSING = 3 * 86_400_000;
const REFRESH = 30 * 86_400_000;

type Entry = { icon: string | null; at: number };
let cache: Record<string, Entry> = (() => {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? "{}") as Record<string, Entry>;
  } catch {
    return {};
  }
})();
const asking = new Set<string>();
const listeners = new Set<() => void>();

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
      .then((icon) => store(host, icon ?? entry?.icon ?? null))
      .catch(() => {})
      .finally(() => asking.delete(host));
  }, [host, url, entry]);
  return entry?.icon ?? null;
}
