// Portkey's spend limit, for a Mac whose Claude Code goes through a Portkey gateway rather
// than a Claude plan (so there are no plan limits to show). A Portkey gateway gives each user
// a dollar budget (weekly or monthly); this reads how much of it is used, like the plan
// limits are read.
//
// Through Portkey's control plane (not the gateway itself), with the user's own key, which
// can read two things, and both are enough:
// - GET /policies/usage-limits: the org's budget policies. The list names other people's
//   policies too, so it's never shown: only the user's own active cost one is kept (its cap,
//   and when the period resets);
// - GET /analytics/graphs/cost: this key's spend since the period began, in cents.
// A 401 means the key expired or was revoked: shown as that, not as nothing spent.
//
// Read every few minutes while the app is connected, and after each turn. Any other failure
// leaves the budget unknown (the app hides it), as with the plan limits. The key is sent only
// to a known Portkey control plane, and never logged or passed to the app.

import { claudeEnv, gatewayGet } from "./gateway.ts";
import { hostOf, loadProfiles, type GatewayProfile } from "./gatewayProfiles.ts";
import type { PortkeyBudget } from "./protocol.ts";

const POLL_MS = 5 * 60_000;
/** After a turn, no sooner than this after the last read. */
const MIN_GAP_MS = 60_000;
const TIMEOUT_MS = 10_000;


let current: PortkeyBudget | null = null;
let lastRead = 0;
let reading: Promise<void> | null = null;
let onChange: () => void = () => {};

export function portkeyBudget(): PortkeyBudget | null {
  return current;
}

/** A Portkey gateway's host: api.portkey.ai, portkey.example.com… */
export function isPortkeyHost(host: string): boolean {
  return /(^|\.)portkey(\.|$)/i.test(host);
}

/**
 * Where to read the budget, and with which key: null when Claude Code doesn't go through a
 * known Portkey gateway (then nothing is sent anywhere).
 */
export function portkeySource(env: Record<string, string>, profiles: GatewayProfile[] = loadProfiles()): { controlPlane: string; key: string } | null {
  const base = env.ANTHROPIC_BASE_URL?.trim();
  const key = (env.PORTKEY_API_KEY || env.ANTHROPIC_AUTH_TOKEN || "").trim();
  if (!base || !key) return null;
  let url: URL;
  try {
    url = new URL(base);
  } catch {
    return null;
  }
  // One of the person's own gateways (gatewayProfiles.ts): its control plane, whatever its host.
  const own = profiles.find((p) => hostOf(p.baseUrl) === url.hostname.toLowerCase());
  if (!own && !isPortkeyHost(url.hostname)) return null;
  const override = env.C3_PORTKEY_CONTROL_PLANE_URL?.trim();
  // Portkey's own cloud answers both on one host; a company's may not (then it's in gateways.json).
  const controlPlane = override || own?.controlPlane || (/(^|\.)portkey\.ai$/i.test(url.hostname) ? `${url.origin}/v1` : null);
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

export type BudgetPeriod = "weekly" | "monthly";

/**
 * The user's own budget among the org's policies (the others are never kept): an active cost
 * policy that resets weekly or monthly, one whose name says "per user" first, else one named
 * "default".
 */
export function pickPolicy(list: unknown): { limit: number; resetsAt: string | null; period: BudgetPeriod } | null {
  if (!Array.isArray(list)) return null;
  const mine = (list as Policy[]).filter(
    (x) =>
      x &&
      x.type === "cost" &&
      (x.periodic_reset === "weekly" || x.periodic_reset === "monthly") &&
      (x.status === undefined || x.status === "active") &&
      typeof x.name === "string" &&
      typeof x.credit_limit === "number",
  );
  const p = mine.find((x) => /per user/i.test(x.name as string)) ?? mine.find((x) => /default/i.test(x.name as string));
  if (!p) return null;
  // When it resets may be missing (then worked out from the period).
  const reset = typeof p.next_usage_reset_at === "string" ? new Date(p.next_usage_reset_at) : null;
  return {
    limit: p.credit_limit as number,
    resetsAt: reset && !Number.isNaN(reset.getTime()) ? reset.toISOString() : null,
    period: p.periodic_reset as BudgetPeriod,
  };
}

/**
 * When the period began, and when it resets. Weekly: 7 days before the reset (Monday 00:00
 * UTC); monthly: a calendar month before it (UTC). Without a reset time: the current week
 * from Monday 00:00 UTC, or month from the 1st, in UTC.
 */
export function periodOf(period: BudgetPeriod, resetsAt: string | null, now = Date.now()): { start: string; resetsAt: string } {
  const reset = resetsAt ? new Date(resetsAt) : null;
  if (reset && !Number.isNaN(reset.getTime())) {
    const start =
      period === "weekly"
        ? new Date(reset.getTime() - 7 * 86_400_000)
        : new Date(Date.UTC(reset.getUTCFullYear(), reset.getUTCMonth() - 1, reset.getUTCDate(), reset.getUTCHours(), reset.getUTCMinutes(), reset.getUTCSeconds()));
    return { start: start.toISOString(), resetsAt: reset.toISOString() };
  }
  const d = new Date(now);
  if (period === "monthly") {
    return {
      start: new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1)).toISOString(),
      resetsAt: new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1)).toISOString(),
    };
  }
  const sinceMonday = (d.getUTCDay() + 6) % 7;
  const monday = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - sinceMonday);
  return { start: new Date(monday).toISOString(), resetsAt: new Date(monday + 7 * 86_400_000).toISOString() };
}

