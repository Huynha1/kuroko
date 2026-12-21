// The models a gateway offers (Portkey on the work Mac), for Settings → Models.
// Claude Code itself only lists its aliases (Default, Opus, Sonnet, Haiku), each
// mapped to one gateway model; the gateway may have more. Its address and key are
// wherever Claude Code finds them: the "env" of ~/.claude/settings.json, else the
// environment. Kuroko keeps no copy of the key.
//
// The request runs in a short-lived Node process with that same env, so a work
// certificate (NODE_EXTRA_CA_CERTS, read only as Node starts) applies as it does
// for Claude Code. It also trusts the certificates macOS trusts (--use-system-ca):
// a work network that inspects HTTPS signs it with a certificate the company adds
// to the Mac's keychain, which Node otherwise doesn't read.

import { execFile, execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { homedir, userInfo } from "node:os";
import { join } from "node:path";
import type { GatewayModels } from "./protocol.ts";
import { loadProfiles, profileForBaseUrl } from "./gatewayProfiles.ts";

const CLAUDE_DIR = process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), ".claude");

/**
 * Settings an organisation puts on this Mac for Claude Code, which win over the user's own:
 * managed-settings.json, then an MDM profile IT pushes (a plist; the per-user copy if there is
 * one, else the machine's). Claude Code applies them in that order over ~/.claude/settings.json.
 */
const MANAGED_SETTINGS = "/Library/Application Support/ClaudeCode/managed-settings.json";
const MDM_PLIST = "com.anthropic.claudecode.plist";

type SettingsFile = { env?: Record<string, unknown>; autoCompactWindow?: unknown };

function readJson(file: string): SettingsFile | null {
  try {
    return JSON.parse(readFileSync(file, "utf8")) as SettingsFile;
  } catch {
    return null; // no such file, or not JSON
  }
}

/** The MDM profile's settings, read as JSON through plutil (null: none, or unreadable). */
function readMdm(): SettingsFile | null {
  const dir = "/Library/Managed Preferences";
  let user = "";
  try {
    user = userInfo().username;
  } catch {
    // no user name: the machine's profile only
  }
  for (const file of [user && join(dir, user, MDM_PLIST), join(dir, MDM_PLIST)]) {
    // There, but unreadable: treated as no profile.
    if (file && existsSync(file)) return readPlist(file);
  }
  return null;
}

/** A plist's contents as JSON (null: unreadable). */
export function readPlist(file: string): SettingsFile | null {
  try {
    return JSON.parse(execFileSync("/usr/bin/plutil", ["-convert", "json", "-o", "-", file], { encoding: "utf8", timeout: 3000, stdio: ["ignore", "pipe", "ignore"] })) as SettingsFile;
  } catch {
    return null;
  }
}

/** Read at most every 30s (every chat and title reads the env). */
let managedCache: { at: number; files: SettingsFile[] } | null = null;
function managedFiles(): SettingsFile[] {
  if (managedCache && Date.now() - managedCache.at < 30_000) return managedCache.files;
  const files = [readJson(MANAGED_SETTINGS), readMdm()].filter((f): f is SettingsFile => !!f);
  managedCache = { at: Date.now(), files };
  return files;
}

const strings = (env: Record<string, unknown> | undefined) =>
  Object.entries(env ?? {}).filter((e): e is [string, string] => typeof e[1] === "string");

/** Claude Code's env: this process's, then ~/.claude/settings.json's "env", then the organisation's over both. */
export function claudeEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (typeof v === "string") env[k] = v;
  for (const [k, v] of strings(readJson(join(CLAUDE_DIR, "settings.json"))?.env)) env[k] = v;
  for (const f of managedFiles()) for (const [k, v] of strings(f.env)) env[k] = v;
  return env;
}

/** What the organisation sets: which env settings, and its auto-compact window, if any. */
export function managedSettings(): { keys: string[]; autoCompactWindow: number | null } {
  const keys = new Set<string>();
  let autoCompactWindow: number | null = null;
  for (const f of managedFiles()) {
    for (const [k] of strings(f.env)) keys.add(k);
    if (typeof f.autoCompactWindow === "number") autoCompactWindow = f.autoCompactWindow;
  }
  return { keys: [...keys], autoCompactWindow };
}

/** An alias ("sonnet", "opus[1m]") in ANTHROPIC_MODEL as the model its ANTHROPIC_DEFAULT_<NAME>_MODEL names. */
export function resolveModelAlias(value: string, env: Record<string, string>): { id: string; alias: string | null } {
  const m = /^(opus|sonnet|haiku|fable|mythos)(\[1m\])?$/i.exec(value.trim());
  const target = m && env[`ANTHROPIC_DEFAULT_${m[1].toUpperCase()}_MODEL`]?.trim();
  return target ? { id: target, alias: value.trim() } : { id: value, alias: null };
}

