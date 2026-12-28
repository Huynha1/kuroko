// The status line's context window after a model switch. Claude Code says how big the
// window is only when a reply finishes, so a chat switched from Opus (400k) to Sonnet still
// showed Opus's window until the next reply. Each model's window is remembered from replies
// (by the name picked: "opus", "sonnet[1m]", "default", a gateway's ID), and a switch uses it
// straight away; a model not seen yet: 1M for a "[1m]" one, else just the tokens.

import { onSavedElsewhere } from "@/lib/savedElsewhere";
import type { Chat, ChatUsage } from "@/types";

const WINDOWS_KEY = "kuroko.contextWindows";
const PICKS_KEY = "kuroko.contextPicks";

function load<T>(key: string): Record<string, T> {
  try {
    return JSON.parse(localStorage.getItem(key) ?? "{}") as Record<string, T>;
  } catch {
    return {};
  }
}
function save(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // not remembered: the window shows again after the next reply
  }
}

let windows = load<number>(WINDOWS_KEY);
/** Per chat: its last reply (its `at`) and the model picked when it came. */
let picks = load<{ at: string; pick: string }>(PICKS_KEY);
onSavedElsewhere([WINDOWS_KEY, PICKS_KEY], () => {
  windows = load(WINDOWS_KEY);
  picks = load(PICKS_KEY);
});

/** The chat's usage for the status line, with the window of the model picked now. */
export function usageWithPickedWindow(chat: Chat): ChatUsage | null {
  const u = chat.usage;
  if (!u) return null;
  const pick = chat.model ?? "default";
  let seen = picks[chat.id];
  if (!seen || seen.at !== u.at) {
    // A reply not seen before: it ran on the model picked now.
    seen = { at: u.at, pick };
    picks[chat.id] = seen;
    save(PICKS_KEY, picks);
    if (u.contextWindow && windows[pick] !== u.contextWindow) {
      windows[pick] = u.contextWindow;
      save(WINDOWS_KEY, windows);
    }
  }
  if (seen.pick === pick) return u;
  // Switched since: the new model's window, if known.
  return { ...u, contextWindow: windows[pick] ?? (/\[1m\]/i.test(pick) ? 1_000_000 : null) };
}
