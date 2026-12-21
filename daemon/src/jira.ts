// Jira Cloud: the tickets assigned to you, for the Issues page, one ticket's text and comments,
// for reading it and "Start task". What it changes in Jira, as you: a comment you post, a status
// you pick, and (if turned on in Settings → Jira) a task's ticket moving along as the task does
// (started, pull request opened, merged) with its pull request linked. Editing or creating
// tickets is left to Claude, through the Jira MCP server if you have one.
//
// Two ways in, chosen in Settings → Jira:
// - Signing in with your Atlassian account (atlassian.ts): through Atlassian's MCP server, whose
//   tools do the reading and changing. No token to make.
// - An API token: Jira's REST API. The token is in the Keychain (service "kuroko-jira"), written
//   through `security -i`'s stdin like the gateway keys, and only ever sent to that site.
//
// - The site, email and moves live only on this Mac, in ~/.agent-orchestrator/jira.json.
// - Requests go through gatewayFetch: a short-lived Node that trusts the Mac's certificates, so
//   a work network that inspects HTTPS works as it does for Claude Code.
// - Never logged: tokens, ticket text, or the site's address.

import { existsSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import * as atlassian from "./atlassian.ts";
import { claudeEnv, gatewayFetch } from "./gateway.ts";
import { theKeychain } from "./portkeyGateways.ts";
import { STATE_DIR, type JiraComment, type JiraIssue, type JiraIssueDetail, type JiraMoves, type JiraParent, type JiraSprint, type JiraSprintView, type JiraSite, type JiraStatus, type JiraTransitions, type ShipStatus } from "./protocol.ts";

const FILE = join(STATE_DIR, "jira.json");
const SERVICE = "kuroko-jira";
const TIMEOUT_MS = 20_000;

interface Config {
  /** How Kuroko signs in: an API token (the default, from before there was a choice) or your Atlassian account. */
  auth: "token" | "atlassian";
  site: string;
  /** The account's email (or, signed in with Atlassian, its name if it has no email). */
  email: string;
  savedAt: string;
  moves: JiraMoves;
  /** Signed in with Atlassian: the site's id, and every Jira site the account can use. */
  cloudId?: string;
  sites?: JiraSite[];
}

const NO_MOVES: JiraMoves = { start: null, review: null, done: null, linkPr: false };

function movesOf(raw: unknown): JiraMoves {
  const m = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const name = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim().slice(0, 100) : null);
  return { start: name(m.start), review: name(m.review), done: name(m.done), linkPr: m.linkPr === true };
}

/**
 * Jira sites from an answer, however it's wrapped: a list of { id, url, name } (Jira's own shape,
 * or Atlassian's tool's), that list inside objects ({ data: ... }) or inside a JSON string, or
 * text naming them (an id and an https address each).
 */