/** "Name: value" lines (ANTHROPIC_CUSTOM_HEADERS) as headers. */
export function parseHeaders(raw: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of (raw ?? "").split(/\r?\n/)) {
    const i = line.indexOf(":");
    if (i > 0) out[line.slice(0, i).trim()] = line.slice(i + 1).trim();
  }
  return out;
}

// Run as `node -e`: fetches the URL and prints {status, body} as JSON (or the error). The
// headers (a key among them) come in the environment, not the command line, which any
// process on the Mac can read.
const FETCH = `
const [url, ms] = [process.argv[1], Number(process.argv[2])];
const headers = JSON.parse(process.env.KUROKO_FETCH_HEADERS || "{}");
const method = process.env.KUROKO_FETCH_METHOD || "GET";
const body = process.env.KUROKO_FETCH_BODY;
fetch(url, { method, headers, body: body || undefined, signal: AbortSignal.timeout(ms) })
  .then(async (r) => process.stdout.write(JSON.stringify({ status: r.status, body: await r.text(), headers: Object.fromEntries(r.headers) })))
  .catch((e) => { process.stderr.write(String(e && e.cause ? e.message + " (" + e.cause.message + ")" : e && e.message || e)); process.exit(1); });
`;

/**
 * A GET in a short-lived Node with Claude Code's env, trusting the Mac's certificates (a
 * work network that re-signs HTTPS). Resolves with the HTTP status and body; rejects on a
 * network or certificate error (with what would fix it).
 */
export function gatewayGet(url: string, headers: Record<string, string>, env: Record<string, string>, timeoutMs = 15_000): Promise<{ status: number; body: string }> {
  return gatewayFetch(url, "GET", headers, undefined, env, timeoutMs);
}

/** gatewayGet, for any method, with a body (sent in the environment too). */
export function gatewayFetch(
  url: string,
  method: string,
  headers: Record<string, string>,
  body: string | undefined,
  env: Record<string, string>,
  timeoutMs = 15_000,
): Promise<{ status: number; body: string; headers?: Record<string, string> }> {
  const fetchEnv: Record<string, string> = { ...env, NODE_USE_SYSTEM_CA: "1", KUROKO_FETCH_HEADERS: JSON.stringify(headers), KUROKO_FETCH_METHOD: method };
  if (body !== undefined) fetchEnv.KUROKO_FETCH_BODY = body;
  return new Promise((resolve, reject) =>
    execFile(
      process.execPath,
      [...SYSTEM_CA, "-e", FETCH, url, String(timeoutMs)],
      { env: fetchEnv, timeout: timeoutMs + 5_000, maxBuffer: 8 << 20 },
      (err, stdout, stderr) => {
        if (err) return reject(new Error(certHint(stderr.trim() || err.message, env)));
        try {
          resolve(JSON.parse(stdout) as { status: number; body: string; headers?: Record<string, string> });
        } catch {
          reject(new Error("No answer"));
        }
      },
    ),
  );
}

/** Node 22.15+ (and 23.8+) can trust the system's certificates; older ones don't know the flag. */
const SYSTEM_CA = (() => {
  const [major, minor] = process.versions.node.split(".").map(Number);
  return major > 23 || (major === 23 && minor >= 8) || (major === 22 && minor >= 15) ? ["--use-system-ca"] : [];
})();

/** A certificate error, with what would fix it on this Mac. */
function certHint(message: string, env: Record<string, string>): string {
  if (!/certificate|UNABLE_TO_VERIFY|SELF_SIGNED/i.test(message)) return message;
  if (!SYSTEM_CA.length)
    return `${message}. This network checks HTTPS with its own certificate, and Node ${process.versions.node} can't read the Mac's certificates: Node 22.15 or later can, or set NODE_EXTRA_CA_CERTS in Claude Code's settings to the certificate's file.`;
  if (!env.NODE_EXTRA_CA_CERTS)
    return `${message}. This network checks HTTPS with a certificate the Mac doesn't trust either: set NODE_EXTRA_CA_CERTS in Claude Code's settings to the certificate's file.`;
  return message;
}

/**
 * The models Claude Code's settings map its own entries to (ANTHROPIC_DEFAULT_OPUS_MODEL
 * → "opus"…). Those entries already are these models, so the list doesn't offer them again.
 */
function mappedModels(env: Record<string, string>): { id: string; name: string | null; alias: string }[] {
  const keys: [string, string][] = [
    ["ANTHROPIC_MODEL", "default"],
    ["ANTHROPIC_DEFAULT_OPUS_MODEL", "opus"],
    ["ANTHROPIC_DEFAULT_SONNET_MODEL", "sonnet"],
    ["ANTHROPIC_DEFAULT_HAIKU_MODEL", "haiku"],
    ["ANTHROPIC_SMALL_FAST_MODEL", "haiku"],
  ];
  const out: { id: string; name: string | null; alias: string }[] = [];
  for (const [key, alias] of keys) {
    const id = env[key]?.trim();
    if (id && !out.some((m) => m.id === id)) out.push({ id, name: null, alias });
  }
  return out;
}

