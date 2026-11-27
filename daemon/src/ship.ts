// Ship: a task's work out of the app. For each repo with changes: commit what's
// uncommitted, push the task's branch, and open a pull request with `gh` (or
// leave an open one to pick up the new commits). Messages are drafted by a
// small model from the diff, and the user edits them before anything runs.

import { execFile, spawn } from "node:child_process";
import { join, relative } from "node:path";
import { readFile } from "node:fs/promises";
import { promisify } from "node:util";
import { query } from "@anthropic-ai/claude-agent-sdk";
import * as db from "./db.ts";
import { serialized, syncTaskBranches } from "./tasks.ts";
import type { GhState, PullRequest, ShipDraft, ShipItem, ShipRepo, ShipResult, ShipStatus, ShipStep, Task, TaskRepo } from "./protocol.ts";

const run = promisify(execFile);

async function git(cwd: string, ...args: string[]): Promise<string> {
  const { stdout } = await run("git", ["-C", cwd, ...args], { maxBuffer: 64 * 1024 * 1024 });
  return stdout.trim();
}

/** The first useful line of a failed command (git's and gh's own words). */
function failure(err: unknown): string {
  const e = err as { stderr?: string; stdout?: string; message?: string };
  const text = `${e.stderr ?? ""}\n${e.stdout ?? ""}`.trim() || e.message || String(err);
  const lines = text.split("\n").map((l) => l.trim()).filter((l) => l && !/^hint:/.test(l));
  return (lines.find((l) => /^(error|fatal|!|remote:)/i.test(l)) ?? lines[0] ?? "It failed.").replace(/^(error|fatal): /i, "");
}

function requireTask(taskId: string): Task {
  const task = db.getTask(taskId);
  if (!task) throw new Error("Task not found");
  return task;
}

// ── gh ──────────────────────────────────────────────────────────────────────

/** Where `gh` is (found once through a login shell, as Finder-started apps lack the shell's PATH). */
let ghPath: Promise<string | null> | null = null;
function findGh(): Promise<string | null> {
  ghPath ??= new Promise((resolve) => {
    const child = spawn(process.env.SHELL || "/bin/zsh", ["-lc", "command -v gh"], { stdio: ["ignore", "pipe", "ignore"] });
    let out = "";
    child.stdout.on("data", (d: Buffer) => (out += d.toString()));
    child.on("error", () => resolve(null));
    child.on("close", () => resolve(out.trim().split("\n")[0] || null));
  });
  return ghPath;
}

async function gh(cwd: string, ...args: string[]): Promise<string> {
  const path = await findGh();
  if (!path) throw new Error("gh isn't installed.");
  const { stdout } = await run(path, args, { cwd, maxBuffer: 8 * 1024 * 1024 });
  return stdout.trim();
}

async function ghState(): Promise<GhState> {
  const path = await findGh();
  if (!path) return "missing";
  try {
    await run(path, ["auth", "status"]);
    return "ready";
  } catch {
    ghPath = null; // look again next time (it may have just been set up)
    return "logged-out";
  }
}

async function pullRequest(cwd: string, branch: string): Promise<PullRequest | null> {
  try {
    const list = JSON.parse(await gh(cwd, "pr", "list", "--head", branch, "--state", "all", "--limit", "1", "--json", "number,url,state,isDraft,title")) as {
      number: number;
      url: string;
      state: string;
      isDraft: boolean;
      title: string;
    }[];
    const pr = list[0];
    if (!pr) return null;
    const state = pr.state === "MERGED" ? "merged" : pr.state === "CLOSED" ? "closed" : pr.isDraft ? "draft" : "open";
    return { number: pr.number, url: pr.url, state, title: pr.title };
  } catch {
    return null; // not a GitHub repo, offline, …: no PR shown
  }
}

// ── Status ──────────────────────────────────────────────────────────────────

/** What each repo of the task would ship: its changes, what's pushed, and its PR. */
export async function status(taskId: string): Promise<ShipStatus> {
  const task = requireTask(taskId);
  const gh = await ghState();
  const repos = await Promise.all(task.repos.map((r) => repoStatus(task, r, gh === "ready")));
  return { gh, repos };
}

