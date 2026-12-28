// What's typed in a message box (and the files waiting to go with it), kept while you're on
// another task, so it's still there when you come back. In memory only: a restart clears it.
// The sidebar marks tasks with something typed and not sent (useDraftTasks).

import { useSyncExternalStore } from "react";

const drafts = new Map<string, { text: string; files: unknown[] }>();

// Which tasks have a draft, rebuilt only when a box goes from empty to not (or back), so
// typing doesn't redraw the sidebar on every key.
let tasks = new Set<string>();
/** Tasks in their own windows with something typed there (they say so). */
const elsewhere = new Set<string>();
const listeners = new Set<() => void>();

/** Keys look like `chat:<taskId>:<tabKey>`. */
const taskOf = (key: string) => (key.startsWith("chat:") ? key.slice(5, key.indexOf(":", 5)) : null);

function refresh() {
  const next = new Set<string>(elsewhere);
  for (const [key, d] of drafts) {
    const t = taskOf(key);
    if (t && (d.text.trim() || d.files.length)) next.add(t);
  }
  if (next.size === tasks.size && [...next].every((t) => tasks.has(t))) return;
  tasks = next;
  listeners.forEach((l) => l());
}

/** The message box's text and files as you left them (nothing kept: empty). */
export function recallDraft<F>(key: string): { text: string; files: F[] } {
  const d = drafts.get(key);
  return d ? { text: d.text, files: d.files as F[] } : { text: "", files: [] };
}

/** Keeps it (an empty box: forgotten, e.g. once sent). */
export function keepDraft(key: string, text: string, files: unknown[] = []) {
  if (text || files.length) drafts.set(key, { text, files });
  else drafts.delete(key);
  refresh();
}

export type SavedDraft = { key: string; text: string; files: unknown[] };

/** Takes these drafts out, for another window (the task moved there). */
export function takeDrafts(match: (key: string) => boolean): SavedDraft[] {
  const out = [...drafts].filter(([key]) => match(key)).map(([key, d]) => ({ key, ...d }));
  for (const d of out) drafts.delete(d.key);
  refresh();
  return out;
}

export function putDrafts(list: SavedDraft[]) {
  for (const { key, text, files } of list) drafts.set(key, { text, files });
  refresh();
}

/** Whether a task in its own window has something typed there. */
export function setDraftElsewhere(taskId: string, has: boolean) {
  if (has) elsewhere.add(taskId);
  else elsewhere.delete(taskId);
  refresh();
}

/** The tasks with something typed (or attached) in a message box and not sent. */
export function useDraftTasks(): Set<string> {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => tasks,
  );
}
