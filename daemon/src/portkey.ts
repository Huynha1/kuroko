// Portkey's weekly spend limit, for a Mac whose Claude Code goes through a Portkey gateway
// rather than a Claude plan (so there are no plan limits to show). Portkey gives each user a
// weekly dollar budget; this reads how much of it is used, like the plan limits are read.
//
// Through Portkey's control plane (not the gateway itself), with the user's own key, which
// can read two things, and both are enough:
// - GET /policies/usage-limits: the org's budget policies. The list names other people's
//   policies too, so it's never shown: only the active weekly cost one whose name has
//   "default" in it is kept (its cap, and when the week resets);
// - GET /analytics/graphs/cost: this key's spend since the week began, in cents.
// A 401 means the key expired or was revoked: shown as that, not as nothing spent.
//
// Read every few minutes while the app is connected, and after each turn. Any other failure
// leaves the budget unknown (the app hides it), as with the plan limits. The key is sent only
// to a known Portkey control plane, and never logged or passed to the app.

import { claudeEnv, gatewayGet } from "./gateway.ts";
import type { PortkeyBudget } from "./protocol.ts";

const POLL_MS = 5 * 60_000;
/** After a turn, no sooner than this after the last read. */
const MIN_GAP_MS = 60_000;
const TIMEOUT_MS = 10_000;

/** Gateway hosts whose control plane isn't on the same host, and where it is. */
const CONTROL_PLANES: Record<string, string> = {
  "portkey.aipe.cba": "https://portkey.genai.cba/albus/v1",
};

let current: PortkeyBudget | null = null;
let lastRead = 0;
let reading: Promise<void> | null = null;
let onChange: () => void = () => {};

export function portkeyBudget(): PortkeyBudget | null {
  return current;
}

/** A Portkey gateway's host: api.portkey.ai, portkey.aipe.cba… */
export function isPortkeyHost(host: string): boolean {
  return /(^|\.)portkey(\.|$)/i.test(host);
}

/**
 * Where to read the budget, and with which key: null when Claude Code doesn't go through a
 * known Portkey gateway (then nothing is sent anywhere).
 */
export function portkeySource(env: Record<string, string>): { controlPlane: string; key: string } | null {
  const base = env.ANTHROPIC_BASE_URL?.trim();
  const key = (env.PORTKEY_API_KEY || env.ANTHROPIC_AUTH_TOKEN || "").trim();
  if (!base || !key) return null;
  let url: URL;
  try {
    url = new URL(base);
  } catch {
    return null;
  }
  if (!isPortkeyHost(url.hostname)) return null;
  const override = env.C3_PORTKEY_CONTROL_PLANE_URL?.trim();
  // Portkey's own cloud answers both on one host; a company's may not (the table above).
  const controlPlane = override || CONTROL_PLANES[url.hostname.toLowerCase()] || (/(^|\.)portkey\.ai$/i.test(url.hostname) ? `${url.origin}/v1` : null);
  return controlPlane ? { controlPlane: controlPlane.replace(/\/+$/, ""), key } : null;
}

type Policy = {
  name?: unknown;
  type?: unknown;
  status?: unknown;
  periodic_reset?: unknown;
  credit_limit?: unknown;
  next_usage_reset_at?: unknown;
};

/** The user's weekly budget among the org's policies (the others are never kept). */
export function pickPolicy(list: unknown): { limit: number; resetsAt: string } | null {
  if (!Array.isArray(list)) return null;
  const p = (list as Policy[]).find(
    (x) =>
      x &&
      x.type === "cost" &&
      x.periodic_reset === "weekly" &&
      (x.status === undefined || x.status === "active") &&
      typeof x.name === "string" &&
      /default/i.test(x.name),
  );
  if (!p || typeof p.credit_limit !== "number" || typeof p.next_usage_reset_at !== "string") return null;
  const reset = new Date(p.next_usage_reset_at);
  if (Number.isNaN(reset.getTime())) return null;
  return { limit: p.credit_limit, resetsAt: reset.toISOString() };
}

