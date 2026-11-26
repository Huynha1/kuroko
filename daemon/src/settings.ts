// App-wide agent settings, kept by the daemon (they change how agents run):
// a small JSON file next to the database.

import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { STATE_DIR, type AgentSettings } from "./protocol.ts";

const FILE = join(STATE_DIR, "settings.json");

export const DEFAULT_SETTINGS: AgentSettings = { compactAt: null };

let current: AgentSettings = load();

function load(): AgentSettings {
  try {
    return { ...DEFAULT_SETTINGS, ...(JSON.parse(readFileSync(FILE, "utf8")) as Partial<AgentSettings>) };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export function getSettings(): AgentSettings {
  return current;
}

export function updateSettings(change: Partial<AgentSettings>): AgentSettings {
  const next = { ...current, ...change };
  if (next.compactAt !== null && !(Number.isInteger(next.compactAt) && next.compactAt >= 100_000)) {
    throw new Error("Compacting needs at least 100,000 tokens.");
  }
  current = next;
  writeFileSync(FILE, JSON.stringify(current, null, 2));
  return current;
}
