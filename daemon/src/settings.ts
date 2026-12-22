// App-wide agent settings, kept by the daemon (they change how agents run):
// a small JSON file next to the database.

import { readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { CHAT_MODES, EFFORTS, STATE_DIR, type AgentSettings } from "./protocol.ts";

const FILE = join(STATE_DIR, "settings.json");

export const DEFAULT_SETTINGS: AgentSettings = {
  compactAt: null,
  defaultModel: null,
  defaultEffort: null,
  // Auto: Claude decides what needs asking. Settings → Claude changes it.
  defaultMode: "auto",
  maxRunning: null,
  sideModel: "sonnet",
  cloneDir: null,
  obsidianVault: null,
  mcpScope: "task",
  mcpOff: [],
};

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
  if (next.defaultModel !== null && (typeof next.defaultModel !== "string" || !next.defaultModel.trim())) throw new Error("invalid model");
  if (next.sideModel !== null && (typeof next.sideModel !== "string" || !next.sideModel.trim())) throw new Error("invalid model");
  if (next.cloneDir !== null && (typeof next.cloneDir !== "string" || !next.cloneDir.trim())) throw new Error("Pick a folder for cloned repos.");
  if (next.obsidianVault !== null && (typeof next.obsidianVault !== "string" || !next.obsidianVault.trim())) throw new Error("Pick your vault's folder.");
  if (next.defaultEffort !== null && !(EFFORTS as readonly string[]).includes(next.defaultEffort)) throw new Error("invalid effort");
  if (!(CHAT_MODES as readonly string[]).includes(next.defaultMode)) throw new Error("invalid mode");
  if (next.mcpScope !== "task" && next.mcpScope !== "all") throw new Error("invalid MCP scope");
  if (!Array.isArray(next.mcpOff) || !next.mcpOff.every((n) => typeof n === "string" && n.length > 0 && n.length < 200)) throw new Error("invalid MCP list");
  next.mcpOff = [...new Set(next.mcpOff)];
  if (next.maxRunning !== null && !(Number.isInteger(next.maxRunning) && next.maxRunning >= 1 && next.maxRunning <= 50)) {
    throw new Error("The cap must be between 1 and 50 agents.");
  }
  current = next;
  writeFileSync(FILE, JSON.stringify(current, null, 2));
  return current;
}

/** The folder repos Kuroko clones go into (made when first needed). */
export function cloneDir(): string {
  const dir = current.cloneDir?.trim() || "~/Repositories";
  return dir.startsWith("~") ? join(homedir(), dir.slice(1)) : dir;
}