async function repoStatus(task: Task, r: TaskRepo, withPr: boolean): Promise<ShipRepo> {
  const name = db.getRepo(r.repoId)?.name ?? r.repoId;
  const out: ShipRepo = {
    repoId: r.repoId,
    name,
    folder: relative(task.folderPath, r.worktreePath),
    branch: null,
    base: r.baseBranch,
    uncommitted: 0,
    commits: 0,
    unpushed: 0,
    files: 0,
    additions: 0,
    deletions: 0,
    remote: null,
    pr: null,
    error: null,
  };
  try {
    const wt = r.worktreePath;
    const head = await git(wt, "rev-parse", "--abbrev-ref", "HEAD");
    out.branch = head === "HEAD" ? null : head;
    out.uncommitted = (await git(wt, "status", "--porcelain")).split("\n").filter(Boolean).length;
    const from = await git(wt, "merge-base", "HEAD", r.baseBranch).catch(() => "");
    if (from) {
      out.commits = Number(await git(wt, "rev-list", "--count", `${from}..HEAD`)) || 0;
      const stat = await git(wt, "diff", "--shortstat", from);
      out.files = Number(/(\d+) files? changed/.exec(stat)?.[1] ?? 0);
      out.additions = Number(/(\d+) insertions?/.exec(stat)?.[1] ?? 0);
      out.deletions = Number(/(\d+) deletions?/.exec(stat)?.[1] ?? 0);
    }
    out.files += (await git(wt, "ls-files", "--others", "--exclude-standard")).split("\n").filter(Boolean).length;
    out.remote = (await git(wt, "remote", "get-url", "origin").catch(() => "")) || null;
    if (out.branch) {
      const upstream = await git(wt, "rev-parse", "--abbrev-ref", "@{upstream}").catch(() => "");
      out.unpushed = upstream ? Number(await git(wt, "rev-list", "--count", `${upstream}..HEAD`)) || 0 : out.commits;
      if (withPr && out.remote) out.pr = await pullRequest(wt, out.branch);
    }
  } catch (err) {
    out.error = failure(err);
  }
  return out;
}

// ── Drafts ──────────────────────────────────────────────────────────────────

const DRAFT_SYSTEM = [
  "You write git commit messages and pull request descriptions for a developer.",
  'Reply with only JSON: {"commit": string, "title": string, "body": string}.',
  "commit: a message for the uncommitted changes, in the style of the repo's recent commits: a subject under 72 characters, then optionally a blank line and a few lines on what and why.",
  "title: the pull request's title, under 72 characters, for all of the branch's changes.",
  "body: the pull request's description in Markdown: one short paragraph on what changed and why, then a short bulleted list of the main changes. No 'Summary' heading.",
  "Describe only what the diff and messages show; don't invent details.",
].join(" ");

/** Commit message, PR title and description for each repo, drafted by a small model from its changes. */
export async function draft(taskId: string, repoIds: string[]): Promise<ShipDraft[]> {
  const task = requireTask(taskId);
  return Promise.all(task.repos.filter((r) => repoIds.includes(r.repoId)).map((r) => draftRepo(task, r)));
}

async function draftRepo(task: Task, r: TaskRepo): Promise<ShipDraft> {
  const name = db.getRepo(r.repoId)?.name ?? r.repoId;
  const fallback: ShipDraft = { repoId: r.repoId, commit: task.title, title: task.title, body: "" };
  try {
    const wt = r.worktreePath;
    const from = (await git(wt, "merge-base", "HEAD", r.baseBranch).catch(() => "")) || "HEAD";
    const recent = await git(wt, "log", "-8", "--format=%s", r.baseBranch).catch(() => "");
    const onBranch = await git(wt, "log", "--format=%s%n%b", `${from}..HEAD`).catch(() => "");
    const uncommitted = await git(wt, "diff", "HEAD");
    const all = await git(wt, "diff", from);
    const added = (await git(wt, "ls-files", "--others", "--exclude-standard")).split("\n").filter(Boolean);
    // New files aren't in git's diff: their start goes in as added lines.
    let fresh = "";
    for (const f of added.slice(0, 20)) {
      const text = await readFile(join(wt, f), "utf8").catch(() => "");
      if (text && !text.includes("\0")) fresh += `\n+++ new file ${f}\n${text.slice(0, 1500).split("\n").map((l) => "+" + l).join("\n")}`;
    }
    const prompt = [
      `Task: ${task.title}${task.ticketKey ? ` (ticket ${task.ticketKey})` : ""}`,
      `Repo: ${name}, branch from ${r.baseBranch}`,
      recent && `Recent commits on ${r.baseBranch} (for style):\n${recent}`,
      onBranch.trim() && `Commits already on this branch:\n${onBranch.trim().slice(0, 3000)}`,
      added.length && `New files not committed yet: ${added.slice(0, 50).join(", ")}`,
      `Uncommitted changes (for the commit message):\n${clip(uncommitted + fresh, 14_000) || "(none)"}`,
      `All the branch's changes (for the pull request):\n${clip(all + fresh, 14_000)}`,
    ]
      .filter(Boolean)
      .join("\n\n");
    const reply = await ask(prompt, task.folderPath);
    const json = JSON.parse(/\{[\s\S]*\}/.exec(reply)?.[0] ?? "{}") as Partial<Record<"commit" | "title" | "body", string>>;
    return {
      repoId: r.repoId,
      commit: json.commit?.trim() || fallback.commit,
      title: json.title?.trim().slice(0, 120) || fallback.title,
      body: json.body?.trim() || fallback.body,
    };
  } catch {
    return fallback;
  }
}

