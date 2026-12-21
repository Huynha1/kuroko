// Signing in to Jira with your Atlassian account, through Atlassian's own MCP server (the
// Rovo MCP server), instead of an API token: a browser page asks you to approve Kuroko, as it
// does for other AI tools. jira.ts then reads and changes tickets through the server's tools.
//
// - Sign-in is OAuth 2.1 with PKCE: Kuroko registers itself with the server (dynamic client
//   registration), opens the approval page in your browser, and takes the answer on a
//   one-off page on this Mac (http://localhost:<port>/callback) that closes once it's used.
// - The tokens are kept in the Keychain (service "kuroko-jira-atlassian", in pieces), written
//   through `security -i`'s stdin, and only ever sent to Atlassian's sign-in server and MCP server.
// - Requests go through gatewayFetch, so a work network that inspects HTTPS works.
// - Never logged: tokens, the sign-in link, ticket text. Tool and parameter names are, to
//   find out what the server expects if it changes.

import { createServer, type Server } from "node:http";
import { execFile } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { claudeEnv, gatewayFetch } from "./gateway.ts";
import { theKeychain } from "./portkeyGateways.ts";

/** Every tool listed (not only the few the server shows agents first). */
export const MCP_URL = "https://mcp.atlassian.com/v2/mcp?tools=all";
const ORIGIN = "https://mcp.atlassian.com";
const SERVICE = "kuroko-jira-atlassian";
const TIMEOUT_MS = 30_000;
const SIGN_IN_MS = 5 * 60_000;
const PROTOCOL = "2025-06-18";

type Fetch = typeof gatewayFetch;
let testFetch: Fetch | null = null;
const doFetch: Fetch = (...a) => (testFetch ?? gatewayFetch)(...a);
export function useForTests(opts: { fetch?: Fetch }) {
  if (opts.fetch) testFetch = opts.fetch;
}

interface Saved {
  clientId: string;
  clientSecret?: string;
  tokenEndpoint: string;
  resource: string;
  access: string;
  refresh: string | null;
  expiresAt: number;
}

// `security -i` reads a command line of at most about 4,096 characters, and the tokens are
// longer: so they're kept in pieces, SERVICE holding "pieces:N" and SERVICE-1…N the text.
const PIECE = 3000;
const MAX_PIECES = 20;

async function readPieces(): Promise<string | null> {
  const k = theKeychain();
  const head = await k.get(SERVICE);
  const n = head ? /^pieces:(\d+)$/.exec(head) : null;
  if (!n) return head; // kept whole (before pieces), or nothing
  let out = "";
  for (let i = 1; i <= Number(n[1]); i++) {
    const part = await k.get(`${SERVICE}-${i}`);
    if (!part) return null;
    out += part;
  }
  return out;
}

async function writePieces(text: string): Promise<void> {
  const k = theKeychain();
  const parts = text.match(new RegExp(`.{1,${PIECE}}`, "g")) ?? [];
  if (parts.length > MAX_PIECES) throw new Error("Atlassian's sign-in is too large to keep in the Keychain.");
  for (let i = 0; i < parts.length; i++) await k.set(`${SERVICE}-${i + 1}`, parts[i]);
  await k.set(SERVICE, `pieces:${parts.length}`);
  for (let i = parts.length + 1; i <= MAX_PIECES; i++) if (!(await k.get(`${SERVICE}-${i}`))) break; else await k.remove(`${SERVICE}-${i}`);
}

async function removePieces(): Promise<void> {
  const k = theKeychain();
  await k.remove(SERVICE);
  for (let i = 1; i <= MAX_PIECES; i++) if (!(await k.get(`${SERVICE}-${i}`))) break; else await k.remove(`${SERVICE}-${i}`);
}

async function readSaved(): Promise<Saved | null> {
  const raw = await readPieces();
  if (!raw) return null;
  try {
    const s = JSON.parse(Buffer.from(raw, "base64").toString("utf8")) as Saved;
    return s.access && s.clientId && s.tokenEndpoint ? s : null;
  } catch {
    return null;
  }
}

// Base64: one plain line for the Keychain, whatever the tokens hold.
const writeSaved = (s: Saved) => writePieces(Buffer.from(JSON.stringify(s)).toString("base64"));

export async function hasTokens(): Promise<boolean> {
  return !!(await readSaved());
}

export async function forget(): Promise<void> {
  cancelSignIn();
  session = null;
  tools = null;
  await removePieces();
}

