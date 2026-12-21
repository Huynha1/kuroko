// Jira Cloud: the tickets assigned to you, for the Issues page, one ticket's text and comments,
// for reading it and "Start task". What it changes in Jira, as you: a comment you post, a status
// you pick, and (if turned on in Settings → Jira) a task's ticket moving along as the task does
// (started, pull request opened, merged) with its pull request linked. Editing or creating
// tickets is left to Claude, through the Jira MCP server if you have one.
//
// - The site and email live only on this Mac, in ~/.agent-orchestrator/jira.json, written by
//   Settings → Jira. The API token is in the Keychain (service "kuroko-jira"), written through
//   `security -i`'s stdin like the gateway keys, and only ever sent to that site.
// - Requests go through gatewayFetch: a short-lived Node that trusts the Mac's certificates, so
//   a work network that inspects HTTPS works as it does for Claude Code.
// - Never logged: the token, ticket text, or the site's address.

import { existsSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { claudeEnv, gatewayFetch } from "./gateway.ts";
import { theKeychain } from "./portkeyGateways.ts";
import { STATE_DIR, type JiraComment, type JiraIssue, type JiraIssueDetail, type JiraMoves, type JiraStatus, type JiraTransitions, type ShipStatus } from "./protocol.ts";

const FILE = join(STATE_DIR, "jira.json");
const SERVICE = "kuroko-jira";
const TIMEOUT_MS = 20_000;

interface Config {
  site: string;
  email: string;
  savedAt: string;
  moves: JiraMoves;
}

const NO_MOVES: JiraMoves = { start: null, review: null, done: null, linkPr: false };

function movesOf(raw: unknown): JiraMoves {
  const m = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const name = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim().slice(0, 100) : null);
  return { start: name(m.start), review: name(m.review), done: name(m.done), linkPr: m.linkPr === true };
}

