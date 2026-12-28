// Favourite websites for the browser tabs: the same in every task and project, kept
// on this Mac. Starred from a tab's address bar, shown on a new tab's start page and
// suggested while typing an address; managed in Settings → Browser.

import { useSyncExternalStore } from "react";
import { onSavedElsewhere } from "@/lib/savedElsewhere";

export interface Favorite {
  url: string;
  title: string;
}

const KEY = "kuroko.favorites";

function load(): Favorite[] {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? "[]") as unknown;
    return Array.isArray(v) ? v.filter((f): f is Favorite => !!f && typeof f.url === "string" && typeof f.title === "string") : [];
  } catch {
    return [];
  }
}

let list: Favorite[] = load();
const listeners = new Set<() => void>();
onSavedElsewhere([KEY], () => {
  list = load();
  listeners.forEach((l) => l());
});
function save(next: Favorite[]) {
  list = next;
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    // kept for this session only
  }
  listeners.forEach((l) => l());
}

export function useFavorites(): Favorite[] {
  return useSyncExternalStore(
    (l) => (listeners.add(l), () => listeners.delete(l)),
    () => list,
  );
}

/** The same page, ignoring a trailing slash and the "www.". */
const same = (a: string, b: string) => {
  const norm = (u: string) => u.trim().replace(/\/+$/, "").replace("://www.", "://").toLowerCase();
  return norm(a) === norm(b);
};

export const isFavorite = (url: string) => list.some((f) => same(f.url, url));

/** A short name for a page that has no title yet: its host ("github.com"). */
export function hostOf(url: string): string {
  try {
    return new URL(url).host.replace(/^www\./, "");
  } catch {
    return url;
  }
}

export function addFavorite(url: string, title?: string) {
  if (!url.trim() || isFavorite(url)) return;
  save([...list, { url: url.trim(), title: title?.trim() || hostOf(url) }]);
}

export function removeFavorite(url: string) {
  save(list.filter((f) => !same(f.url, url)));
}

export function toggleFavorite(url: string, title?: string) {
  if (isFavorite(url)) removeFavorite(url);
  else addFavorite(url, title);
}

/** Changes a favourite's name or address (`url` is the one it has now). */
export function editFavorite(url: string, next: Favorite) {
  if (!next.url.trim()) return;
  save(list.map((f) => (same(f.url, url) ? { url: next.url.trim(), title: next.title.trim() || hostOf(next.url) } : f)));
}

export function moveFavorite(url: string, by: -1 | 1) {
  const i = list.findIndex((f) => same(f.url, url));
  const j = i + by;
  if (i < 0 || j < 0 || j >= list.length) return;
  const next = [...list];
  [next[i], next[j]] = [next[j], next[i]];
  save(next);
}
