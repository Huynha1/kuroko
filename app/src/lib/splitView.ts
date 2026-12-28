// Two chats side by side: which tasks are in the split, and which of them you're in. What's open
// (the selection) is always the active one, so everything that acts on "the open task" (⌘⌫, ⌘N,
// ⌘F…) follows it. A project's or repo's page covers the split, which comes back with either task.

import type { Selection } from "@/types";

export type Pane = "main" | "side";
export interface Split {
  /** The left task, and the one opened to its side. */
  main: string;
  side: string;
  focus: Pane;
}
export interface View {
  selection: Selection;
  split: Split | null;
}

export const otherPane = (p: Pane): Pane => (p === "main" ? "side" : "main");
const task = (id: string): Selection => ({ kind: "task", id });

/** Which half a task is in, if any. */
export const paneOf = (split: Split | null, id: string): Pane | null => (split?.main === id ? "main" : split?.side === id ? "side" : null);

/** Opens something. In a split, a task not in it takes the active half's place. */
export function show(v: View, s: Selection): View {
  if (!v.split) return { ...v, selection: s };
  if (!s) return { ...v, selection: task(v.split[v.split.focus]) };
  if (s.kind !== "task") return { ...v, selection: s };
  const pane = paneOf(v.split, s.id);
  return { selection: s, split: pane ? { ...v.split, focus: pane } : { ...v.split, [v.split.focus]: s.id } };
}

/** Whether a task can open beside what's open now. */
export const canOpenBeside = (v: View, id: string) => v.selection?.kind === "task" && v.selection.id !== id && !paneOf(v.split, id);

/** Opens a task to the side of the open one (in a split: in place of the side one). */
export function openBeside(v: View, id: string): View {
  if (!canOpenBeside(v, id)) return v;
  return { selection: task(id), split: { main: v.split?.main ?? v.selection!.id, side: id, focus: "side" } };
}

/** Makes a half the active one (you clicked in it). The same view if it already is. */
export function focusPane(v: View, pane: Pane): View {
  if (!v.split || v.selection?.kind !== "task" || v.split.focus === pane) return v;
  return { selection: task(v.split[pane]), split: { ...v.split, focus: pane } };
}

/** Ends the split by closing one half; the other has the window to itself. */
export function closePane(v: View, pane: Pane): View {
  if (!v.split) return v;
  return { split: null, selection: v.selection?.kind === "task" ? task(v.split[otherPane(pane)]) : v.selection };
}

/** Ends the split when one of its tasks is gone (deleted). */
export function prune(v: View, exists: (id: string) => boolean): View {
  if (!v.split) return v;
  if (!exists(v.split.main)) return closePane(v, "main");
  if (!exists(v.split.side)) return closePane(v, "side");
  return v;
}

/**
 * The half a side panel covers: a panel opens over the other chat. With both open (one just
 * opened over the other), the newer one wins; `before` is what was covered until now.
 */
export function coveredPane(mainOpen: boolean, sideOpen: boolean, before: Pane | null, focus: Pane): Pane | null {
  // Until now `before` was covered, so its panel is the one that just opened: the other is covered.
  if (mainOpen && sideOpen) return otherPane(before ?? focus);
  return mainOpen ? "side" : sideOpen ? "main" : null;
}

const KEY = "kuroko.split";

export function loadSplit(selection: Selection): Split | null {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) ?? "null") as Split | null;
    if (!s || typeof s.main !== "string" || typeof s.side !== "string" || s.main === s.side) return null;
    const focus: Pane = s.focus === "side" ? "side" : "main";
    if (selection?.kind !== "task") return { main: s.main, side: s.side, focus };
    // What's open is always one of the two.
    const pane = paneOf(s, selection.id);
    return pane ? { main: s.main, side: s.side, focus: pane } : null;
  } catch {
    return null;
  }
}

export function saveSplit(split: Split | null) {
  try {
    if (split) localStorage.setItem(KEY, JSON.stringify(split));
    else localStorage.removeItem(KEY);
  } catch {
    // only remembered until the next reload
  }
}
