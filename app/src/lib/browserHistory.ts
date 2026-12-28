// Pages visited in the browser tabs (every task, kept on this Mac), for the address
// bar's suggestions. A page is only suggested once it's been visited a couple of
// times, ranked by how often and how recently ("frecency"), so one-off pages don't
// crowd the list. Favourites always come first.

import { isFavorite, type Favorite } from "@/lib/favorites";
import { onSavedElsewhere } from "@/lib/savedElsewhere";

interface Visit {
  url: string;
  title: string;
  count: number;
  last: number;
}

const KEY = "kuroko.browserHistory";
/** Pages kept (the least used go first when it's full). */
const MAX = 400;
/** Visits before a page is suggested. */
const MIN_VISITS = 2;

function load(): Visit[] {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? "[]") as unknown;
    return Array.isArray(v) ? (v as Visit[]).filter((x) => x && typeof x.url === "string") : [];
  } catch {
    return [];
  }
}
let visits: Visit[] = load();
onSavedElsewhere([KEY], () => (visits = load()));
function save() {
  try {
    localStorage.setItem(KEY, JSON.stringify(visits));
  } catch {
    // kept for this session only
  }
}

/** The address without its scheme, "www." or trailing slash: what's typed and shown. */
export const bare = (url: string) => url.replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/\/$/, "");

const worthKeeping = (url: string) => /^https?:\/\//.test(url) && !/google\.[a-z.]+\/search/.test(url) && !url.startsWith("about:");

/** A page finished loading. */
export function recordVisit(url: string) {
  if (!worthKeeping(url)) return;
  const key = bare(url);
  const v = visits.find((x) => bare(x.url) === key);
  if (v) {
    // Reloads and in-page reloads within a minute aren't new visits.
    if (Date.now() - v.last > 60_000) v.count++;
    v.last = Date.now();
    v.url = url;
  } else {
    visits.push({ url, title: "", count: 1, last: Date.now() });
    if (visits.length > MAX) visits = [...visits].sort((a, b) => score(b) - score(a)).slice(0, MAX);
  }
  save();
}

/** The page's title arrived. */
export function recordTitle(url: string, title: string) {
  const v = visits.find((x) => bare(x.url) === bare(url));
  if (v && title && v.title !== title) {
    v.title = title;
    save();
  }
}

/** Often and recently visited first: visits, halved for every week since the last. */
function score(v: Visit): number {
  const weeks = (Date.now() - v.last) / (7 * 86_400_000);
  return v.count * Math.pow(0.5, weeks);
}

export interface Suggestion {
  kind: "favorite" | "history" | "search";
  /** What going to it opens (an address, or the words to search). */
  value: string;
  title: string;
}

const matches = (text: string, url: string, title: string) => {
  const q = text.toLowerCase();
  return bare(url).toLowerCase().includes(q) || title.toLowerCase().includes(q);
};
/** Typed text that the address itself starts with (so it can be completed inline). */
const startsWith = (url: string, text: string) => {
  const b = bare(url).toLowerCase();
  const q = text.toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "");
  return !!q && (b.startsWith(q) || b.split(".").slice(1).join(".").startsWith(q));
};

/** Favourites, then pages visited often, matching what's typed (up to `limit`). */
export function localSuggestions(text: string, favorites: Favorite[], limit = 6): Suggestion[] {
  const q = text.trim();
  if (!q) return [];
  const favs = favorites
    .filter((f) => matches(q, f.url, f.title))
    .sort((a, b) => Number(startsWith(b.url, q)) - Number(startsWith(a.url, q)))
    .map((f): Suggestion => ({ kind: "favorite", value: f.url, title: f.title }));
  const hist = visits
    .filter((v) => v.count >= MIN_VISITS && !isFavorite(v.url) && matches(q, v.url, v.title))
    .sort((a, b) => Number(startsWith(b.url, q)) - Number(startsWith(a.url, q)) || score(b) - score(a))
    .map((v): Suggestion => ({ kind: "history", value: v.url, title: v.title || bare(v.url) }));
  return [...favs, ...hist].slice(0, limit);
}

/**
 * The inline completion for what's typed: the rest of the best suggestion's address,
 * when that address starts with the text ("gi" → "thub.com/Huynha1/kuroko").
 */
export function inlineCompletion(text: string, top: Suggestion | undefined): string {
  if (!top || top.kind === "search" || !text) return "";
  const b = bare(top.value);
  const t = text.replace(/^https?:\/\//, "").replace(/^www\./, "");
  return b.toLowerCase().startsWith(t.toLowerCase()) ? b.slice(t.length) : "";
}

/** Forget every visited page. */
export function clearHistory() {
  visits = [];
  save();
}

export const historySize = () => visits.length;