function readConfig(file = FILE): Config | null {
  try {
    const c = JSON.parse(readFileSync(file, "utf8")) as Partial<Config>;
    return typeof c.site === "string" && typeof c.email === "string" ? { site: c.site, email: c.email, savedAt: c.savedAt ?? "", moves: movesOf(c.moves) } : null;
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

async function signedIn(): Promise<{ site: string; email: string; token: string }> {
  const c = readConfig(file());
  const token = c && (await theKeychain().get(SERVICE));
  if (!c || !token) throw new Error("Jira isn't connected. Connect it in Settings → Jira.");
  return { site: c.site, email: c.email, token };
}

export async function status(): Promise<JiraStatus> {
  const c = readConfig(file());
  if (!c) return { connected: false, site: null, email: null, tokenLast4: null, savedAt: null, refused: false, moves: NO_MOVES };
  const token = await theKeychain().get(SERVICE);
  return { connected: !!token, site: c.site, email: c.email, tokenLast4: token ? token.slice(-4) : null, savedAt: c.savedAt || null, refused: !!token && refused, moves: c.moves };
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
  await theKeychain().set(SERVICE, token);
  refused = false;
  // Reconnecting keeps the moves set before.
  writeConfig({ site, email, savedAt: new Date().toISOString(), moves: readConfig(file())?.moves ?? NO_MOVES });
  return status();
}

/** Forgets the site and removes the token from the Keychain. */
export async function disconnect(): Promise<void> {
  await theKeychain().remove(SERVICE);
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
  };
}

const LIST_FIELDS = ["summary", "status", "priority", "issuetype", "project", "updated"];

/** Your open tickets (not in a done status), most recently changed first. */
export async function myIssues(): Promise<JiraIssue[]> {
  const { site, email, token } = await signedIn();
  const out: JiraIssue[] = [];
  let next: string | undefined;
  // Up to 200, in pages of 100 (the enhanced search pages by token).
  for (let page = 0; page < 2; page++) {
    const r = obj(
      await callSaved(site, email, token, "POST", "/rest/api/3/search/jql", {
        jql: "assignee = currentUser() AND statusCategory != Done ORDER BY updated DESC",
        fields: LIST_FIELDS,
        maxResults: 100,
        ...(next ? { nextPageToken: next } : {}),
      }),
    );
    for (const i of Array.isArray(r.issues) ? r.issues : []) {
      const issue = issueOf(i, site);
      if (issue) out.push(issue);
    }
    next = strOf(r.nextPageToken) ?? undefined;
    if (!next || r.isLast === true) break;
  }
  return out;
}

/** One ticket, with its description and acceptance criteria as plain text. */
export async function issue(key: string): Promise<JiraIssueDetail> {
  if (!KEY_RE.test(key)) throw new Error("Not a ticket key.");
  const { site, email, token } = await signedIn();
  const r = obj(await callSaved(site, email, token, "GET", `/rest/api/3/issue/${encodeURIComponent(key)}?expand=names`));
  const base = issueOf(r, site);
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
  const id = strOf(c.id);
  if (!id) return null;
  return { id, author: strOf(obj(c.author).displayName) ?? "Someone", created: strOf(c.created) ?? "", body: fieldText(c.body) };
}

/** Posts a comment on a ticket, as you: its paragraphs and lines kept, as plain text. */
export async function addComment(key: string, raw: string): Promise<JiraComment> {
  if (!KEY_RE.test(key)) throw new Error("Not a ticket key.");
  const text = raw.trim();
  if (!text) throw new Error("Write a comment first.");
  if (text.length > 30_000) throw new Error("That comment is too long for Jira.");
  const { site, email, token } = await signedIn();
  const r = await callSaved(site, email, token, "POST", `/rest/api/3/issue/${encodeURIComponent(key)}/comment`, { body: textToAdf(text) });
  const c = commentOf(r);
  if (!c) throw new Error("Jira didn't say whether the comment was posted. Check the ticket in Jira.");
  return c;
}

const KEY_RE = /^[A-Za-z][A-Za-z0-9_]*-\d+$/;
const categoryOf = (raw: unknown): "todo" | "doing" | "done" => {
  const k = strOf(obj(raw).key);
  return k === "new" ? "todo" : k === "done" ? "done" : "doing";
};

/** A ticket's status, and the moves Jira allows from it (its workflow decides). */
export async function transitions(key: string): Promise<JiraTransitions> {
  if (!KEY_RE.test(key)) throw new Error("Not a ticket key.");
  const { site, email, token } = await signedIn();
  const k = encodeURIComponent(key);
  const [issueRaw, listRaw] = await Promise.all([
    callSaved(site, email, token, "GET", `/rest/api/3/issue/${k}?fields=status`),
    callSaved(site, email, token, "GET", `/rest/api/3/issue/${k}/transitions`),
  ]);
  const st = obj(obj(obj(issueRaw).fields).status);
  const list = Array.isArray(obj(listRaw).transitions) ? (obj(listRaw).transitions as unknown[]) : [];
  return {
    status: strOf(st.name) ?? "",
    statusCategory: categoryOf(st.statusCategory),
    transitions: list.flatMap((raw) => {
      const t = obj(raw);
      const id = strOf(t.id);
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
  const { site, email, token } = await signedIn();
  await callSaved(site, email, token, "POST", `/rest/api/3/issue/${encodeURIComponent(key)}/transitions`, { transition: { id } });
  return transitions(key);
}

/** Every status name your Jira has, for Settings → Jira's suggestions. */
export async function statusNames(): Promise<string[]> {
  const { site, email, token } = await signedIn();
  const r = await callSaved(site, email, token, "GET", "/rest/api/3/status");
  const names = new Set<string>();
  for (const s of Array.isArray(r) ? r : []) {
    const n = strOf(obj(s).name);
    if (n) names.add(n);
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
    const { site, email, token } = await signedIn();
    const k = encodeURIComponent(key);
    if (target) {
      const now = await transitions(key);
      const same = (s: string) => s.trim().toLowerCase() === target.toLowerCase();
      if (now.statusCategory !== "done" && !same(now.status)) {
        const move = now.transitions.find((t) => same(t.to));
        if (move) await callSaved(site, email, token, "POST", `/rest/api/3/issue/${k}/transitions`, { transition: { id: move.id } });
        else console.log(`[jira] a ticket wasn't moved for step "${stage}": its workflow has no move to that status from where it is`);
      }
    }
    if (link) {
      // globalId: linking the same pull request again updates the link instead of adding one.
      await callSaved(site, email, token, "POST", `/rest/api/3/issue/${k}/remotelink`, {
        globalId: prUrl,
        object: { url: prUrl, title: `Pull request ${prUrl.replace(/^https:\/\/[^/]+\//, "")}` },
      });
    }
    recordMoved(taskId, key, stage);
  } catch (e) {
    // Not recorded: tried again at the next step or read. The message never holds ticket text.
    console.log(`[jira] moving a ticket for step "${stage}" failed: ${e instanceof Error ? e.message : "unknown"}`);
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
