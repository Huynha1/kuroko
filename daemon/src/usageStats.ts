// Settings → Usage: Claude Code's usage on this Mac, in Kuroko or a terminal.
//
// Claude Code writes every session to ~/.claude/projects/<folder>/<id>.jsonl (a
// subagent's to <id>/subagents/), each reply with its model and tokens. Those are
// read into usage.db (only what was added since the last read), one row per reply:
// a reply streamed over several lines repeats the same usage, so its message and
// request ids make it count once. Rows stay after Claude Code deletes old
// transcripts (by default after 30 days), so the history here outlasts them.
// Cost isn't in the transcripts: it's estimated at list prices (pricing.ts).

import { DatabaseSync } from "node:sqlite";
import { createReadStream, existsSync, type Dirent } from "node:fs";
import { readdir, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, join, sep } from "node:path";
import { claudeEnv, fetchJson, parseHeaders } from "./gateway.ts";
import { PRICED_MODELS, PRICES_AS_OF, PRICES_VERSION, costAt, costOf, modelName, type CustomPrice, type Tokens } from "./pricing.ts";
import { STATE_DIR, type ModelPrice, type PortkeySpend, type UsageRange, type UsageStats, type UsageTotals } from "./protocol.ts";

const CLAUDE_DIR = process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), ".claude");
const PROJECTS_DIR = join(CLAUDE_DIR, "projects");

const db = new DatabaseSync(join(STATE_DIR, "usage.db"));
db.exec(`
  PRAGMA journal_mode = WAL;
  CREATE TABLE IF NOT EXISTS files (
    path    TEXT PRIMARY KEY,
    -- How far it has been read (bytes, at a line's end).
    offset  INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS replies (
    id            TEXT PRIMARY KEY,
    at            TEXT NOT NULL,
    session       TEXT,
    cwd           TEXT,
    model         TEXT NOT NULL,
    input         INTEGER NOT NULL,
    output        INTEGER NOT NULL,
    cache_read    INTEGER NOT NULL,
    cache_5m      INTEGER NOT NULL,
    cache_1h      INTEGER NOT NULL,
    fast          INTEGER NOT NULL,
    us            INTEGER NOT NULL,
    -- Dollars at list prices; NULL for a model with no known price.
    cost          REAL
  );
  CREATE INDEX IF NOT EXISTS replies_at ON replies (at);
  CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  -- Your own price for a model, or another model it counts as (a gateway's alias).
  CREATE TABLE IF NOT EXISTS prices (
    model       TEXT PRIMARY KEY,
    map_to      TEXT,
    input       REAL,
    output      REAL,
    cache_read  REAL,
    cache_write REAL
  );
`);

// ── Your prices and mappings ────────────────────────────────────────────────

let overrides = new Map<string, ModelPrice>();
function loadOverrides() {
  overrides = new Map(
    (db.prepare("SELECT * FROM prices").all() as Record<string, string | number | null>[]).map((r) => [
      r.model as string,
      r.map_to
        ? { model: r.model as string, mapTo: r.map_to as string }
        : { model: r.model as string, price: { input: r.input as number, output: r.output as number, cacheRead: r.cache_read as number | null, cacheWrite: r.cache_write as number | null } },
    ]),
  );
}
loadOverrides();

/** A reply's cost: at your price for its model, as the model it's mapped to, or at list price. */
function priceOf(model: string, t: Tokens, opts: { fast?: boolean; us?: boolean }): number | null {
  const o = overrides.get(model);
  if (o?.price) return costAt(o.price, t);
  return costOf(o?.mapTo ?? model, t, opts);
}

/** The name it's shown by: the model it's mapped to, else its own. */
function displayName(model: string): string {
  return modelName(overrides.get(model)?.mapTo ?? model);
}

