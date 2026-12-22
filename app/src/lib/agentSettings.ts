// The daemon's agent settings, for components away from Settings (the chat's MCP dialog):
// kept from each state the daemon sends (useDaemonState).

import { useSyncExternalStore } from "react";
import type { AgentSettings } from "@/types";

let current: AgentSettings | null = null;
const listeners = new Set<() => void>();

export function setAgentSettingsStore(s: AgentSettings | undefined) {
  if (!s || JSON.stringify(s) === JSON.stringify(current)) return;
  current = s;
  listeners.forEach((l) => l());
}

export function useAgentSettings(): AgentSettings | null {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => current,
  );
}
