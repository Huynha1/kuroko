// Opening links from a chat or a terminal. Inside a task they open in the
// app's own browser (see TaskWorkspace's openLink); where exactly is a setting.

import { createContext, useContext, useSyncExternalStore } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { onSavedElsewhere } from "@/lib/savedElsewhere";

/** Where a click on a link opens. */
export type LinkTarget = "beside" | "external";

/** "beside" is the side panel now ("New tab, same pane" went with browser tabs in the workspace). */
export const LINK_TARGETS: [LinkTarget, string][] = [
  ["beside", "Side panel"],
  ["external", "Default browser"],
];

const KEY = "links.open";
const listeners = new Set<() => void>();
let current: LinkTarget = load();
onSavedElsewhere([KEY], () => {
  current = load();
  listeners.forEach((l) => l());
});

function load(): LinkTarget {
  try {
    const v = localStorage.getItem(KEY);
    return LINK_TARGETS.some(([t]) => t === v) ? (v as LinkTarget) : "beside";
  } catch {
    return "beside";
  }
}

export function setLinkTarget(next: LinkTarget) {
  current = next;
  try {
    localStorage.setItem(KEY, next);
  } catch {
    // Not saved; still applies until the app restarts.
  }
  for (const l of listeners) l();
}

export function linkTarget(): LinkTarget {
  return current;
}

export function useLinkTarget(): LinkTarget {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => current,
  );
}

export interface OpenLinkOptions {
  /** ⌘-click: add the tab without switching to it. */
  background?: boolean;
  /** Right-click → Open in default browser. */
  external?: boolean;
}

export type OpenLink = (url: string, opts?: OpenLinkOptions) => void;

/** Only web links open in the app; anything else (mailto:, …) goes to macOS. */
export const isWebUrl = (url: string) => /^https?:\/\//i.test(url);

export function openExternally(url: string) {
  void openUrl(url).catch(() => {});
}

/** Set by each tab of a task's workspace; outside one, links open in the default browser. */
export const LinkOpenerContext = createContext<OpenLink>((url) => openExternally(url));

export function useOpenLink(): OpenLink {
  return useContext(LinkOpenerContext);
}

/** The same page, for "already open?": ignores a trailing slash and the #fragment. */
export function sameUrl(a: string, b: string): boolean {
  const norm = (u: string) => {
    try {
      const x = new URL(u);
      x.hash = "";
      return x.toString().replace(/\/$/, "");
    } catch {
      return u.replace(/\/$/, "");
    }
  };
  return norm(a) === norm(b);
}

/**
 * Web links in a line of terminal text, with their column ranges (0-based, end
 * exclusive). Bare localhost:PORT counts too (opened as http://).
 */
export function findLinks(line: string): { url: string; start: number; end: number }[] {
  const out: { url: string; start: number; end: number }[] = [];
  const re = /\bhttps?:\/\/[^\s"'<>`]+|\b(?:localhost|127\.0\.0\.1):\d{2,5}(?:\/[^\s"'<>`]*)?/gi;
  for (const m of line.matchAll(re)) {
    let text = m[0];
    // Trailing punctuation belongs to the sentence, not the link; so does an unmatched ")".
    while (/[.,;:!?'"\]]$/.test(text) || (text.endsWith(")") && count(text, "(") < count(text, ")"))) text = text.slice(0, -1);
    const start = m.index!;
    out.push({ url: /^https?:/i.test(text) ? text : `http://${text}`, start, end: start + text.length });
  }
  return out;
}

const count = (s: string, ch: string) => s.split(ch).length - 1;