// ── Sign-in ─────────────────────────────────────────────────────────────────────────────────

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const str = (v: unknown): string | null => (typeof v === "string" && v ? v : null);
const b64url = (b: Buffer) => b.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

async function getJson(url: string): Promise<Record<string, unknown> | null> {
  try {
    const r = await doFetch(url, "GET", { accept: "application/json" }, undefined, claudeEnv(), TIMEOUT_MS);
    return r.status >= 200 && r.status < 300 && r.body ? obj(JSON.parse(r.body)) : null;
  } catch {
    return null;
  }
}

/** Where to sign in: the server says (RFC 9728), or its own address is the sign-in server. */
async function discover(): Promise<{ resource: string; authorize: string; token: string; register: string | null }> {
  const path = new URL(MCP_URL).pathname;
  const pr = (await getJson(`${ORIGIN}/.well-known/oauth-protected-resource${path}`)) ?? (await getJson(`${ORIGIN}/.well-known/oauth-protected-resource`));
  const resource = str(pr?.resource) ?? `${ORIGIN}${path}`;
  const issuer = (Array.isArray(pr?.authorization_servers) ? str(pr.authorization_servers[0]) : null) ?? ORIGIN;
  const base = issuer.replace(/\/+$/, "");
  const iss = new URL(base);
  const meta =
    (await getJson(`${iss.origin}/.well-known/oauth-authorization-server${iss.pathname === "/" ? "" : iss.pathname}`)) ??
    (await getJson(`${base}/.well-known/oauth-authorization-server`)) ??
    (await getJson(`${base}/.well-known/openid-configuration`));
  const authorize = str(meta?.authorization_endpoint);
  const token = str(meta?.token_endpoint);
  if (!authorize || !token) throw new Error("Couldn't find Atlassian's sign-in page. Check you're online, then try again.");
  for (const u of [authorize, token]) if (!u.startsWith("https://")) throw new Error("Atlassian's sign-in page isn't on https, so Kuroko won't use it.");
  return { resource, authorize, token, register: str(meta?.registration_endpoint) };
}

async function postForm(url: string, form: Record<string, string>): Promise<Record<string, unknown>> {
  const r = await doFetch(url, "POST", { "content-type": "application/x-www-form-urlencoded", accept: "application/json" }, new URLSearchParams(form).toString(), claudeEnv(), TIMEOUT_MS);
  let body: Record<string, unknown> = {};
  try {
    body = obj(JSON.parse(r.body));
  } catch {}
  if (r.status < 200 || r.status >= 300) {
    // The error code only (never the body as a whole: it could echo a token).
    const code = str(body.error);
    throw new Error(`Atlassian refused the sign-in${code ? ` (${code.slice(0, 60)})` : ` (${r.status})`}. Try again.`);
  }
  return body;
}

function savedFrom(t: Record<string, unknown>, base: Omit<Saved, "access" | "refresh" | "expiresAt">, oldRefresh: string | null): Saved {
  const access = str(t.access_token);
  if (!access) throw new Error("Atlassian didn't send a sign-in token. Try again.");
  const secs = typeof t.expires_in === "number" ? t.expires_in : 3600;
  return { ...base, access, refresh: str(t.refresh_token) ?? oldRefresh, expiresAt: Date.now() + secs * 1000 };
}

let pending: { cancel: () => void } | null = null;

export function cancelSignIn() {
  pending?.cancel();
  pending = null;
}

const DONE_PAGE = (ok: boolean, text: string) =>
  `<!doctype html><meta charset="utf-8"><title>Kuroko</title><body style="font:15px -apple-system,system-ui;background:#18181b;color:#e4e4e7;display:grid;place-items:center;height:90vh"><div style="text-align:center"><p style="font-size:18px">${ok ? "Signed in to Jira" : "Not signed in"}</p><p style="color:#a1a1aa">${text}</p></div>`;

/** A one-off page on this Mac for the sign-in's answer, on 127.0.0.1 and ::1 (localhost can be either). */
function listen(onHit: (url: URL, reply: (ok: boolean, text: string) => void) => void): Promise<{ port: number; close: () => void }> {
  const servers: Server[] = [];
  const handler = (req: import("node:http").IncomingMessage, res: import("node:http").ServerResponse) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    if (url.pathname !== "/callback") {
      res.writeHead(404).end();
      return;
    }
    onHit(url, (ok, text) => res.writeHead(ok ? 200 : 400, { "content-type": "text/html; charset=utf-8" }).end(DONE_PAGE(ok, text)));
  };
  return new Promise((resolve, reject) => {
    const first = createServer(handler);
    servers.push(first);
    first.once("error", () => reject(new Error("Couldn't open the page the sign-in comes back to.")));
    first.listen(0, "127.0.0.1", () => {
      const port = (first.address() as { port: number }).port;
      const second = createServer(handler);
      second.once("error", () => {}); // no IPv6 here: 127.0.0.1 is enough
      second.listen(port, "::1");
      servers.push(second);
      resolve({ port, close: () => servers.forEach((s) => s.close()) });
    });
  });
}

