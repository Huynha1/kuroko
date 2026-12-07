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

import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { GatewayModels } from "./protocol.ts";

const CLAUDE_DIR = process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), ".claude");

/** Claude Code's env: the settings file's "env" over this process's environment. */
export function claudeEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (typeof v === "string") env[k] = v;
  try {
    const s = JSON.parse(readFileSync(join(CLAUDE_DIR, "settings.json"), "utf8")) as { env?: Record<string, unknown> };
    for (const [k, v] of Object.entries(s.env ?? {})) if (typeof v === "string") env[k] = v;
  } catch {
    // no settings file: the environment alone
  }
  return env;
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

// Run as `node -e`: fetches the list and prints it as JSON (or the error).
const FETCH = `
const [url, headers] = [process.argv[1], JSON.parse(process.argv[2])];
fetch(url, { headers, signal: AbortSignal.timeout(15000) })
  .then(async (r) => {
    const body = await r.text();
    if (!r.ok) throw new Error("The gateway answered " + r.status + ": " + body.slice(0, 200));
    process.stdout.write(body);
  })
  .catch((e) => { process.stderr.write(String(e && e.cause ? e.message + " (" + e.cause.message + ")" : e && e.message || e)); process.exit(1); });
`;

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

/**
 * GETs JSON with Claude Code's env (its work certificate applies), in a short-lived Node
 * process as the model list is; throws the server's answer when it isn't OK.
 */
export async function fetchJson(url: string, headers: Record<string, string>, env = claudeEnv()): Promise<unknown> {
  // A proxy set in the shell's startup files (.zshrc) isn't in Kuroko's own environment:
  // it starts from the Dock, not a terminal. Claude Code started from a terminal has it.
  if (!proxyOf(env)) env = { ...(await shellProxy()), ...env };
  const body = proxyOf(env) ? await viaCurl(url, headers, env) : await viaNode(url, headers, env);
  try {
    return JSON.parse(body);
  } catch {
    throw new Error("The answer wasn't JSON.");
  }
}

function viaNode(url: string, headers: Record<string, string>, env: Record<string, string>): Promise<string> {
  return new Promise<string>((resolve, reject) =>
    execFile(process.execPath, [...SYSTEM_CA, "-e", FETCH, url, JSON.stringify(headers)], { env, timeout: 20_000, maxBuffer: 8 << 20 }, (err, stdout, stderr) =>
      err ? reject(new Error(certHint(stderr.trim() || err.message, env))) : resolve(stdout),
    ),
  );
}

const PROXY_VARS = ["HTTPS_PROXY", "https_proxy", "ALL_PROXY", "all_proxy", "NO_PROXY", "no_proxy"];
let shellProxyRead: Promise<Record<string, string>> | null = null;

/**
 * The proxy settings the user's login shell sets up, read once (an interactive login
 * shell, as the app reads its PATH). {} when there are none or the shell is too slow.
 */
function shellProxy(): Promise<Record<string, string>> {
  shellProxyRead ??= new Promise((resolve) => {
    const mark = "__KUROKO_PROXY__";
    const lines = PROXY_VARS.map((v) => `printf '%s=%s\\n' ${v} "$${v}"`).join("; ");
    execFile(process.env.SHELL || "/bin/zsh", ["-ilc", `printf '${mark}'; ${lines}; printf '${mark}'`], { timeout: 20_000 }, (_err, stdout) => {
      const body = String(stdout ?? "").split(mark)[1] ?? "";
      const out: Record<string, string> = {};
      for (const line of body.split("\n")) {
        const i = line.indexOf("=");
        if (i > 0 && line.slice(i + 1).trim()) out[line.slice(0, i)] = line.slice(i + 1).trim();
      }
      resolve(out);
    });
  });
  return shellProxyRead;
}

/** The proxy Claude Code would use (a work network's, e.g. http://localhost:3128), if any. */
function proxyOf(env: Record<string, string>): string | undefined {
  return env.HTTPS_PROXY || env.https_proxy || env.ALL_PROXY || env.all_proxy || undefined;
}

/**
 * Node's fetch ignores HTTPS_PROXY, and a work network may only let traffic out through
 * its proxy. curl uses it (and NO_PROXY), as Claude Code does. The headers (the key)
 * go in on stdin, not the command line, where other processes could read them.
 */
function viaCurl(url: string, headers: Record<string, string>, env: Record<string, string>): Promise<string> {
  const quote = (v: string) => `"${v.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
  const config = Object.entries(headers)
    .map(([k, v]) => `header = ${quote(`${k}: ${v}`)}`)
    .join("\n");
  return new Promise<string>((resolve, reject) => {
    const child = execFile(
      "/usr/bin/curl",
      ["-sS", "--max-time", "15", "--config", "-", "-w", "\n%{http_code}", url],
      { env, timeout: 20_000, maxBuffer: 8 << 20 },
      (err, stdout, stderr) => {
        if (err) return reject(new Error(certHint(stderr.trim() || err.message, env)));
        const nl = stdout.lastIndexOf("\n");
        const status = Number(stdout.slice(nl + 1));
        const body = stdout.slice(0, nl);
        if (status >= 200 && status < 300) resolve(body);
        else reject(new Error(`The gateway answered ${status}: ${body.slice(0, 200)}`));
      },
    );
    child.stdin?.end(config + "\n");
  });
}

export async function gatewayModels(): Promise<GatewayModels> {
  const env = claudeEnv();
  const base = env.ANTHROPIC_BASE_URL?.trim();
  if (!base) return { gateway: null, models: [], mapping: {} };
  const mapped = mappedModels(env);
  // Every model setting there is: ANTHROPIC_MODEL, ANTHROPIC_SMALL_FAST_MODEL, ANTHROPIC_DEFAULT_<NAME>_MODEL.
  const mapping = Object.fromEntries(
    Object.entries(env).filter(([k, v]) => /^ANTHROPIC_(MODEL|SMALL_FAST_MODEL|DEFAULT_[A-Z0-9]+_MODEL)$/.test(k) && v.trim()).map(([k, v]) => [k, v.trim()]),
  );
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
    body = await new Promise<string>((resolve, reject) =>
    execFile(process.execPath, [...SYSTEM_CA, "-e", FETCH, url, JSON.stringify(headers)], { env, timeout: 20_000, maxBuffer: 8 << 20 }, (err, stdout, stderr) =>
      err ? reject(new Error(stderr.trim() || err.message)) : resolve(stdout),
    ),
    );
  } catch (err) {
    // The gateway won't list its models: still offer the ones the settings name.
    if (mapped.length) return { gateway: host, models: mapped, mapping, error: err instanceof Error ? err.message : String(err) };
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
  return { gateway: host, models: [...models, ...mapped.filter((m) => !models.some((x) => x.id === m.id))], mapping };
}