/** The week's spend: its total and its points, cents to dollars. */
export function parseCost(json: unknown): { used: number; points: { at: string; cost: number }[] } | null {
  const r = json as { summary?: { total?: unknown }; data_points?: unknown };
  const total = r?.summary?.total;
  if (typeof total !== "number") return null;
  const points = (Array.isArray(r.data_points) ? r.data_points : [])
    .map((p) => {
      const o = p as { timestamp?: unknown; total?: unknown };
      const at = typeof o.timestamp === "string" || typeof o.timestamp === "number" ? new Date(o.timestamp) : null;
      return at && !Number.isNaN(at.getTime()) && typeof o.total === "number" ? { at: at.toISOString(), cost: o.total / 100 } : null;
    })
    .filter((p): p is { at: string; cost: number } => !!p);
  return { used: total / 100, points };
}

class Expired extends Error {}

async function getJson(url: string, key: string, env: Record<string, string>): Promise<unknown> {
  const r = await gatewayGet(url, { "x-portkey-api-key": key, accept: "application/json" }, env, TIMEOUT_MS);
  if (r.status === 401) throw new Expired("key refused");
  // The body isn't logged: it may be the org's policy list.
  if (r.status < 200 || r.status >= 300) throw new Error(`Portkey answered ${r.status}`);
  return JSON.parse(r.body);
}

/** Reads the budget now (null: not through Portkey, or it couldn't be read). */
export async function readBudget(env = claudeEnv()): Promise<PortkeyBudget | null> {
  const src = portkeySource(env);
  if (!src) return null;
  const at = new Date().toISOString();
  try {
    const policies = (await getJson(`${src.controlPlane}/policies/usage-limits`, src.key, env)) as { data?: unknown };
    const policy = pickPolicy(policies?.data);
    if (!policy) return null;
    const weekStart = new Date(new Date(policy.resetsAt).getTime() - 7 * 24 * 3600_000).toISOString();
    const q = new URLSearchParams({ time_of_generation_min: weekStart, time_of_generation_max: at });
    const cost = parseCost(await getJson(`${src.controlPlane}/analytics/graphs/cost?${q}`, src.key, env));
    if (!cost) return null;
    return { status: "ok", limit: policy.limit, used: cost.used, resetsAt: policy.resetsAt, weekStart, points: cost.points, at };
  } catch (err) {
    if (err instanceof Expired) return { status: "expired", limit: null, used: null, resetsAt: null, weekStart: null, points: [], at };
    throw err;
  }
}

async function read() {
  lastRead = Date.now();
  let next: PortkeyBudget | null;
  try {
    next = await readBudget();
  } catch (err) {
    // Just the reason (never the key, never a body).
    console.error("[portkey]", err instanceof Error ? err.message : "unreadable");
    next = null;
  }
  const same = (a: PortkeyBudget | null, b: PortkeyBudget | null) => JSON.stringify(a && { ...a, at: "" }) === JSON.stringify(b && { ...b, at: "" });
  if (!same(next, current)) {
    current = next;
    onChange();
  } else if (current && next) current.at = next.at;
}

function start() {
  if (!reading) reading = read().finally(() => (reading = null));
}

/** After a turn: spend moved (not more than once a minute). */
export function refreshPortkey() {
  if (Date.now() - lastRead >= MIN_GAP_MS) start();
}

/** Keeps it fresh while the app is connected, like the plan limits. */
export function startPortkeyPolling(opts: { changed: () => void; hasClients: () => boolean }) {
  onChange = opts.changed;
  const tick = () => {
    if (opts.hasClients() && Date.now() - lastRead >= POLL_MS - 10_000) start();
  };
  setTimeout(tick, 4_000);
  setInterval(tick, 30_000);
}