/** The period's spend: its total and its points, cents to dollars. */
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
  // 403: a key that can't read budgets (e.g. made by another tool): refused all the same.
  if (r.status === 401 || r.status === 403) throw new Expired("key refused");
  // The body isn't logged: it may be the org's policy list.
  if (r.status < 200 || r.status >= 300) throw new Error(`Portkey answered ${r.status}`);
  return JSON.parse(r.body);
}

/** Reads the budget Claude Code's gateway gives now (null: not through Portkey, or it couldn't be read). */
export async function readBudget(env = claudeEnv()): Promise<PortkeyBudget | null> {
  const src = portkeySource(env);
  return src ? readBudgetAt(src.controlPlane, src.key, env) : null;
}

/** A gateway's budget for this key, from its control plane (another gateway's, with its own key). */
export async function readBudgetAt(controlPlane: string, key: string, env: Record<string, string>): Promise<PortkeyBudget | null> {
  const at = new Date().toISOString();
  try {
    const policies = (await getJson(`${controlPlane}/policies/usage-limits`, key, env)) as { data?: unknown };
    const policy = pickPolicy(policies?.data);
    if (!policy) return null;
    const { start, resetsAt } = periodOf(policy.period, policy.resetsAt);
    const q = new URLSearchParams({ time_of_generation_min: start, time_of_generation_max: at });
    const cost = parseCost(await getJson(`${controlPlane}/analytics/graphs/cost?${q}`, key, env));
    if (!cost) return null;
    return { status: "ok", period: policy.period, limit: policy.limit, used: cost.used, resetsAt, periodStart: start, points: cost.points, at };
  } catch (err) {
    if (err instanceof Expired) return { status: "expired", period: null, limit: null, used: null, resetsAt: null, periodStart: null, points: [], at };
    throw err;
  }
}

/**
 * Whether a key works on a gateway, by asking its control plane for the budgets (free: no
 * model call). "refused": a 401; "unreachable": no answer at all.
 */
export async function checkKey(controlPlane: string, key: string, env: Record<string, string>): Promise<"ok" | "refused" | "unreachable" | { status: number }> {
  let r: { status: number };
  try {
    r = await gatewayGet(`${controlPlane}/policies/usage-limits`, { "x-portkey-api-key": key, accept: "application/json" }, env, TIMEOUT_MS);
  } catch {
    return "unreachable";
  }
  if (r.status === 401 || r.status === 403) return "refused";
  return r.status >= 200 && r.status < 300 ? "ok" : { status: r.status };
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

/** Now: Claude Code's gateway or key changed. */
export function refreshPortkeyNow() {
  start();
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