/** Sets your price for a model, or the model it counts as (null clears it); its history is re-priced. */
export function setPrice(model: string, change: { mapTo: string } | { price: CustomPrice } | null) {
  model = model.trim();
  if (!model) throw new Error("Which model?");
  if (change === null) db.prepare("DELETE FROM prices WHERE model = ?").run(model);
  else if ("mapTo" in change) {
    if (!PRICED_MODELS.some((m) => m.id === change.mapTo)) throw new Error("Pick a model with a known price.");
    db.prepare("INSERT OR REPLACE INTO prices (model, map_to) VALUES (?, ?)").run(model, change.mapTo);
  } else {
    const p = change.price;
    const ok = (v: unknown) => typeof v === "number" && Number.isFinite(v) && v >= 0;
    if (!ok(p.input) || !ok(p.output) || (p.cacheRead != null && !ok(p.cacheRead)) || (p.cacheWrite != null && !ok(p.cacheWrite)))
      throw new Error("Prices are dollars per million tokens, 0 or more.");
    db.prepare("INSERT OR REPLACE INTO prices (model, map_to, input, output, cache_read, cache_write) VALUES (?, NULL, ?, ?, ?, ?)").run(
      model,
      p.input,
      p.output,
      p.cacheRead ?? null,
      p.cacheWrite ?? null,
    );
  }
  loadOverrides();
  reprice("SELECT * FROM replies WHERE model = ?", model);
}

function reprice(query: string, ...args: string[]) {
  const update = db.prepare("UPDATE replies SET cost = ? WHERE id = ?");
  db.exec("BEGIN");
  for (const r of db.prepare(query).all(...args) as Record<string, number | string>[]) update.run(costOfRow(r), r.id as string);
  db.exec("COMMIT");
}

// New prices: every stored reply's cost worked out again.
(() => {
  const row = db.prepare("SELECT value FROM meta WHERE key = 'prices'").get() as { value: string } | undefined;
  if (row?.value === String(PRICES_VERSION)) return;
  reprice("SELECT * FROM replies");
  db.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('prices', ?)").run(String(PRICES_VERSION));
})();

function costOfRow(r: Record<string, number | string>): number | null {
  return priceOf(
    r.model as string,
    { input: r.input as number, output: r.output as number, cacheRead: r.cache_read as number, cacheWrite5m: r.cache_5m as number, cacheWrite1h: r.cache_1h as number },
    { fast: !!r.fast, us: !!r.us },
  );
}

// ── Reading the transcripts ─────────────────────────────────────────────────

let scanning: Promise<void> | null = null;
let lastScan = 0;
let firstScanDone = (db.prepare("SELECT COUNT(*) AS n FROM files").get() as { n: number }).n > 0;

/** Reads what's new in the transcripts; at most every 20 s (one read at a time). */
export function refresh(): Promise<void> {
  if (scanning) return scanning;
  if (Date.now() - lastScan < 20_000) return Promise.resolve();
  scanning = scanAll()
    .catch(() => {})
    .finally(() => {
      lastScan = Date.now();
      scanning = null;
      firstScanDone = true;
    });
  return scanning;
}

async function scanAll() {
  const offsets = new Map((db.prepare("SELECT path, offset FROM files").all() as { path: string; offset: number }[]).map((r) => [r.path, r.offset]));
  for (const file of await transcripts(PROJECTS_DIR)) {
    const size = await stat(file).then((s) => s.size, () => -1);
    if (size < 0) continue;
    let from = offsets.get(file) ?? 0;
    // Shorter than before: written anew (replies already counted are skipped by id).
    if (size < from) from = 0;
    if (size === from) continue;
    const end = await readFrom(file, from);
    db.prepare("INSERT OR REPLACE INTO files (path, offset) VALUES (?, ?)").run(file, end);
  }
}

/** Every .jsonl under ~/.claude/projects, subagents' included. */
async function transcripts(dir: string): Promise<string[]> {
  const out: string[] = [];
  const walk = async (d: string, depth: number) => {
    const entries: Dirent[] = await readdir(d, { withFileTypes: true }).catch(() => []);
    for (const e of entries) {
      const p = join(d, e.name);
      if (e.isDirectory() && depth < 4) await walk(p, depth + 1);
      else if (e.isFile() && e.name.endsWith(".jsonl")) out.push(p);
    }
  };
  await walk(dir, 0);
  return out;
}

const insert = db.prepare(`
  INSERT OR IGNORE INTO replies (id, at, session, cwd, model, input, output, cache_read, cache_5m, cache_1h, fast, us, cost)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
`);

