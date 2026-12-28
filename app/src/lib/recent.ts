// When you last sent each chat a message, kept on this Mac: the sidebar lists the tasks
// you've been working with first. (Only your own messages count: opening a task to look
// doesn't move it, so rows don't jump under the pointer.)

import { useSyncExternalStore } from "react";
import { onSavedElsewhere } from "@/lib/savedElsewhere";

const KEY = "kuroko.lastSent";
let sent: Record<string, number> = load();
const listeners = new Set<() => void>();
onSavedElsewhere([KEY], () => {
  sent = load();
  listeners.forEach((l) => l());
});

function load(): Record<string, number> {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? "{}") as Record<string, number>;
  } catch {
    return {};
  }
}

/** A message was just sent to this chat. */
export function noteSent(chatId: string, at = Date.now()) {
  sent = { ...sent, [chatId]: at };
  try {
    localStorage.setItem(KEY, JSON.stringify(sent));
  } catch {
    // not remembered past a restart
  }
  for (const l of listeners) l();
}

/** Every chat's last message from you (ms), as a store the sidebar re-renders on. */
export function useLastSent(): Record<string, number> {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => sent,
  );
}