/**
 * Opens Atlassian's approval page in your browser and waits (up to 5 minutes) for you to
 * approve Kuroko there; the tokens are then kept in the Keychain.
 */
export async function signIn(): Promise<void> {
  cancelSignIn();
  const d = await discover();
  if (!d.register) throw new Error("Atlassian's sign-in server doesn't let apps register themselves, so Kuroko can't sign in this way. Use an API token instead.");
  const verifier = b64url(randomBytes(32));
  const state = b64url(randomBytes(16));
  let finish: (v: { code: string } | Error) => void = () => {};
  const answer = new Promise<{ code: string } | Error>((r) => (finish = r));
  const server = await listen((url, reply) => {
    if (url.searchParams.get("state") !== state) return reply(false, "This sign-in page is out of date. Start again from Kuroko.");
    const code = url.searchParams.get("code");
    const error = url.searchParams.get("error");
    if (code) {
      reply(true, "You can close this tab and go back to Kuroko.");
      finish({ code });
    } else {
      reply(false, error === "access_denied" ? "You declined. You can close this tab." : "Atlassian didn't approve it. You can close this tab and try again in Kuroko.");
      finish(new Error(error === "access_denied" ? "You declined the sign-in." : `Atlassian didn't approve the sign-in${error ? ` (${error.slice(0, 60)})` : ""}.`));
    }
  });
  const timer = setTimeout(() => finish(new Error("The sign-in timed out. Try again.")), SIGN_IN_MS);
  pending = { cancel: () => finish(new Error("Sign-in cancelled.")) };
  try {
    const redirect = `http://localhost:${server.port}/callback`;
    const reg = await doFetch(
      d.register,
      "POST",
      { "content-type": "application/json", accept: "application/json" },
      JSON.stringify({ client_name: "Kuroko", redirect_uris: [redirect], grant_types: ["authorization_code", "refresh_token"], response_types: ["code"], token_endpoint_auth_method: "none" }),
      claudeEnv(),
      TIMEOUT_MS,
    );
    let client: Record<string, unknown> = {};
    try {
      client = obj(JSON.parse(reg.body));
    } catch {}
    const clientId = str(client.client_id);
    if (reg.status < 200 || reg.status >= 300 || !clientId)
      throw new Error(`Atlassian didn't let Kuroko register for sign-in (${reg.status}). Your company may only allow approved apps: ask your Atlassian admin, or use an API token instead.`);
    const clientSecret = str(client.client_secret) ?? undefined;
    const q = new URLSearchParams({
      response_type: "code",
      client_id: clientId,
      redirect_uri: redirect,
      code_challenge: b64url(createHash("sha256").update(verifier).digest()),
      code_challenge_method: "S256",
      state,
      resource: d.resource,
    });
    const page = `${d.authorize}${d.authorize.includes("?") ? "&" : "?"}${q}`;
    // Opened in your default browser, where you're already signed in to Atlassian.
    execFile("open", [page], () => {});
    const got = await answer;
    if (got instanceof Error) throw got;
    const t = await postForm(d.token, {
      grant_type: "authorization_code",
      code: got.code,
      redirect_uri: redirect,
      client_id: clientId,
      code_verifier: verifier,
      resource: d.resource,
      ...(clientSecret ? { client_secret: clientSecret } : {}),
    });
    await writeSaved(savedFrom(t, { clientId, clientSecret, tokenEndpoint: d.token, resource: d.resource }, null));
    session = null;
    tools = null;
    refused = false;
  } finally {
    clearTimeout(timer);
    server.close();
    pending = null;
  }
}

// ── Tokens ─────────────────────────────────────────────────────────────────────────────────

/** Atlassian refused the saved sign-in (and refreshing it failed): sign in again. */
export let refused = false;
let refreshing: Promise<Saved> | null = null;