const USAGE = Buffer.from('"usage"');

/** Reads a transcript from a byte offset; returns the offset after its last whole line. */
async function readFrom(file: string, start: number): Promise<number> {
  let pos = start;
  let pending: Buffer = Buffer.alloc(0);
  db.exec("BEGIN");
  try {
    for await (const chunk of createReadStream(file, { start })) {
      let buf = pending.length ? Buffer.concat([pending, chunk as Buffer]) : (chunk as Buffer);
      let nl: number;
      while ((nl = buf.indexOf(10)) >= 0) {
        const line = buf.subarray(0, nl);
        buf = buf.subarray(nl + 1);
        pos += nl + 1;
        if (line.indexOf(USAGE) >= 0) addLine(line.toString("utf8"));
      }
      pending = buf;
    }
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
  return pos;
}

function addLine(line: string) {
  let j: {
    type?: string;
    timestamp?: string;
    sessionId?: string;
    cwd?: string;
    requestId?: string;
    message?: { id?: string; model?: string; usage?: Record<string, unknown> };
  };
  try {
    j = JSON.parse(line);
  } catch {
    return;
  }
  const m = j.message;
  const u = m?.usage;
  if (j.type !== "assistant" || !m?.model || !u || !j.timestamp || m.model === "<synthetic>") return;
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
  const cc = (u.cache_creation ?? {}) as Record<string, unknown>;
  const write = num(u.cache_creation_input_tokens);
  const write1h = num(cc.ephemeral_1h_input_tokens);
  // Older transcripts give the cache write as one figure: counted at the 5-minute price.
  const write5m = u.cache_creation ? num(cc.ephemeral_5m_input_tokens) : write;
  const t = { input: num(u.input_tokens), output: num(u.output_tokens), cacheRead: num(u.cache_read_input_tokens), cacheWrite5m: write5m, cacheWrite1h: write1h };
  const fast = u.speed === "fast";
  const us = u.inference_geo === "us";
  const id = `${m.id ?? ""}:${j.requestId ?? ""}`;
  if (id === ":") return;
  insert.run(id, j.timestamp, j.sessionId ?? null, j.cwd ?? null, m.model, t.input, t.output, t.cacheRead, t.cacheWrite5m, t.cacheWrite1h, fast ? 1 : 0, us ? 1 : 0, priceOf(m.model, t, { fast, us }));
}

// ── The figures ─────────────────────────────────────────────────────────────

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

function startOfDay(t: number): number {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

const SUMS = `COALESCE(SUM(cost), 0) AS cost, SUM(input) AS input, SUM(output) AS output, SUM(cache_read) AS cacheRead,
  SUM(cache_5m) + SUM(cache_1h) AS cacheWrite, COUNT(*) AS replies`;

function totalsOf(r: Record<string, unknown> | undefined): UsageTotals {
  const n = (v: unknown) => (typeof v === "number" ? v : 0);
  return { cost: n(r?.cost), input: n(r?.input), output: n(r?.output), cacheRead: n(r?.cacheRead), cacheWrite: n(r?.cacheWrite), replies: n(r?.replies) };
}

function add(a: UsageTotals, b: UsageTotals): UsageTotals {
  return { cost: a.cost + b.cost, input: a.input + b.input, output: a.output + b.output, cacheRead: a.cacheRead + b.cacheRead, cacheWrite: a.cacheWrite + b.cacheWrite, replies: a.replies + b.replies };
}

const tokensOf = (t: UsageTotals) => t.input + t.output + t.cacheRead + t.cacheWrite;

export async function stats(range: UsageRange): Promise<UsageStats> {
  // The first read can take a while (hundreds of MB): answer with what's in so far.
  if (firstScanDone) await refresh();
  else void refresh();

  const now = Date.now();
  const sinceRow = db.prepare("SELECT MIN(at) AS at FROM replies").get() as { at: string | null };
  const since = sinceRow.at;
  let from: number;
  let bucket: UsageStats["bucket"];
  if (range === "day") [from, bucket] = [startOfDay(now), "hour"];
  else if (range === "week") [from, bucket] = [startOfDay(now) - 6 * DAY, "day"];
  else if (range === "month") [from, bucket] = [startOfDay(now) - 29 * DAY, "day"];
  else if (range === "quarter") [from, bucket] = [startOfDay(now) - 89 * DAY, "day"];
  else {
    from = startOfDay(since ? Date.parse(since) : now);
    const days = (now - from) / DAY;
    bucket = days > 400 ? "month" : days > 60 ? "week" : "day";
  }
  const fromIso = new Date(from).toISOString();
  const toIso = new Date(now).toISOString();

  // The bars: each hour or day (local time), per model; weeks and months from days.
  const fmt = bucket === "hour" ? "%Y-%m-%dT%H" : "%Y-%m-%d";
  const rows = db
    .prepare(`SELECT strftime('${fmt}', at, 'localtime') AS k, model, ${SUMS} FROM replies WHERE at >= ? GROUP BY k, model`)
    .all(fromIso) as Record<string, unknown>[];
  const starts: number[] = [];
  for (let t = from; t <= now; ) {
    starts.push(t);
    const d = new Date(t);
    if (bucket === "hour") d.setHours(d.getHours() + 1);
    else if (bucket === "day") d.setDate(d.getDate() + 1);
    else if (bucket === "week") d.setDate(d.getDate() + 7);
    else d.setMonth(d.getMonth() + 1, 1);
    t = d.getTime();
  }
  const buckets = starts.map((s) => ({ start: new Date(s).toISOString(), byModel: {} as Record<string, UsageTotals> }));
  const indexOf = (key: string): number => {
    const [y, mo, rest] = key.split("-");
    const [d, h] = rest.split("T");
    const t = new Date(Number(y), Number(mo) - 1, Number(d), h ? Number(h) : 0).getTime();
    let i = starts.length - 1;
    while (i > 0 && starts[i] > t) i--;
    return i;
  };
  for (const r of rows) {
    const b = buckets[indexOf(r.k as string)];
    if (!b) continue;
    const name = displayName(r.model as string);
    b.byModel[name] = add(b.byModel[name] ?? totalsOf(undefined), totalsOf(r));
  }

  const total = db
    .prepare(`SELECT ${SUMS}, COUNT(DISTINCT session) AS sessions, SUM(cost IS NULL) AS unpriced FROM replies WHERE at >= ?`)
    .get(fromIso) as Record<string, number>;
  // The period before: as long, just before. Today's is yesterday up to this time of day.
  const prevFrom = range === "all" ? null : new Date(range === "day" ? from - DAY : from - (now - from)).toISOString();
  const prevTo = range === "day" ? new Date(now - DAY).toISOString() : fromIso;
  const prev = prevFrom
    ? (db.prepare(`SELECT ${SUMS} FROM replies WHERE at >= ? AND at < ?`).get(prevFrom, prevTo) as Record<string, unknown>)
    : null;

  const byModel = new Map<string, UsageTotals>();
  for (const r of db.prepare(`SELECT model, ${SUMS} FROM replies WHERE at >= ? GROUP BY model`).all(fromIso) as Record<string, unknown>[]) {
    const name = displayName(r.model as string);
    byModel.set(name, add(byModel.get(name) ?? totalsOf(undefined), totalsOf(r)));
  }

  const byProject = new Map<string, UsageTotals>();
  for (const r of db.prepare(`SELECT cwd, ${SUMS} FROM replies WHERE at >= ? GROUP BY cwd`).all(fromIso) as Record<string, unknown>[]) {
    const path = projectOf((r.cwd as string | null) ?? "");
    byProject.set(path, add(byProject.get(path) ?? totalsOf(undefined), totalsOf(r)));
  }

  const env = claudeEnv();
  const base = env.ANTHROPIC_BASE_URL?.trim();
  const host = base ? hostOf(base) : null;

  return {
    range,
    from: fromIso,
    to: toIso,
    bucket,
    buckets,
    totals: { ...totalsOf(total), sessions: total.sessions ?? 0, unpricedReplies: total.unpriced ?? 0 },
    previous: prev && (prev.replies as number) > 0 ? { cost: totalsOf(prev).cost, tokens: tokensOf(totalsOf(prev)) } : prevFrom ? { cost: 0, tokens: 0 } : null,
    models: [...byModel].map(([model, t]) => ({ model, ...t })).sort((a, b) => b.cost - a.cost || tokensOf(b) - tokensOf(a)),
    projects: [...byProject]
      .map(([path, t]) => ({ ...labelOf(path), path, where: tilde(path), ...t }))
      .sort((a, b) => b.cost - a.cost || tokensOf(b) - tokensOf(a))
      .slice(0, 12),
    since,
    scanning: !firstScanDone,
    gateway: host && host !== "api.anthropic.com" ? { host, portkey: isPortkey(env) } : null,
    pricesAsOf: PRICES_AS_OF,
    unpriced: (db.prepare("SELECT model, COUNT(*) AS replies FROM replies WHERE cost IS NULL GROUP BY model ORDER BY replies DESC").all() as {
      model: string;
      replies: number;
    }[]).map((r) => ({ model: r.model, replies: r.replies })),
    overrides: [...overrides.values()],
    pricedModels: PRICED_MODELS,
  };
}

function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

export function isPortkey(env: Record<string, string>): boolean {
  return /portkey/i.test(env.ANTHROPIC_BASE_URL ?? "") || /^x-portkey-/im.test(env.ANTHROPIC_CUSTOM_HEADERS ?? "");
}

const KUROKO_TASK = new RegExp(`^${escape(join(STATE_DIR, "projects"))}${escape(sep)}([^${escape(sep)}]+)${escape(sep)}tasks${escape(sep)}`);
const KUROKO_OLD_TASK = new RegExp(`^${escape(join(STATE_DIR, "tasks"))}${escape(sep)}`);
const KUROKO_WORKTREE = new RegExp(`^${escape(join(STATE_DIR, "worktrees"))}${escape(sep)}([^${escape(sep)}]+)`);

function escape(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * A Kuroko task's folder counts as its project's; a folder inside a git repo as the
 * repo (a session that cd's into app/src is still that repo); anything else as itself.
 */
function projectOf(cwd: string): string {
  const task = cwd.match(KUROKO_TASK);
  if (task) return join(STATE_DIR, "projects", task[1]);
  if (KUROKO_OLD_TASK.test(cwd)) return join(STATE_DIR, "tasks");
  const wt = cwd.match(KUROKO_WORKTREE);
  if (wt) return join(STATE_DIR, "worktrees", wt[1]);
  return cwd ? repoOf(cwd) : cwd;
}

const repos = new Map<string, string>();

/** The nearest folder up from `dir` with a .git (not above home); `dir` without one. */
function repoOf(dir: string): string {
  let root = repos.get(dir);
  if (root !== undefined) return root;
  root = dir;
  for (let d = dir; d !== homedir() && d.startsWith(homedir() + sep); d = dirname(d)) {
    if (existsSync(join(d, ".git"))) {
      root = d;
      break;
    }
  }
  repos.set(dir, root);
  return root;
}

/** "~/projects/kuroko" for a folder in home. */
function tilde(path: string): string {
  const home = homedir();
  return path === home ? "~" : path.startsWith(home + sep) ? `~${path.slice(home.length)}` : path;
}

function labelOf(path: string): { label: string; kuroko: boolean } {
  if (!path) return { label: "Unknown folder", kuroko: false };
  if (path.startsWith(join(STATE_DIR, "projects") + sep)) return { label: basename(path), kuroko: true };
  if (path === join(STATE_DIR, "tasks")) return { label: "Tasks (older)", kuroko: true };
  if (path.startsWith(join(STATE_DIR, "worktrees") + sep)) return { label: basename(path), kuroko: true };
  if (path === homedir()) return { label: "~ (home folder)", kuroko: false };
  if (path.startsWith(join(STATE_DIR) + sep) || path.startsWith("/private/tmp/") || path.startsWith("/tmp/") || path.startsWith("/private/var/folders/"))
    return { label: `${basename(path)} (temporary)`, kuroko: false };
  return { label: basename(path), kuroko: false };
}

// ── Portkey's own figures ───────────────────────────────────────────────────

/** The range's start, as stats() works it out (for Portkey's query). */
function rangeStart(range: UsageRange): number {
  const now = Date.now();
  if (range === "day") return startOfDay(now);
  if (range === "week") return startOfDay(now) - 6 * DAY;
  if (range === "month") return startOfDay(now) - 29 * DAY;
  if (range === "quarter") return startOfDay(now) - 89 * DAY;
  const since = (db.prepare("SELECT MIN(at) AS at FROM replies").get() as { at: string | null }).at;
  return startOfDay(since ? Date.parse(since) : now);
}

/**
 * What Portkey says was spent in the range (its analytics API, cost in cents), with
 * the key Claude Code uses. A workspace key sees its workspace: everyone's use of it,
 * not only this Mac's. Throws Portkey's answer when the key may not read analytics.
 */
export async function portkeySpend(range: UsageRange): Promise<PortkeySpend> {
  const env = claudeEnv();
  if (!isPortkey(env)) throw new Error("Claude Code isn't using Portkey.");
  const headers = parseHeaders(env.ANTHROPIC_CUSTOM_HEADERS);
  const keyHeader = Object.keys(headers).find((h) => h.toLowerCase() === "x-portkey-api-key");
  const key = keyHeader ? headers[keyHeader] : env.ANTHROPIC_AUTH_TOKEN || env.ANTHROPIC_API_KEY;
  if (!key) throw new Error("No Portkey key found in Claude Code's settings.");
  // Analytics live on Portkey's control plane (api.portkey.ai), even for a company that
  // runs its own gateway: that gateway only forwards requests to a model provider (it
  // answers "Passthrough target requires a provider"). A gateway with its own control
  // plane is the fallback.
  const base = env.ANTHROPIC_BASE_URL ?? "";
  const cloud = "https://api.portkey.ai/v1";
  const apis = /(^|\.)portkey\.ai$/i.test(hostOf(base)) || !base ? [cloud] : [cloud, `${new URL(base).origin}/v1`];
  const q = new URLSearchParams({
    time_of_generation_min: localIso(rangeStart(range)),
    time_of_generation_max: localIso(Date.now()),
  });
  let api = cloud;
  const get = (path: string, extra?: URLSearchParams) =>
    fetchJson(`${api}/analytics/graphs/${path}?${q}${extra ? `&${extra}` : ""}`, { "x-portkey-api-key": key }, env) as Promise<{ summary?: { total?: number } }>;
  let scope = "your Portkey workspace";
  let read = (path: string) => get(path);
  let firstError: unknown = null;
  for (const a of apis) {
    api = a;
    try {
      try {
        await read("cost");
      } catch (err) {
        // An organisation (admin) key must say which workspaces: all of them.
        if (!/workspace/i.test(String(err))) throw err;
        scope = "every workspace in your Portkey organisation";
        read = (path: string) => get(path, new URLSearchParams({ include_all_workspaces: "true" }));
        await read("cost");
      }
      firstError = null;
      break;
    } catch (err) {
      // Portkey's own answer says more than a gateway's: keep the first.
      firstError ??= err;
    }
  }
  if (firstError) throw firstError;
  const [cost, tokens, requests] = await Promise.all([read("cost"), read("tokens"), read("requests")]);
  const total = (r: { summary?: { total?: number } }) => (typeof r.summary?.total === "number" ? r.summary.total : Number(r.summary?.total) || 0);
  return { cost: total(cost) / 100, tokens: total(tokens), requests: total(requests), scope };
}

/** An ISO time with this Mac's offset (Portkey wants one), e.g. 2026-12-05T14:20:31+11:00. */
function localIso(t: number): string {
  const d = new Date(t);
  const off = -d.getTimezoneOffset();
  const pad = (n: number) => String(Math.floor(Math.abs(n))).padStart(2, "0");
  const local = new Date(t + off * 60_000).toISOString().slice(0, 19);
  return `${local}${off >= 0 ? "+" : "-"}${pad(off / 60)}:${pad(off % 60)}`;
}