function clip(s: string, n: number): string {
  return s.length > n ? `${s.slice(0, n)}\n… (cut short)` : s;
}

/** One answer from Haiku: no tools, settings or MCP servers, nothing saved (like titles). */
async function ask(prompt: string, cwd: string): Promise<string> {
  const q = query({
    prompt,
    options: { cwd, model: "haiku", systemPrompt: DRAFT_SYSTEM, tools: [], settingSources: [], strictMcpConfig: true, mcpServers: {}, maxTurns: 1, persistSession: false },
  });
  let text = "";
  for await (const msg of q) if (msg.type === "result" && msg.subtype === "success") text = msg.result;
  return text;
}

// ── Running it ─────────────────────────────────────────────────────────────

const running = new Set<string>();

/**
 * Ships the chosen repos, one after another: commit (if there's anything
 * uncommitted), push, then open a pull request (or keep the open one, which the
 * push updates). `progress` reports each step as it starts.
 */
export async function ship(taskId: string, items: ShipItem[], progress: (repoId: string, step: ShipStep) => void): Promise<ShipResult[]> {
  requireTask(taskId);
  if (running.has(taskId)) throw new Error("This task is already being shipped.");
  running.add(taskId);
  try {
    // A repo with changes but no branch yet gets the task's branch first.
    await serialized(() => syncTaskBranches(taskId));
    const task = requireTask(taskId);
    const ghReady = (await ghState()) === "ready";
    const results: ShipResult[] = [];
    for (const item of items) {
      const r = task.repos.find((x) => x.repoId === item.repoId);
      if (!r) continue;
      results.push(await shipRepo(r, item, ghReady, (step) => progress(item.repoId, step)));
    }
    return results;
  } finally {
    running.delete(taskId);
  }
}

async function shipRepo(r: TaskRepo, item: ShipItem, ghReady: boolean, step: (s: ShipStep) => void): Promise<ShipResult> {
  const wt = r.worktreePath;
  const result: ShipResult = { repoId: r.repoId, ok: false, committed: false, pushed: false, pr: null, note: null, error: null };
  let at: ShipStep = "commit";
  try {
    const head = await git(wt, "rev-parse", "--abbrev-ref", "HEAD");
    if (head === "HEAD") throw new Error("No branch yet: this repo has no changes.");
    const branch = head;

    if ((await git(wt, "status", "--porcelain")).trim()) {
      const message = item.commitMessage?.trim();
      if (!message) throw new Error("Write a commit message for the uncommitted changes.");
      step((at = "commit"));
      await git(wt, "add", "-A");
      await git(wt, "commit", "-m", message);
      result.committed = true;
    }

    if (!(await git(wt, "remote", "get-url", "origin").catch(() => ""))) throw new Error("This repo has no remote (origin) to push to.");
    step((at = "push"));
    await git(wt, "push", "-u", "origin", branch);
    result.pushed = true;

    if (!ghReady) {
      result.ok = true;
      result.note = "Pushed. To open the pull request from here, install gh and run gh auth login.";
      step("done");
      return result;
    }
    step((at = "pr"));
    const existing = await pullRequest(wt, branch);
    if (existing && (existing.state === "open" || existing.state === "draft")) {
      result.pr = existing;
      result.note = "Pushed to its open pull request.";
    } else {
      const args = ["pr", "create", "--base", item.base || r.baseBranch, "--head", branch, "--title", item.title.trim() || branch, "--body", item.body ?? ""];
      if (item.draft) args.push("--draft");
      await gh(wt, ...args);
      result.pr = await pullRequest(wt, branch);
    }
    result.ok = true;
    step("done");
  } catch (err) {
    const why = failure(err);
    // Pushed to a remote gh doesn't know as GitHub (another host, a plain git server): fine, just no PR.
    if (at === "pr" && /known GitHub host|not a git repository.*github|no git remotes/i.test(why)) {
      result.ok = true;
      result.note = "Pushed. Its remote isn't on GitHub (as gh knows it), so no pull request was opened.";
      step("done");
      return result;
    }
    const said = /non-fast-forward|fetch first|\[rejected\]/i.test(why)
      ? "the remote's branch has commits this one doesn't. Pull (or rebase) them in first, e.g. ask the chat to."
      : why;
    result.error = `${at === "commit" ? "Commit" : at === "push" ? "Push" : "Pull request"}: ${said}`;
    step("failed");
  }
  return result;
}