async function freshTokens(force = false): Promise<Saved> {
  const s = await readSaved();
  if (!s) throw new Error("Jira isn't connected. Connect it in Settings → Jira.");
  if (!force && s.expiresAt - 60_000 > Date.now()) return s;
  if (!s.refresh) {
    refused = true;
    throw new Error("Your Atlassian sign-in has expired. Sign in again in Settings → Jira.");
  }
  refreshing ??= (async () => {
    try {
      const t = await postForm(s.tokenEndpoint, {
        grant_type: "refresh_token",
        refresh_token: s.refresh!,
        client_id: s.clientId,
        resource: s.resource,
        ...(s.clientSecret ? { client_secret: s.clientSecret } : {}),
      });
      const next = savedFrom(t, s, s.refresh);
      await writeSaved(next);
      session = null;
      return next;
    } catch {
      refused = true;
      throw new Error("Your Atlassian sign-in has expired or was revoked. Sign in again in Settings → Jira.");
    } finally {
      refreshing = null;
    }
  })();
  return refreshing;
}

// ── MCP over HTTP ──────────────────────────────────────────────────────────────────────────

let session: { id: string | null; access: string } | null = null;
let nextId = 1;

class Unauthorized extends Error {}

/** The JSON-RPC answer, from a JSON body or an event stream (the line whose id matches). */
function answerOf(body: string, contentType: string, id: number): Record<string, unknown> | null {
  if (contentType.includes("text/event-stream")) {
    for (const line of body.split(/\r?\n/)) {
      if (!line.startsWith("data:")) continue;
      try {
        const m = obj(JSON.parse(line.slice(5).trim()));
        if (m.id === id) return m;
      } catch {}
    }
    return null;
  }
  try {
    const m = JSON.parse(body);
    if (Array.isArray(m)) return obj(m.find((x) => obj(x).id === id));
    return obj(m);
  } catch {
    return null;
  }
}

async function post(access: string, sessionId: string | null, message: Record<string, unknown>): Promise<{ status: number; body: string; headers: Record<string, string> }> {
  const r = await doFetch(
    MCP_URL,
    "POST",
    {
      authorization: `Bearer ${access}`,
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      "mcp-protocol-version": PROTOCOL,
      ...(sessionId ? { "mcp-session-id": sessionId } : {}),
    },
    JSON.stringify(message),
    claudeEnv(),
    TIMEOUT_MS,
  );
  if (r.status === 401) throw new Unauthorized();
  return { status: r.status, body: r.body, headers: r.headers ?? {} };
}

async function openSession(access: string): Promise<{ id: string | null; access: string }> {
  const id = nextId++;
  const r = await post(access, null, {
    jsonrpc: "2.0",
    id,
    method: "initialize",
    params: { protocolVersion: PROTOCOL, capabilities: {}, clientInfo: { name: "Kuroko", version: "1" } },
  });
  if (r.status === 403) throw new Error("Atlassian refused Kuroko: your company may limit which apps can use its MCP server. Ask your Atlassian admin, or use an API token instead.");
  if (r.status < 200 || r.status >= 300 || !answerOf(r.body, r.headers["content-type"] ?? "", id)?.result) throw new Error(`Atlassian's MCP server didn't start a session (${r.status}).`);
  const s = { id: r.headers["mcp-session-id"] ?? null, access };
  await post(access, s.id, { jsonrpc: "2.0", method: "notifications/initialized" }).catch(() => {});
  return s;
}

async function rpc(method: string, params: Record<string, unknown>, retried = false): Promise<Record<string, unknown>> {
  let tokens = await freshTokens();
  try {
    if (!session || session.access !== tokens.access) session = await openSession(tokens.access);
    const id = nextId++;
    const r = await post(tokens.access, session.id, { jsonrpc: "2.0", id, method, params });
    // The session ended on the server's side: a new one, once.
    if ((r.status === 404 || r.status === 400) && session.id && !retried) {
      session = null;
      return rpc(method, params, true);
    }
    if (r.status === 403) throw new Error("Atlassian refused that: you may not have access, or your company limits this app.");
    if (r.status < 200 || r.status >= 300) throw new Error(`Atlassian's MCP server answered ${r.status}.`);
    const m = answerOf(r.body, r.headers["content-type"] ?? "", id);
    if (!m) throw new Error("Atlassian's MCP server didn't answer.");
    if (m.error) throw new Error(`Atlassian's MCP server: ${(str(obj(m.error).message) ?? "error").slice(0, 200)}`);
    refused = false;
    return obj(m.result);
  } catch (e) {
    if (!(e instanceof Unauthorized)) throw e;
    if (retried) {
      refused = true;
      throw new Error("Atlassian refused the sign-in: it may have expired or been revoked. Sign in again in Settings → Jira.");
    }
    session = null;
    tokens = await freshTokens(true);
    return rpc(method, params, true);
  }
}

