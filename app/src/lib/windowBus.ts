// What the main window and tasks' own windows tell each other. Each window is its own page, with
// its own memory: the main one keeps the list of windows, what's unread, the chime and the dock's
// count; a task's hands over what's only in memory (unsent text, side chats) as it opens and closes.

import { emit, listen } from "@tauri-apps/api/event";
import type { KeyBadge } from "@/lib/keyBadge";
import type { Handover } from "@/lib/handover";

/** Something a task's window asks the main one to show. */
export type OpenAsk =
  | { what: "settings"; section?: string }
  | { what: "gateway"; target: KeyBadge["target"] }
  | { what: "project"; id: string }
  /** ⌘N's dialog, or (`quick`, ⌘T) a new task at once. */
  | { what: "task"; projectId: string | null; quick: boolean }
  | { what: "newProject" };

/** Something clicked in the main window's sidebar that shows in the task's side panel. */
export type TabAsk = { what: "agents" } | { what: "devServer"; port: number };

export type WindowMessage =
  // From a task's window.
  | { kind: "hello"; task: string }
  | { kind: "viewing"; task: string; ids: string[]; focused: boolean }
  | { kind: "draft"; task: string; has: boolean }
  | { kind: "open"; ask: OpenAsk }
  | { kind: "back"; task: string; state: Handover }
  // From the main window.
  | { kind: "start"; task: string; state: Handover; unread: string[] }
  | { kind: "unread"; ids: string[] }
  | { kind: "tab"; task: string; tab: TabAsk }
  /** Clicked in the sidebar: outline the window, so you see which one it is. */
  | { kind: "flash"; task: string }
  /** The main window (re)loaded: tell it again what you're showing. */
  | { kind: "mainReady" }
  /** The browser preview only (the app hears it from windows.rs). */
  | { kind: "closed"; task: string };

const EVENT = "kuroko-window";

/** The browser preview: real browser windows, which its made-up Tauri events don't cross. */
let channel: BroadcastChannel | null = null;
const preview = () => (typeof window !== "undefined" && !!(window as { __AO_PREVIEW__?: boolean }).__AO_PREVIEW__ ? (channel ??= new BroadcastChannel(EVENT)) : null);

export function tellWindows(m: WindowMessage): Promise<void> {
  const ch = preview();
  if (ch) {
    ch.postMessage(m);
    return Promise.resolve();
  }
  return emit(EVENT, m).catch(() => {});
}

/** Resolves once it's listening, with how to stop. A window hears its own messages too. */
export async function onWindowMessage(handle: (m: WindowMessage) => void): Promise<() => void> {
  const ch = preview();
  if (ch) {
    const on = (e: MessageEvent<WindowMessage>) => handle(e.data);
    ch.addEventListener("message", on);
    return () => ch.removeEventListener("message", on);
  }
  return listen<WindowMessage>(EVENT, ({ payload }) => handle(payload));
}