function sitesOf(raw: unknown, depth = 0): JiraSite[] {
  if (depth > 6) return [];
  if (typeof raw === "string") {
    const t = raw.trim();
    if (/^[[{"]/.test(t)) {
      try {
        const sites = sitesOf(JSON.parse(t), depth + 1);
        if (sites.length) return sites;
      } catch {}
    }
    return sitesInText(raw);
  }
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    const own = siteIn(raw);
    if (own) return [own];
    // Every value, lists first: { data: [...] }, { data: { sites: [...] } }, { data: "[...]" }.
    const values = Object.values(raw as Record<string, unknown>).sort((a, b) => Number(Array.isArray(b)) - Number(Array.isArray(a)));
    for (const v of values) {
      const sites = sitesOf(v, depth + 1);
      if (sites.length) return sites;
    }
    return [];
  }
  const seen = new Set<string>();
  return (Array.isArray(raw) ? raw : []).flatMap((s) => {
    const site = siteIn(s) ?? (typeof s === "string" || (s && typeof s === "object") ? sitesOf(s, depth + 1)[0] : undefined);
    if (!site || seen.has(site.id)) return [];
    seen.add(site.id);
    return [site];
  });
}

/** One site's { id, url, name } (or cloudId, siteUrl); null if it isn't one. */
function siteIn(s: unknown): JiraSite | null {
  const o = obj(s);
  const id = strOf(o.id) ?? strOf(o.cloudId);
  const url = strOf(o.url) ?? strOf(o.siteUrl);
  if (!id || !url?.startsWith("https://")) return null;
  return { id, url: url.replace(/\/+$/, ""), name: strOf(o.name) ?? url.replace(/^https:\/\//, "") };
}

const UUID = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;
const SITE_URL = /https:\/\/[a-z0-9-]+(?:\.[a-z0-9-]+)+/gi;

/** Sites named in text (Markdown, say): each cloud id paired with the address nearest after it. */
function sitesInText(text: string): JiraSite[] {
  const ids = [...text.matchAll(UUID)];
  const urls = [...text.matchAll(SITE_URL)].filter((m) => !/(?:^|\.)atlassian\.com$/i.test(new URL(m[0]).host));
  const out: JiraSite[] = [];
  for (const id of ids) {
    if (out.some((s) => s.id === id[0])) continue;
    const after = urls.find((u) => (u.index ?? 0) > (id.index ?? 0)) ?? urls.findLast((u) => (u.index ?? 0) < (id.index ?? 0));
    if (after) out.push({ id: id[0], url: after[0], name: after[0].replace(/^https:\/\//, "") });
  }
  return out;
}

function readConfig(file = FILE): Config | null {
  try {
    const c = JSON.parse(readFileSync(file, "utf8")) as Partial<Config>;
    if (typeof c.site !== "string" || typeof c.email !== "string") return null;
    const auth = c.auth === "atlassian" ? "atlassian" : "token";
    return {
      auth,
      site: c.site,
      email: c.email,
      savedAt: c.savedAt ?? "",
      moves: movesOf(c.moves),
      ...(auth === "atlassian" ? { cloudId: typeof c.cloudId === "string" ? c.cloudId : undefined, sites: sitesOf(c.sites) } : {}),
    };
  } catch {
    return null;
  }
}

function writeConfig(c: Config) {
  writeFileSync(file(), `${JSON.stringify(c, null, 2)}\n`);
}

let testFile: string | null = null;
let testFetch: typeof gatewayFetch | null = null;
const file = () => testFile ?? FILE;
const doFetch: typeof gatewayFetch = (...a) => (testFetch ?? gatewayFetch)(...a);
/** Tests: a config file of their own, and a stand-in for the network. */
export function useForTests(opts: { file?: string; fetch?: typeof gatewayFetch }) {
  if (opts.file) testFile = opts.file;
  if (opts.fetch) testFetch = opts.fetch;
  atlassian.useForTests({ fetch: opts.fetch });
}

/** "your-team.example.net" or "https://…/jira/browse/X" → "https://your-team.example.net". Throws if it isn't an https address. */
export function siteOf(raw: string): string {
  let s = raw.trim();
  if (!s) throw new Error("Enter your Jira site's address.");
  if (!/^[a-z]+:\/\//i.test(s)) s = `https://${s}`;
  let u: URL;
  try {
    u = new URL(s);
  } catch {
    throw new Error("That isn't a web address.");
  }
  if (u.protocol !== "https:") throw new Error("The address needs to start with https://.");
  return `https://${u.host}`;
}

const auth = (email: string, token: string) => `Basic ${Buffer.from(`${email}:${token}`).toString("base64")}`;

class Refused extends Error {}
/** Jira refused the saved token (until it's replaced): Settings asks you to connect again. */
let refused = false;

async function call(site: string, email: string, token: string, method: string, path: string, body?: unknown): Promise<unknown> {
  const r = await doFetch(
    `${site}${path}`,
    method,
    { authorization: auth(email, token), accept: "application/json", ...(body !== undefined ? { "content-type": "application/json" } : {}) },
    body !== undefined ? JSON.stringify(body) : undefined,
    claudeEnv(),
    TIMEOUT_MS,
  );
  if (r.status === 401 || r.status === 403) throw new Refused("Jira refused the token: it may have expired or been revoked. Connect again in Settings → Jira.");
  if (r.status === 404) throw new Error("Jira couldn't find that.");
  // The body isn't passed on: it may hold ticket text.
  if (r.status < 200 || r.status >= 300) throw new Error(`Jira answered ${r.status}.`);
  return r.body ? JSON.parse(r.body) : null;
}

/** A call with the saved token: a refusal is remembered (see `refused`). */
async function callSaved(site: string, email: string, token: string, method: string, path: string, body?: unknown): Promise<unknown> {
  try {
    const r = await call(site, email, token, method, path, body);
    refused = false;
    return r;
  } catch (e) {
    if (e instanceof Refused) refused = true;
    throw e;
  }
}

// ── What Kuroko does in Jira, either way in ────────────────────────────────────────────────

/** Answers in the shape of Jira's REST API, whichever way they were asked. */
interface Ops {
  site: string;
  search(jql: string, fields: string[], max: number, next?: string): Promise<unknown>;
  issue(key: string, opts: { fields?: string[]; names?: boolean }): Promise<unknown>;
  comment(key: string, text: string): Promise<unknown>;
  transitions(key: string): Promise<unknown>;
  transition(key: string, id: string): Promise<void>;
  link(key: string, url: string, title: string): Promise<void>;
  statuses(): Promise<string[] | null>;
}

function tokenOps(site: string, email: string, token: string): Ops {
  const k = (key: string) => encodeURIComponent(key);
  const go = (method: string, path: string, body?: unknown) => callSaved(site, email, token, method, path, body);
  return {
    site,
    search: (jql, fields, max, next) => go("POST", "/rest/api/3/search/jql", { jql, fields, maxResults: max, ...(next ? { nextPageToken: next } : {}) }),
    issue: (key, o) => go("GET", `/rest/api/3/issue/${k(key)}${o.fields ? `?fields=${o.fields.join(",")}` : o.names ? "?expand=names" : ""}`),
    comment: (key, text) => go("POST", `/rest/api/3/issue/${k(key)}/comment`, { body: textToAdf(text) }),
    transitions: (key) => go("GET", `/rest/api/3/issue/${k(key)}/transitions`),
    transition: async (key, id) => void (await go("POST", `/rest/api/3/issue/${k(key)}/transitions`, { transition: { id } })),
    // globalId: linking the same pull request again updates the link instead of adding one.
    link: async (key, url, title) => void (await go("POST", `/rest/api/3/issue/${k(key)}/remotelink`, { globalId: url, object: { url, title } })),
    statuses: async () => {
      const r = await go("GET", "/rest/api/3/status");
      return (Array.isArray(r) ? r : []).flatMap((s) => strOf(obj(s).name) ?? []);
    },
  };
}

/** A tool's parameters, by what they're for: the first name the tool has is used. */
const PARAMS: Record<string, string[]> = {
  cloudId: ["cloudId"],
  key: ["issueIdOrKey", "issueKey", "workItemIdOrKey", "workItemKey", "issueId", "key"],
  jql: ["jql"],
  fields: ["fields"],
  max: ["maxResults", "limit"],
  next: ["nextPageToken", "cursor", "pageToken"],
  expand: ["expand"],
  comment: ["commentBody", "body", "comment", "text"],
  transition: ["transition", "transitionId"],
  url: ["url", "linkUrl"],
  title: ["title", "linkTitle"],
  globalId: ["globalId"],
};

const typeIs = (schema: Record<string, unknown>, t: string) => schema.type === t || (Array.isArray(schema.type) && schema.type.includes(t));

/** A tool's arguments, named as its schema names them. Throws (and notes its parameters) if one it needs isn't known. */
function argsFor(tool: atlassian.Tool, want: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [what, value] of Object.entries(want)) {
    if (value === undefined) continue;
    const name = PARAMS[what]?.find((n) => n in tool.props);
    if (!name) continue;
    const schema = tool.props[name];
    if (what === "fields" && typeIs(schema, "string") && Array.isArray(value)) out[name] = value.join(",");
    else if (what === "transition") out[name] = typeIs(schema, "object") ? { id: value } : value;
    else if (what === "comment" && typeIs(schema, "object")) out[name] = textToAdf(String(value));
    else out[name] = value;
  }
  // A link given as one object, as Jira's own API takes it.
  if (want.url && !PARAMS.url.some((n) => n in out) && "object" in tool.props) out.object = { url: want.url, title: want.title };
  const missing = tool.required.filter((r) => !(r in out));
  if (missing.length) {
    atlassian.noteParams(tool, "a parameter Kuroko doesn't know");
    throw new Error(`Atlassian's ${tool.name} now needs ${missing.join(", ")}, which this version of Kuroko doesn't fill in. Update Kuroko, or connect with an API token instead.`);
  }
  return out;
}

async function tool(what: string, ...names: string[]): Promise<atlassian.Tool> {
  const t = await atlassian.findTool(...names);
  if (!t) throw new Error(`Atlassian's MCP server has no tool to ${what}. Connect with an API token instead.`);
  return t;
}

/** An object answer, or the one inside it (some tools wrap theirs). */
const unwrap = (r: unknown, inner: string): Record<string, unknown> => {
  const o = obj(r);
  return o[inner] && typeof o[inner] === "object" && !Array.isArray(o[inner]) ? obj(o[inner]) : o;
};

function atlassianOps(site: string, cloudId: string): Ops {
  const run = async (what: string, names: string[], want: Record<string, unknown>) => {
    const t = await tool(what, ...names);
    try {
      return await atlassian.callTool(t, argsFor(t, { cloudId, ...want }));
    } catch (e) {
      atlassian.noteParams(t, "failed");
      throw e;
    }
  };
  return {
    site,
    search: async (jql, fields, max, next) => {
      const r = await run("search tickets", ["searchJiraIssuesUsingJql"], { jql, fields, max, next });
      return Array.isArray(r) ? { issues: r, isLast: true } : r;
    },
    issue: async (key, o) => unwrap(await run("read a ticket", ["getJiraIssue"], { key, fields: o.fields, expand: o.names ? "names" : undefined }), "issue"),
    comment: (key, text) => run("comment", ["addCommentToJiraIssue", "addOrEditJiraIssueComment"], { key, comment: text }),
    transitions: async (key) => {
      const r = await run("list a ticket's moves", ["getTransitionsForJiraIssue", "listJiraIssueTransitions"], { key });
      return Array.isArray(r) ? { transitions: r } : r;
    },
    transition: async (key, id) => void (await run("move a ticket", ["transitionJiraIssue"], { key, transition: id })),
    link: async (key, url, title) => {
      if (!(await atlassian.findTool("createJiraIssueRemoteIssueLink"))) {
        console.log("[jira] a pull request wasn't linked: Atlassian's MCP server has no tool for links");
        return;
      }
      await run("link a pull request", ["createJiraIssueRemoteIssueLink"], { key, url, title, globalId: url });
    },
    // No tool lists every status: Settings → Jira suggests the ones your tickets use and can move to.
    statuses: async () => null,
  };
}

async function ops(): Promise<Ops> {
  const c = readConfig(file());
  if (c?.auth === "atlassian") {
    if (!c.cloudId || !(await atlassian.hasTokens())) throw new Error("Jira isn't connected. Connect it in Settings → Jira.");
    return atlassianOps(c.site, c.cloudId);
  }
  const token = c && (await theKeychain().get(SERVICE));
  if (!c || !token) throw new Error("Jira isn't connected. Connect it in Settings → Jira.");
  return tokenOps(c.site, c.email, token);
}

// ── Connecting ─────────────────────────────────────────────────────────────────────────────

export async function status(): Promise<JiraStatus> {
  const c = readConfig(file());
  const none = { connected: false, auth: null, site: null, email: null, tokenLast4: null, savedAt: null, refused: false, moves: NO_MOVES, sites: [] };
  if (!c) return none;
  if (c.auth === "atlassian") {
    const has = await atlassian.hasTokens();
    return { connected: has && !!c.cloudId, auth: "atlassian", site: c.site, email: c.email || null, tokenLast4: null, savedAt: c.savedAt || null, refused: has && atlassian.refused, moves: c.moves, sites: c.sites ?? [] };
  }
  const token = await theKeychain().get(SERVICE);
  return { connected: !!token, auth: "token", site: c.site, email: c.email, tokenLast4: token ? token.slice(-4) : null, savedAt: c.savedAt || null, refused: !!token && refused, moves: c.moves, sites: [] };
}

/** Checks the token against the site (who it signs in as), then keeps all three. */
export async function connect(rawSite: string, rawEmail: string, rawToken: string): Promise<JiraStatus> {
  const site = siteOf(rawSite);
  const email = rawEmail.trim();
  const token = rawToken.trim();
  if (!/^\S+@\S+$/.test(email)) throw new Error("Enter the email you sign in to Jira with.");
  if (!token) throw new Error("Paste your API token.");
  try {
    await call(site, email, token, "GET", "/rest/api/3/myself");
  } catch (e) {
    if (e instanceof Refused) throw new Error("Jira didn't accept that email and token together. Check both, and that the token hasn't expired.");
    throw e;
  }
  const before = readConfig(file());
  await theKeychain().set(SERVICE, token);
  if (before?.auth === "atlassian") await atlassian.forget();
  refused = false;
  // Reconnecting keeps the moves set before.
  writeConfig({ auth: "token", site, email, savedAt: new Date().toISOString(), moves: before?.moves ?? NO_MOVES });
  return status();
}

/**
 * Signs in with your Atlassian account in the browser (atlassian.ts), then picks the Jira site:
 * the one whose address you gave, if any, or the account's first.
 */
export async function connectAtlassian(rawSite?: string): Promise<JiraStatus> {
  const wanted = rawSite?.trim() ? siteOf(rawSite) : null;
  // Given a site after a sign-in that found none, the sign-in is kept: no second trip to the browser.
  if (!(wanted && (await atlassian.hasTokens()))) await atlassian.signIn();
  const resources = await tool("find your Jira sites", "getAccessibleAtlassianResources");
  const answer = await atlassian.callTool(resources, {});
  let sites = sitesOf(answer);
  if (!sites.length) {
    const shape = atlassian.shapeOf(answer);
    console.log(`[jira] no Jira site found in Atlassian's answer: ${shape}`);
    const own = wanted ? await siteById(wanted) : null;
    if (!own) {
      throw new Error(
        wanted
          ? `Kuroko couldn't find a Jira site at ${wanted.replace(/^https:\/\//, "")}. Check the address, or connect with an API token for now. (Atlassian sent ${shape}.)`
          : `NEEDS_SITE: Atlassian didn't list your Jira site (it sent ${shape}). Enter your Jira site's address below and Kuroko will look it up.`,
      );
    }
    sites = [own];
  }
  const site = (wanted && sites.find((s) => s.url === wanted)) || sites[0];
  if (wanted && site.url !== wanted) console.log("[jira] the site given isn't one this Atlassian account can use; using its first");
  let email = "";
  const who = await atlassian.findTool("atlassianUserInfo");
  if (who) {
    const me = obj(await atlassian.callTool(who, {}).catch(() => null));
    email = strOf(me.email) ?? strOf(me.name) ?? "";
  }
  const before = readConfig(file());
  if (before?.auth === "token") await theKeychain().remove(SERVICE);
  refused = false;
  writeConfig({ auth: "atlassian", site: site.url, email, savedAt: new Date().toISOString(), moves: before?.moves ?? NO_MOVES, cloudId: site.id, sites });
  return status();
}

/**
 * A Jira Cloud site's id from its address: every site answers /_edge/tenant_info with its cloud
 * id, without signing in. Null if the address isn't a Jira Cloud site.
 */
async function siteById(url: string): Promise<JiraSite | null> {
  try {
    const r = await doFetch(`${url}/_edge/tenant_info`, "GET", { accept: "application/json" }, undefined, claudeEnv(), TIMEOUT_MS);
    const id = r.status === 200 ? strOf(obj(JSON.parse(r.body)).cloudId) : null;
    console.log(`[jira] looking up the site given: ${id ? "found" : `not found (${r.status})`}`);
    return id ? { id, url, name: url.replace(/^https:\/\//, "") } : null;
  } catch {
    console.log("[jira] looking up the site given: couldn't reach it");
    return null;
  }
}

/** Stops a sign-in that's waiting for you in the browser. */
export function cancelSignIn() {
  atlassian.cancelSignIn();
}

/** Signed in with Atlassian: switches to another of the account's Jira sites. */
export async function setSite(id: string): Promise<JiraStatus> {
  const c = readConfig(file());
  const site = c?.sites?.find((s) => s.id === id);
  if (!c || c.auth !== "atlassian" || !site) throw new Error("That isn't one of your Jira sites.");
  writeConfig({ ...c, site: site.url, cloudId: site.id });
  return status();
}

/** Forgets the site and removes the token or sign-in from the Keychain. */
export async function disconnect(): Promise<void> {
  await theKeychain().remove(SERVICE);
  await atlassian.forget();
  refused = false;
  if (existsSync(file())) unlinkSync(file());
  if (existsSync(movedFile())) unlinkSync(movedFile());
}

/** Settings → Jira: where a task's ticket moves on its own. */
export async function setMoves(raw: unknown): Promise<JiraStatus> {
  const c = readConfig(file());
  if (!c) throw new Error("Jira isn't connected. Connect it in Settings → Jira.");
  writeConfig({ ...c, moves: movesOf(raw) });
  return status();
}

type Fields = Record<string, unknown>;
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" ? (v as Record<string, unknown>) : {});
const strOf = (v: unknown): string | null => (typeof v === "string" && v ? v : null);

function issueOf(raw: unknown, site: string): JiraIssue | null {
  const r = obj(raw);
  const key = strOf(r.key);
  if (!key) return null;
  const f = obj(r.fields) as Fields;
  const status = obj(f.status);
  const category = strOf(obj(status.statusCategory).key);
  return {
    key,
    summary: strOf(f.summary) ?? key,
    status: strOf(status.name) ?? "",
    statusCategory: category === "new" ? "todo" : category === "done" ? "done" : "doing",
    priority: strOf(obj(f.priority).name),
    type: strOf(obj(f.issuetype).name),
    project: strOf(obj(f.project).name),
    updated: strOf(f.updated),
    url: `${site}/browse/${encodeURIComponent(key)}`,
    parent: parentOf(f.parent, site),
  };
}

/** A ticket's epic (Jira Cloud's "parent"), or a subtask's parent ticket. */
function parentOf(raw: unknown, site: string): JiraParent | null {
  const p = obj(raw);
  const key = strOf(p.key);
  if (!key) return null;
  const f = obj(p.fields);
  const type = obj(f.issuetype);
  // Epics sit a level above stories (hierarchyLevel 1); older sites only name it.
  const epic = type.hierarchyLevel === 1 || /^epic$/i.test(strOf(type.name) ?? "");
  return { key, summary: strOf(f.summary) ?? key, epic, url: `${site}/browse/${encodeURIComponent(key)}` };
}

const LIST_FIELDS = ["summary", "status", "priority", "issuetype", "project", "updated", "parent"];

/** Your open tickets (not in a done status), most recently changed first. */
export async function myIssues(): Promise<JiraIssue[]> {
  const o = await ops();
  const out: JiraIssue[] = [];
  let next: string | undefined;
  // Up to 200, in pages of 100 (the enhanced search pages by token).
  for (let page = 0; page < 2; page++) {
    const raw = await o.search("assignee = currentUser() AND statusCategory != Done ORDER BY updated DESC", LIST_FIELDS, 100, next);
    const r = obj(raw);
    if (!Array.isArray(r.issues)) console.log(`[jira] the ticket search answered with no list of tickets: ${atlassian.shapeOf(raw)}`);
    for (const i of Array.isArray(r.issues) ? r.issues : []) {
      const issue = issueOf(i, o.site);
      if (issue) out.push(issue);
    }
    next = strOf(r.nextPageToken) ?? undefined;
    if (!next || r.isLast === true) break;
  }
  return out;
}

// ── The Sprint view ────────────────────────────────────────────────────────────────────────
//
// Jira doesn't know "your team", but a sprint belongs to one team's board, and your own
// tickets say which sprint you're in. So: your tickets in an open sprint → their active
// sprint(s) → every ticket in the one picked. Works signed in with Atlassian or with a token,
// through the same ticket search. Nothing's assigned to you in a sprint: the active sprints of
// the projects your tickets are in are offered instead.

/** The Sprint field's id (a custom field: its id differs between sites), per site. */
const sprintFields = new Map<string, string>();

/** The Sprint field's id among a ticket's fields, known by its value: a list of sprints. */
function sprintFieldIn(fields: Record<string, unknown>): string | null {
  const isSprint = (x: unknown) =>
    (typeof x === "string" && /Sprint@.*\bstate=/.test(x)) ||
    (!!x && typeof x === "object" && "state" in x && "id" in x && /^(active|closed|future)$/i.test(String((x as Record<string, unknown>).state)));
  return Object.keys(fields).find((k) => Array.isArray(fields[k]) && (fields[k] as unknown[]).length > 0 && (fields[k] as unknown[]).every(isSprint)) ?? null;
}

async function sprintField(o: Ops): Promise<string | null> {
  const known = sprintFields.get(o.site);
  if (known) return known;
  // Any ticket in an open sprint.
  const r = obj(await o.search("sprint in openSprints() ORDER BY updated DESC", ["summary"], 1));
  const first = Array.isArray(r.issues) ? strOf(obj(r.issues[0]).key) : null;
  if (!first) {
    console.log("[jira] sprint field: no ticket in an open sprint was found");
    return null;
  }
  const raw = obj(await o.issue(first, { names: true }));
  // By its name, when Jira sends the names (with a token it does; Atlassian's tool may not)...
  const names = obj(raw.names);
  let id = Object.keys(names).find((k) => /^sprints?$/i.test(String(names[k]).trim())) ?? null;
  let how = "by name";
  // ...or by its value: a list of sprints ({ id, name, state, boardId }).
  if (!id) {
    id = sprintFieldIn(obj(raw.fields));
    how = "by its value";
  }
  // ...or where Jira Cloud nearly always keeps it.
  if (!id) {
    id = "customfield_10020";
    how = "guessed";
  }
  console.log(`[jira] sprint field found ${how} (names ${Object.keys(names).length}, fields ${Object.keys(obj(raw.fields)).length})`);
  sprintFields.set(o.site, id);
  return id;
}

/** The active sprints a ticket's Sprint field names. */
function activeSprints(raw: unknown): JiraSprint[] {
  return (Array.isArray(raw) ? raw : []).flatMap((s) => {
    // Older sites send each as text: "...Sprint@1a2b[id=71,rapidViewId=5,state=ACTIVE,name=Sprint 24,...]".
    const o = typeof s === "string" ? Object.fromEntries([...s.matchAll(/(\w+)=([^,\]]*)/g)].map((m) => [m[1], m[2] === "<null>" ? null : m[2]])) : obj(s);
    const id = typeof o.id === "number" ? o.id : Number(o.id);
    if (!Number.isFinite(id) || strOf(o.state)?.toLowerCase() !== "active") return [];
    return [{ id, name: strOf(o.name) ?? `Sprint ${id}`, endDate: strOf(o.endDate), goal: strOf(o.goal) }];
  });
}

/** Active sprints among tickets a search finds, most-used first. */
async function sprintsIn(o: Ops, field: string, jql: string): Promise<JiraSprint[]> {
  const raw = await o.search(jql, [field], 100);
  const r = obj(raw);
  if (!Array.isArray(r.issues)) console.log(`[jira] sprint search answered with no list of tickets: ${atlassian.shapeOf(raw)}`);
  const count = new Map<number, { sprint: JiraSprint; n: number }>();
  let list = Array.isArray(r.issues) ? r.issues : [];
  let withField = list.filter((i) => Array.isArray(obj(obj(i).fields)[field])).length;
  console.log(`[jira] sprint search: ${list.length} ticket(s), ${withField} with the sprint field`);
  if (list.length && !withField) {
    // The field guessed (or found) isn't the one: ask for every field and spot the Sprint field by its value.
    const wide = obj(await o.search(jql, ["*navigable"], 20));
    const wideList = Array.isArray(wide.issues) ? wide.issues : [];
    const found = wideList.map((i) => sprintFieldIn(obj(obj(i).fields))).find((f) => f) ?? null;
    const f0 = obj(obj(wideList[0]).fields);
    const lists = Object.keys(f0).filter((k) => Array.isArray(f0[k]) && (f0[k] as unknown[]).length);
    console.log(
      `[jira] sprint field ${found ? "found by its value in a wider search" : "still not found"}: ${wideList.length} ticket(s), ${Object.keys(f0).length} field(s) each; lists: ${lists.map((k) => `${k} (${atlassian.shapeOf(f0[k])})`).join("; ") || "none"}`,
    );
    if (found && found !== field) {
      sprintFields.set(o.site, found);
      field = found;
      const again = obj(await o.search(jql, [field], 100));
      list = Array.isArray(again.issues) ? again.issues : [];
      withField = list.filter((i) => Array.isArray(obj(obj(i).fields)[field])).length;
      console.log(`[jira] sprint search again: ${list.length} ticket(s), ${withField} with the sprint field`);
    }
  }
  for (const i of list) {
    for (const s of activeSprints(obj(obj(i).fields)[field])) {
      const had = count.get(s.id);
      count.set(s.id, { sprint: s, n: (had?.n ?? 0) + 1 });
    }
  }
  return [...count.values()].sort((a, b) => b.n - a.n).map((x) => x.sprint);
}

/** Your team's active sprint (or `sprintId`, one of the sprints offered) and its tickets. */
export async function sprint(sprintId?: number): Promise<JiraSprintView> {
  const o = await ops();
  const field = await sprintField(o);
  if (!field) return { sprints: [], sprint: null, issues: [] };
  let sprints = await sprintsIn(o, field, "assignee = currentUser() AND sprint in openSprints()");
  console.log(`[jira] sprint view: ${sprints.length} active sprint(s) among your tickets`);
  if (!sprints.length) {
    // Nothing of yours in a sprint: the active sprints of the projects you have tickets in.
    const mine = obj(await o.search("assignee = currentUser() ORDER BY updated DESC", ["project"], 50));
    const projects = [...new Set((Array.isArray(mine.issues) ? mine.issues : []).flatMap((i) => strOf(obj(obj(obj(i).fields).project).key) ?? []))].slice(0, 10);
    if (projects.length) sprints = await sprintsIn(o, sprintFields.get(o.site) ?? field, `project in (${projects.map((p) => `"${p}"`).join(", ")}) AND sprint in openSprints()`);
    console.log(`[jira] sprint view: ${sprints.length} active sprint(s) in your ${projects.length} project(s)`);
  }
  const chosen = sprints.find((s) => s.id === sprintId) ?? sprints[0] ?? null;
  if (!chosen) return { sprints, sprint: null, issues: [] };
  const out: JiraIssue[] = [];
  let next: string | undefined;
  for (let page = 0; page < 3; page++) {
    const r = obj(await o.search(`sprint = ${chosen.id} ORDER BY Rank ASC`, [...LIST_FIELDS, "assignee"], 100, next));
    for (const i of Array.isArray(r.issues) ? r.issues : []) {
      const issue = issueOf(i, o.site);
      if (!issue) continue;
      const a = obj(obj(obj(i).fields).assignee);
      out.push({ ...issue, assignee: strOf(a.displayName) ? { name: strOf(a.displayName)!, me: false } : null });
    }
    next = strOf(r.nextPageToken) ?? undefined;
    if (!next || r.isLast === true) break;
  }
  // Which are yours: asked of Jira (currentUser()), so no account id is needed.
  const minesRaw = obj(await o.search(`sprint = ${chosen.id} AND assignee = currentUser()`, ["summary"], 100));
  const mineKeys = new Set((Array.isArray(minesRaw.issues) ? minesRaw.issues : []).flatMap((i) => strOf(obj(i).key) ?? []));
  for (const i of out) if (i.assignee && mineKeys.has(i.key)) i.assignee.me = true;
  return { sprints, sprint: chosen, issues: out };
}

/** One ticket, with its description and acceptance criteria as plain text. */
export async function issue(key: string): Promise<JiraIssueDetail> {
  if (!KEY_RE.test(key)) throw new Error("Not a ticket key.");
  const o = await ops();
  const r = obj(await o.issue(key, { names: true }));
  const base = issueOf(r, o.site);
  if (!base) throw new Error("Jira couldn't find that ticket.");
  const f = obj(r.fields) as Fields;
  // Acceptance criteria are a custom field: found by its name ("Acceptance Criteria" or similar).
  const names = obj(r.names);
  const acId = Object.keys(names).find((id) => /acceptance\s*criteria/i.test(String(names[id])));
  const ac = acId ? fieldText(f[acId]) : "";
  const comments = (Array.isArray(obj(f.comment).comments) ? (obj(f.comment).comments as unknown[]) : []).flatMap((c) => {
    const one = commentOf(c);
    return one ? [one] : [];
  });
  return { ...base, description: fieldText(f.description), acceptanceCriteria: ac || null, comments: comments.slice(-50) };
}

function commentOf(raw: unknown): JiraComment | null {
  const c = obj(raw);
  const id = strOf(c.id) ?? (typeof c.id === "number" ? String(c.id) : null);
  if (!id) return null;
  return { id, author: strOf(obj(c.author).displayName) ?? "Someone", created: strOf(c.created) ?? "", body: fieldText(c.body) };
}

/** Posts a comment on a ticket, as you: its paragraphs and lines kept, as plain text. */
export async function addComment(key: string, raw: string): Promise<JiraComment> {
  if (!KEY_RE.test(key)) throw new Error("Not a ticket key.");
  const text = raw.trim();
  if (!text) throw new Error("Write a comment first.");
  if (text.length > 30_000) throw new Error("That comment is too long for Jira.");
  const o = await ops();
  const c = commentOf(unwrap(await o.comment(key, text), "comment"));
  if (c) return c;
  // Signed in with Atlassian, the tool may only say it's done: the comment as it was written.
  if (readConfig(file())?.auth === "atlassian") return { id: `new-${Date.now()}`, author: "You", created: new Date().toISOString(), body: text };
  throw new Error("Jira didn't say whether the comment was posted. Check the ticket in Jira.");
}

const KEY_RE = /^[A-Za-z][A-Za-z0-9_]*-\d+$/;
const categoryOf = (raw: unknown): "todo" | "doing" | "done" => {
  const k = strOf(obj(raw).key);
  return k === "new" ? "todo" : k === "done" ? "done" : "doing";
};

/** A ticket's status, and the moves Jira allows from it (its workflow decides). */
export async function transitions(key: string): Promise<JiraTransitions> {
  if (!KEY_RE.test(key)) throw new Error("Not a ticket key.");
  const o = await ops();
  const [issueRaw, listRaw] = await Promise.all([o.issue(key, { fields: ["status"] }), o.transitions(key)]);
  const st = obj(obj(obj(issueRaw).fields).status);
  const list = Array.isArray(obj(listRaw).transitions) ? (obj(listRaw).transitions as unknown[]) : [];
  return {
    status: strOf(st.name) ?? "",
    statusCategory: categoryOf(st.statusCategory),
    transitions: list.flatMap((raw) => {
      const t = obj(raw);
      const id = strOf(t.id) ?? (typeof t.id === "number" ? String(t.id) : null);
      const to = obj(t.to);
      const toName = strOf(to.name);
      return id && toName ? [{ id, name: strOf(t.name) ?? toName, to: toName, toCategory: categoryOf(to.statusCategory) }] : [];
    }),
  };
}

/** Moves a ticket (a move from `transitions`); its status after. */
export async function transition(key: string, id: string): Promise<JiraTransitions> {
  if (!KEY_RE.test(key)) throw new Error("Not a ticket key.");
  if (!/^\d+$/.test(id)) throw new Error("Not a move Jira offered.");
  await (await ops()).transition(key, id);
  return transitions(key);
}

/**
 * Every status name your Jira has, for Settings → Jira's suggestions. Signed in with Atlassian
 * (no tool lists them): the statuses your tickets are in, and those a few of them can move to.
 */
export async function statusNames(): Promise<string[]> {
  const o = await ops();
  const names = new Set(await o.statuses());
  if (!names.size) {
    const mine = await myIssues();
    for (const i of mine) if (i.status) names.add(i.status);
    const moves = await Promise.all(mine.slice(0, 5).map((i) => transitions(i.key).catch(() => null)));
    for (const m of moves) for (const t of m?.transitions ?? []) names.add(t.to);
  }
  return [...names].sort((a, b) => a.localeCompare(b));
}

// ── Moving a task's ticket along with the task ─────────────────────────────────────────────

type Stage = "start" | "review" | "done";
const RANK: Record<Stage, number> = { start: 1, review: 2, done: 3 };

/** Per task, how far its ticket has been moved (so each move happens once, and only forward). */
const movedFile = () => join(dirname(file()), "jira-moved.json");
function readMoved(): Record<string, { key: string; stage: Stage }> {
  try {
    return JSON.parse(readFileSync(movedFile(), "utf8"));
  } catch {
    return {};
  }
}
function recordMoved(taskId: string, key: string, stage: Stage) {
  const all = readMoved();
  all[taskId] = { key, stage };
  writeFileSync(movedFile(), `${JSON.stringify(all, null, 2)}\n`);
}

const moving = new Set<string>();

/**
 * Moves a task's ticket to the status Settings → Jira gives for this step, once: not back to an
 * earlier step, not out of a done status, and not if your Jira doesn't allow the move from where
 * it is (left as it is, and noted in daemon.log). Opening a pull request also links it, if set.
 */
export async function taskStep(taskId: string, key: string | null, stage: Stage, prUrl?: string): Promise<void> {
  if (!key || !KEY_RE.test(key) || moving.has(taskId)) return;
  const c = readConfig(file());
  if (!c) return;
  const target = c.moves[stage];
  const link = stage === "review" && c.moves.linkPr && prUrl;
  if (!target && !link) return;
  const before = readMoved()[taskId];
  if (before?.key === key && RANK[before.stage] >= RANK[stage]) return;
  moving.add(taskId);
  try {
    const o = await ops();
    if (target) {
      const now = await transitions(key);
      const same = (s: string) => s.trim().toLowerCase() === target.toLowerCase();
      if (now.statusCategory !== "done" && !same(now.status)) {
        const move = now.transitions.find((t) => same(t.to));
        if (move) await o.transition(key, move.id);
        else console.log(`[jira] a ticket wasn't moved for step "${stage}": its workflow has no move to that status from where it is`);
      }
    }
    if (link) await o.link(key, prUrl, `Pull request ${prUrl.replace(/^https:\/\/[^/]+\//, "")}`);
    recordMoved(taskId, key, stage);
  } catch (e) {
    // Not recorded: tried again at the next step or read. Only the kind of failure is noted:
    // a message from Atlassian's tools could quote the ticket.
    const m = e instanceof Error ? e.message : "unknown";
    console.log(`[jira] moving a ticket for step "${stage}" failed: ${m.startsWith("Jira: ") ? "Jira said no" : m}`);
  } finally {
    moving.delete(taskId);
  }
}

/** A read of a task's pull requests (ship.status): moves its ticket on when one opens, or all are merged. */
export function taskPrs(taskId: string, key: string | null, ship: ShipStatus): Promise<void> {
  if (!key) return Promise.resolve();
  const prs = ship.repos.flatMap((r) => (r.pr ? [r.pr] : []));
  if (!prs.length) return Promise.resolve();
  if (prs.every((p) => p.state === "merged")) return taskStep(taskId, key, "done");
  const open = prs.find((p) => p.state === "open");
  return open ? taskStep(taskId, key, "review", open.url) : Promise.resolve();
}

/** Plain text as Jira's rich text: a paragraph per blank-line-separated block, its lines kept. */
export function textToAdf(text: string): unknown {
  const paragraphs = text.split(/\n{2,}/).map((p) => p.replace(/\s+$/, "")).filter(Boolean);
  return {
    type: "doc",
    version: 1,
    content: paragraphs.map((p) => ({
      type: "paragraph",
      content: p.split("\n").flatMap((line, i) => [...(i ? [{ type: "hardBreak" }] : []), ...(line ? [{ type: "text", text: line }] : [])]),
    })),
  };
}

/** A field's text: plain strings as they are, Jira's rich text (ADF) as Markdown-ish text. */
export function fieldText(v: unknown): string {
  if (typeof v === "string") return v.trim();
  if (!v || typeof v !== "object") return "";
  return adfText(v).replace(/\n{3,}/g, "\n\n").trim();
}

type Node = { type?: string; text?: string; content?: Node[]; attrs?: Record<string, unknown>; marks?: { type?: string; attrs?: Record<string, unknown> }[] };

function adfText(raw: unknown, depth = 0): string {
  const n = raw as Node;
  const kids = (sep = "") => (n.content ?? []).map((c) => adfText(c, depth)).join(sep);
  switch (n.type) {
    case "doc":
      return kids();
    case "text": {
      let t = n.text ?? "";
      for (const m of n.marks ?? []) {
        if (m.type === "code") t = `\`${t}\``;
        else if (m.type === "strong") t = `**${t}**`;
        else if (m.type === "em") t = `_${t}_`;
        else if (m.type === "link" && typeof m.attrs?.href === "string" && m.attrs.href !== t) t = `[${t}](${m.attrs.href})`;
      }
      return t;
    }
    case "paragraph":
      return `${kids()}\n\n`;
    case "heading":
      return `${"#".repeat(Math.min(6, Number(n.attrs?.level) || 2))} ${kids()}\n\n`;
    case "hardBreak":
      return "\n";
    case "bulletList":
    case "orderedList": {
      const ordered = n.type === "orderedList";
      const items = (n.content ?? []).map((li, i) => {
        const body = (li.content ?? []).map((c) => adfText(c, depth + 1)).join("").trim().replace(/\n/g, `\n${"  ".repeat(depth + 1)}`);
        return `${"  ".repeat(depth)}${ordered ? `${i + 1}.` : "-"} ${body}`;
      });
      return `${items.join("\n")}\n\n`;
    }
    case "taskList":
      return `${(n.content ?? []).map((t) => `${"  ".repeat(depth)}- [${t.attrs?.state === "DONE" ? "x" : " "}] ${(t.content ?? []).map((c) => adfText(c, depth + 1)).join("").trim()}`).join("\n")}\n\n`;
    case "codeBlock":
      return `\`\`\`${typeof n.attrs?.language === "string" ? n.attrs.language : ""}\n${kids()}\n\`\`\`\n\n`;
    case "blockquote":
      return `${kids().trim().replace(/^/gm, "> ")}\n\n`;
    case "rule":
      return "---\n\n";
    case "mention":
      return String(n.attrs?.text ?? "@someone");
    case "emoji":
      return String(n.attrs?.text ?? n.attrs?.shortName ?? "");
    case "inlineCard":
    case "blockCard":
      return typeof n.attrs?.url === "string" ? n.attrs.url : "";
    case "status":
      return `[${String(n.attrs?.text ?? "")}]`;
    case "date":
      return n.attrs?.timestamp ? new Date(Number(n.attrs.timestamp)).toISOString().slice(0, 10) : "";
    case "table":
      return `${(n.content ?? []).map((row) => `| ${(row.content ?? []).map((cell) => (cell.content ?? []).map((c) => adfText(c, depth)).join(" ").replace(/\s+/g, " ").trim()).join(" | ")} |`).join("\n")}\n\n`;
    case "mediaSingle":
    case "mediaGroup":
    case "media":
      return "(attachment)\n\n";
    default:
      return kids();
  }
}