export interface Tool {
  name: string;
  props: Record<string, Record<string, unknown>>;
  required: string[];
}
let tools: Map<string, Tool> | null = null;

async function toolList(): Promise<Map<string, Tool>> {
  if (tools) return tools;
  const all = new Map<string, Tool>();
  let cursor: string | null = null;
  for (let page = 0; page < 20; page++) {
    const r = await rpc("tools/list", cursor ? { cursor } : {});
    for (const t of Array.isArray(r.tools) ? r.tools : []) {
      const name = str(obj(t).name);
      const schema = obj(obj(t).inputSchema);
      if (name) all.set(name, { name, props: obj(schema.properties) as Tool["props"], required: Array.isArray(schema.required) ? schema.required.filter((x): x is string => typeof x === "string") : [] });
    }
    cursor = str(r.nextCursor);
    if (!cursor) break;
  }
  console.log(`[jira] atlassian lists ${all.size} tools`);
  tools = all;
  return all;
}

/** The first of these tools the server has; null if none. */
export async function findTool(...names: string[]): Promise<Tool | null> {
  const all = await toolList();
  for (const n of names) {
    const t = all.get(n);
    if (t) return t;
  }
  return null;
}

/**
 * Calls a tool. The answer: its structured content, or its text read as JSON, or the text
 * itself. A tool's error is an Error with the server's message.
 */
export async function callTool(tool: Tool, args: Record<string, unknown>): Promise<unknown> {
  const r = await rpc("tools/call", { name: tool.name, arguments: args });
  const text = (Array.isArray(r.content) ? r.content : [])
    .map((c) => (obj(c).type === "text" ? (str(obj(c).text) ?? "") : ""))
    .join("\n")
    .trim();
  if (r.isError === true) throw new Error(`Jira: ${text.slice(0, 300) || "that didn't work"}`);
  // The text first: it's usually the whole answer as JSON. Structured content must be an
  // object, so a list comes wrapped in one ({ "result": [...] }): unwrapped when it's alone.
  try {
    return peel(JSON.parse(text));
  } catch {}
  const sc = r.structuredContent;
  if (sc && typeof sc === "object" && !Array.isArray(sc)) {
    const values = Object.values(sc as Record<string, unknown>);
    return peel(values.length === 1 && values[0] && typeof values[0] === "object" ? values[0] : sc);
  }
  return text;
}

/**
 * Atlassian's tools wrap their answer in { data: ... } (sometimes as a JSON string): the answer
 * inside. Jira's own answers (tickets, searches, moves) have no top-level "data".
 */
function peel(v: unknown, depth = 0): unknown {
  if (depth > 3 || !v || typeof v !== "object" || Array.isArray(v) || !("data" in v)) return v;
  let inner = (v as Record<string, unknown>).data;
  if (typeof inner === "string" && /^\s*[[{]/.test(inner)) {
    try {
      inner = JSON.parse(inner);
    } catch {
      return v;
    }
  }
  return inner && typeof inner === "object" ? peel(inner, depth + 1) : v;
}

/** What an answer looks like, for daemon.log when it can't be read: its shape, never its content. */
export function shapeOf(v: unknown, depth = 0): string {
  if (typeof v === "string") return `text of ${v.length} characters${/^\s*[[{]/.test(v) ? ", JSON-like" : ""}`;
  if (Array.isArray(v)) return `a list of ${v.length}${v.length && depth < 3 ? ` (first: ${shapeOf(v[0], depth + 1)})` : ""}`;
  if (v && typeof v === "object") {
    const keys = Object.keys(v).slice(0, 12);
    if (!keys.length) return "an empty object";
    // One level in for each key (names and shapes only), so a wrapper like { data } says what's inside.
    const inner = depth < 3 ? keys.map((k) => `${k}: ${shapeOf((v as Record<string, unknown>)[k], depth + 1)}`) : keys;
    return `an object with { ${inner.join("; ")} }`;
  }
  return typeof v;
}

const logged = new Set<string>();
/** Notes in daemon.log which parameters a tool takes (names only), once, to fix a mismatch. */
export function noteParams(tool: Tool, why: string) {
  if (logged.has(tool.name)) return;
  logged.add(tool.name);
  console.log(`[jira] atlassian ${tool.name} (${why}) takes: ${Object.keys(tool.props).join(", ") || "nothing"}; needs: ${tool.required.join(", ") || "nothing"}`);
}
