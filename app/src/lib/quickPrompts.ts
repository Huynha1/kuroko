// Saved prompts (Settings → Prompts): a button under the message box sends one in a click.
// Each chat remembers which prompt its button sends. Kept in this Mac's app storage.

import { useSyncExternalStore } from "react";

export interface QuickPrompt {
  id: string;
  name: string;
  text: string;
}

const KEY = "kuroko.quickPrompts";
const PICKS_KEY = "kuroko.chatPrompt";

/** Shown until you change the list: examples to edit or remove. */
const EXAMPLES: QuickPrompt[] = [
  { id: "start-dev", name: "Start dev app", text: "Start the app's dev server in the background and tell me the URL it's on." },
  {
    id: "pr-comments",
    name: "Address PR comments",
    text: "Read the open review comments on this branch's pull request and address each one. Tell me what you changed for each, and which ones you think should be left as they are and why.",
  },
];

function read<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw === null ? fallback : (JSON.parse(raw) as T);
  } catch {
    return fallback;
  }
}

let state = {
  prompts: read<QuickPrompt[]>(KEY, EXAMPLES),
  picks: read<Record<string, string>>(PICKS_KEY, {}),
};
const listeners = new Set<() => void>();

function commit(next: typeof state) {
  state = next;
  try {
    localStorage.setItem(KEY, JSON.stringify(state.prompts));
    localStorage.setItem(PICKS_KEY, JSON.stringify(state.picks));
  } catch {
    // not remembered across restarts
  }
  listeners.forEach((l) => l());
}

export function useQuickPrompts() {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => state,
  );
}

/** The prompt this chat's button sends, if it has one (and it still exists). */
export function promptFor(chatId: string, s = state): QuickPrompt | null {
  const id = s.picks[chatId];
  return (id && s.prompts.find((p) => p.id === id)) || null;
}

export function pickPrompt(chatId: string, promptId: string | null) {
  const picks = { ...state.picks };
  if (promptId) picks[chatId] = promptId;
  else delete picks[chatId];
  commit({ ...state, picks });
}

export function addPrompt(name: string, text: string): QuickPrompt {
  const p = { id: `p-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`, name, text };
  commit({ ...state, prompts: [...state.prompts, p] });
  return p;
}

export function editPrompt(id: string, name: string, text: string) {
  commit({ ...state, prompts: state.prompts.map((p) => (p.id === id ? { ...p, name, text } : p)) });
}

export function removePrompt(id: string) {
  const picks = Object.fromEntries(Object.entries(state.picks).filter(([, v]) => v !== id));
  commit({ prompts: state.prompts.filter((p) => p.id !== id), picks });
}

export function movePrompt(id: string, by: -1 | 1) {
  const list = [...state.prompts];
  const i = list.findIndex((p) => p.id === id);
  const j = i + by;
  if (i < 0 || j < 0 || j >= list.length) return;
  [list[i], list[j]] = [list[j], list[i]];
  commit({ ...state, prompts: list });
}