export async function gatewayModels(): Promise<GatewayModels> {
  const env = claudeEnv();
  const managed = managedSettings();
  const base = env.ANTHROPIC_BASE_URL?.trim();
  if (!base) return { gateway: null, models: [], mapping: {}, managed: managed.keys, managedCompactWindow: managed.autoCompactWindow };
  // Every model setting there is: ANTHROPIC_MODEL, ANTHROPIC_SMALL_FAST_MODEL, ANTHROPIC_DEFAULT_<NAME>_MODEL.
  const mapping: Record<string, string> = Object.fromEntries(
    Object.entries(env).filter(([k, v]) => /^ANTHROPIC_(MODEL|SMALL_FAST_MODEL|DEFAULT_[A-Z0-9]+_MODEL)$/.test(k) && v.trim()).map(([k, v]) => [k, v.trim()]),
  );
  // ANTHROPIC_MODEL=sonnet is the short name: Default runs what Sonnet's setting names.
  const aliases: Record<string, string> = {};
  if (mapping.ANTHROPIC_MODEL) {
    const r = resolveModelAlias(mapping.ANTHROPIC_MODEL, env);
    if (r.alias) {
      aliases.ANTHROPIC_MODEL = r.alias;
      mapping.ANTHROPIC_MODEL = r.id;
    }
  }
  const mapped = mappedModels({ ...env, ...mapping });
  const extra = { aliases, managed: managed.keys, managedCompactWindow: managed.autoCompactWindow };
  const key = env.ANTHROPIC_AUTH_TOKEN || env.ANTHROPIC_API_KEY;
  // Portkey's routing headers (which provider, config or virtual key) would send the
  // request on to that provider, and Bedrock has no model list (it answers 500).
  // Without them Portkey lists the models in its own catalog.
  const routing = /^x-portkey-(provider|config|virtual-key)$/i;
  const headers: Record<string, string> = Object.fromEntries(
    Object.entries(parseHeaders(env.ANTHROPIC_CUSTOM_HEADERS)).filter(([h]) => !routing.test(h)),
  );
  headers["anthropic-version"] = "2023-06-01";
  if (key) {
    headers.authorization = `Bearer ${key}`;
    headers["x-api-key"] = key;
    // Portkey's own header, in case the gateway wants it rather than the bearer.
    if (/portkey/i.test(base) && !Object.keys(headers).some((h) => h.toLowerCase() === "x-portkey-api-key")) headers["x-portkey-api-key"] = key;
  }
  const url = `${base.replace(/\/+$/, "").replace(/\/v1$/, "")}/v1/models`;
  const host = (() => {
    try {
      return new URL(base).host;
    } catch {
      return base;
    }
  })();

  let body: string;
  try {
    const r = await gatewayGet(url, headers, env);
    if (r.status < 200 || r.status >= 300) throw new Error(`The gateway answered ${r.status}: ${r.body.slice(0, 200)}`);
    body = r.body;
  } catch (err) {
    // The gateway won't list its models: offer the ones the settings name, and those its entry
    // in gateways.json lists (written by hand for a gateway like this).
    const listed = (profileForBaseUrl(base, loadProfiles())?.models ?? [])
      .filter((id) => !mapped.some((m) => m.id === id))
      .map((id) => ({ id, name: null }));
    const known = [...mapped, ...listed];
    if (known.length) return { gateway: host, models: known, mapping, ...extra, error: err instanceof Error ? err.message : String(err) };
    throw err;
  }
  let json: unknown;
  try {
    json = JSON.parse(body);
  } catch {
    throw new Error("The gateway's model list wasn't JSON.");
  }
  // Anthropic's shape ({data: [{id, display_name}]}) or OpenAI's ({data: [{id}]}).
  const data = (json as { data?: unknown }).data;
  const list = Array.isArray(data) ? data : Array.isArray(json) ? json : [];
  const models = list
    .map((m) => {
      const o = m as { id?: unknown; slug?: unknown; display_name?: unknown; name?: unknown };
      const id = typeof o.id === "string" ? o.id : typeof o.slug === "string" ? o.slug : null;
      const name = typeof o.display_name === "string" ? o.display_name : typeof o.name === "string" ? o.name : null;
      return id ? { id, name: name && name !== id ? name : null } : null;
    })
    .filter((m): m is { id: string; name: string | null } => !!m);
  // Plus any the settings name that the gateway didn't list.
  return { gateway: host, models: [...models, ...mapped.filter((m) => !models.some((x) => x.id === m.id))], mapping, ...extra };
}
