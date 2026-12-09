// The Portkey gateways Kuroko knows: where Claude Code sends requests, where their keys are
// made, where their budgets are read, and which Keychain entry holds each one's key. Each
// gateway has its own keys (a key works only on its own gateway) and its own budget.
//
// None are built in: they're the person's own (often a company's internal addresses), so
// they live only on their Mac, in ~/.agent-orchestrator/gateways.json, written by Settings →
// Claude & chats → Gateway → Add gateway (or by hand):
//
//   [{ "id": "main", "name": "Main", "note": "…", "keysUrl": "https://…", "baseUrl": "https://…",
//      "controlPlane": "https://…/v1", "keychainService": "portkey-main",
//      "models": ["@provider/us.anthropic.claude-…"] }]
//
// "models" (optional) are the gateway's full model names, for when it won't list them itself
// (Portkey can't list Bedrock's): the model pickers and a flagged chat's fallback use them.

import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { STATE_DIR } from "./protocol.ts";

export interface GatewayProfile {
  id: string;
  name: string;
  /** A line under its name. */
  note: string;
  /** Where its keys are made (Set key links here). */
  keysUrl: string;
  /** What Claude Code's ANTHROPIC_BASE_URL is set to. */
  baseUrl: string;
  /** Portkey's control plane for it: budgets and key checks (the gateway itself may not serve them). */
  controlPlane: string;
  /** The Keychain entry (a generic password, account: the Mac user) holding its key. */
  keychainService: string;
  /** Its full model names, written by hand, for when the gateway won't list its own. */
  models?: string[];
}

const FILE = join(STATE_DIR, "gateways.json");

/** A URL's host, lower case (null: not a URL). */
export function hostOf(url: string | undefined): string | null {
  if (!url?.trim()) return null;
  try {
    return new URL(url.trim()).hostname.toLowerCase();
  } catch {
    return null;
  }
}

const httpUrl = (v: unknown) => typeof v === "string" && /^https?:\/\//i.test(v.trim()) && hostOf(v) !== null;

/** A profile as it was written, checked (null: not usable; the reason is in `problem`). */
export function checkProfile(raw: unknown): { profile: GatewayProfile | null; problem: string | null } {
  const o = (raw ?? {}) as Record<string, unknown>;
  const str = (k: string) => (typeof o[k] === "string" ? (o[k] as string).trim() : "");
  const id = str("id");
  const name = str("name");
  if (!/^[a-z0-9][a-z0-9-]{0,31}$/.test(id)) return { profile: null, problem: "The id is lower-case letters, digits and dashes (e.g. main)." };
  if (!name) return { profile: null, problem: "Give it a name." };
  for (const [k, label] of [["baseUrl", "API base URL"], ["controlPlane", "control plane URL"], ["keysUrl", "key page URL"]] as const) {
    if (!httpUrl(o[k])) return { profile: null, problem: `The ${label} needs to be a full https:// address.` };
  }
  const service = str("keychainService") || `portkey-${id}`;
  if (!/^[A-Za-z0-9._-]{1,64}$/.test(service)) return { profile: null, problem: "The Keychain name is letters, digits, dots, dashes and underscores." };
  let models: string[] | undefined;
  if (o.models !== undefined) {
    if (!Array.isArray(o.models) || o.models.some((m) => typeof m !== "string")) return { profile: null, problem: "models is a list of model names." };
    models = [...new Set((o.models as string[]).map((m) => m.trim()).filter(Boolean))];
  }
  return {
    profile: {
      id,
      name,
      note: str("note"),
      keysUrl: str("keysUrl"),
      baseUrl: str("baseUrl").replace(/\/+$/, ""),
      controlPlane: str("controlPlane").replace(/\/+$/, ""),
      keychainService: service,
      ...(models ? { models } : {}),
    },
    problem: null,
  };
}

/** The gateways in the file (missing, unreadable or not a list: none; an entry that isn't usable is skipped). */
export function loadProfiles(file = FILE): GatewayProfile[] {
  let list: unknown;
  try {
    list = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return [];
  }
  if (!Array.isArray(list)) return [];
  const out: GatewayProfile[] = [];
  for (const raw of list) {
    const { profile } = checkProfile(raw);
    if (profile && !out.some((p) => p.id === profile.id)) out.push(profile);
  }
  return out;
}

/** Adds a gateway (or replaces the one with its id). */
export function saveProfile(raw: unknown, file = FILE): GatewayProfile {
  const { profile, problem } = checkProfile(raw);
  if (!profile) throw new Error(problem ?? "Not a gateway.");
  const old = loadProfiles(file).find((p) => p.id === profile.id);
  // Settings' form has no models field: replacing a gateway keeps the ones written by hand.
  if (!profile.models && old?.models) profile.models = old.models;
  const list = loadProfiles(file).filter((p) => p.id !== profile.id);
  if (list.some((p) => hostOf(p.baseUrl) === hostOf(profile.baseUrl))) throw new Error("Another gateway already has that API base URL.");
  writeFileSync(file, `${JSON.stringify([...list, profile], null, 2)}\n`);
  return profile;
}

/** Removes a gateway from the file (its Keychain entry stays). */
export function removeProfile(id: string, file = FILE) {
  writeFileSync(file, `${JSON.stringify(loadProfiles(file).filter((p) => p.id !== id), null, 2)}\n`);
}

/** The gateway Claude Code is set to use (by ANTHROPIC_BASE_URL's host), if it's one of these. */
export function profileForBaseUrl(baseUrl: string | undefined, profiles: GatewayProfile[]): GatewayProfile | null {
  const host = hostOf(baseUrl);
  return (host && profiles.find((p) => hostOf(p.baseUrl) === host)) || null;
}
