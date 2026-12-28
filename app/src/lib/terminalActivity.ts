// Terminals Claude typed a command into (its terminal tool) while you couldn't see them:
// their tabs get a dot until shown. Kept per terminal (tmux session) until Kuroko restarts.

import { useSyncExternalStore } from "react";
import { listen } from "@tauri-apps/api/event";
import type { DaemonEvent } from "@/types";

export type TerminalRan = { command: string; at: number };

let ran = new Map<string, TerminalRan>();
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());

/** The terminals on screen, as each workspace and side panel reports them (two of each in a split view). */
const visible = new Map<string, Set<string>>();
const onScreen = (session: string) => [...visible.values()].some((s) => s.has(session)) && document.hasFocus();

function clearSeen() {
  const seen = [...ran.keys()].filter(onScreen);
  if (!seen.length) return;
  ran = new Map([...ran].filter(([s]) => !seen.includes(s)));
  notify();
}

/** Which terminals are showing (selected in a pane that isn't collapsed): those are seen. */
export function setVisibleTerminals(from: string, sessions: Set<string>) {
  if (sessions.size) visible.set(from, sessions);
  else visible.delete(from);
  clearSeen();
}

export function useTerminalRan(): Map<string, TerminalRan> {
  return useSyncExternalStore(
    (l) => {
      listenOnce();
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => ran,
  );
}

/** Started with the first tab that shows dots (not at import: the browser preview sets up its events later). */
let listening = false;
function listenOnce() {
  if (listening) return;
  listening = true;
  void listen<DaemonEvent>("daemon-event", ({ payload }) => {
    if (payload.event !== "terminalRan" || onScreen(payload.session)) return;
    ran = new Map(ran).set(payload.session, { command: payload.command, at: Date.now() });
    notify();
  }).catch(() => {
    listening = false;
  });
  window.addEventListener("focus", clearSeen);
}

/** A dot's tooltip: what Claude ran there. */
export const ranTip = (r: TerminalRan) => `Claude ran a command here while it was out of sight:\n${r.command}`;
