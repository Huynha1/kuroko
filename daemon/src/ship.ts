// The git state of a task's repos, for the header: the branch, what isn't
// committed or pushed, and the branch's pull request (read with `gh`). Agents
// commit, push and open pull requests themselves, when the user asks them to.

import { execFile, spawn } from "node:child_process";
import { relative } from "node:path";
import { promisify } from "node:util";
import { checkOf, mergeStateOf } from "./checks.ts";
import * as db from "./db.ts";
import { butNot, leftOut, only } from "./leftOut.ts";
import { baseRef } from "./tasks.ts";
import type { GhState, IncomingCommits, PullRequest, ShipRepo, ShipStatus, Task, TaskRepo } from "./protocol.ts";

const run = promisify(execFile);

export async function git(cwd: string, ...args: string[]): Promise<string> {
  const { stdout } = await run("git", ["-C", cwd, ...args], { maxBuffer: 64 * 1024 * 1024 });
  return stdout.trim();
}

/** The first useful line of a failed command (git's and gh's own words). */
export function failure(err: unknown): string {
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

export async function gh(cwd: string, ...args: string[]): Promise<string> {
  const path = await findGh();
  if (!path) throw new Error("gh isn't installed.");
  const { stdout } = await run(path, args, { cwd, maxBuffer: 8 * 1024 * 1024 });
  return stdout.trim();
}

// `gh auth status` asks GitHub, which can take a second or two: a "ready" answer is kept for a
// few minutes, and the quick reads (local git only) use the last answer rather than wait for one.
let ghKnown: { state: GhState; at: number } | null = null;
const GH_FRESH_MS = 5 * 60_000;

export async function ghState(): Promise<GhState> {
  if (ghKnown?.state === "ready" && Date.now() - ghKnown.at < GH_FRESH_MS) return "ready";
  const path = await findGh();
  let state: GhState;
  if (!path) state = "missing";
  else {
    try {
      await run(path, ["auth", "status"]);
      state = "ready";
    } catch {
      ghPath = null; // look again next time (it may have just been set up)
      state = "logged-out";
    }
  }
  ghKnown = { state, at: Date.now() };
  return state;
}

async function pullRequest(cwd: string, branch: string): Promise<PullRequest | null> {
  try {
    return (await pullRequestWithHead(cwd, branch))?.pr ?? null;
  } catch {
    return null; // an earlier branch's: not shown this time
  }
}

/** Not a GitHub repo (or gh can't read it at all): "no pull request", not a failure to report. */
const notGitHub = (e: unknown) => /not a git(hub)? repo|none of the git remotes|no git remotes|could not determine|not found: repository/i.test(e instanceof Error ? e.message : String(e));

/**
 * A branch's pull request, and the commit it was last at (its head when merged). Null: it has
 * none. Throws when GitHub couldn't be asked (busy, offline, rate-limited): that's not "none".
 */
async function pullRequestWithHead(cwd: string, branch: string): Promise<{ pr: PullRequest; head: string } | null> {
  try {
    const list = JSON.parse(await gh(cwd, "pr", "list", "--head", branch, "--state", "all", "--limit", "1", "--json", "number,url,state,isDraft,title,headRefOid,statusCheckRollup,mergeStateStatus")) as {
      number: number;
      url: string;
      state: string;
      isDraft: boolean;
      title: string;
      headRefOid?: string;
      statusCheckRollup?: Record<string, unknown>[];
      mergeStateStatus?: string;
    }[];
    const pr = list[0];
    if (!pr) return null;
    const state = pr.state === "MERGED" ? "merged" : pr.state === "CLOSED" ? "closed" : pr.isDraft ? "draft" : "open";
    // Checks matter while it's open: the git bar shows them, and offers to fix real failures.
    const checks = state === "open" || state === "draft" ? (pr.statusCheckRollup ?? []).map(checkOf) : undefined;
    return { pr: { number: pr.number, url: pr.url, state, title: pr.title, branch, ...(checks ? { checks, mergeState: mergeStateOf(pr.mergeStateStatus) } : {}) }, head: pr.headRefOid ?? "" };
  } catch (e) {
    if (notGitHub(e)) return null;
    throw e;
  }
}

/** Brings origin/<base> up to date (at most every minute per repo, 15 s cap; offline is fine). */
const lastFetch = new Map<string, number>();
async function fetchBase(cwd: string, base: string) {
  const key = `${cwd}\0${base}`;
  if (Date.now() - (lastFetch.get(key) ?? 0) < 60_000) return;
  lastFetch.set(key, Date.now());
  await run("git", ["-C", cwd, "fetch", "--quiet", "origin", base], { timeout: 15_000 }).catch(() => {});
}

// ── Status ──────────────────────────────────────────────────────────────────

/**
 * Per working copy, the commit whose pull request was merged (from the last full read).
 * While the branch is still at it, the base's new commits are that merge (a merge commit,
 * or the squashed copy of this work), not something to rebase onto: "behind" stays 0.
 */
const mergedAt = new Map<string, string>();

/**
 * Each repo of the task: its branch, changes, what's pushed, and its PR. Without
 * `prs`, the PR isn't looked up (a quick, local-only read for frequent refreshes).
 */
export async function status(taskId: string, prs = true): Promise<ShipStatus> {
  const task = requireTask(taskId);
  // A quick read doesn't use GitHub: the last answer about it will do (asked once, if never).
  const gh = prs || !ghKnown ? await ghState() : ghKnown.state;
  // A freed copy (completed task) has no files to read.
  const repos = await Promise.all(task.repos.filter((r) => !r.freed).map((r) => repoStatus(task, r, prs && gh === "ready")));
  return { gh, repos };
}

/** How many of the base's new commits are listed at most (newest first). */
const INCOMING_MAX = 200;

/**
 * The commits on each repo's base (as last fetched) that its branch doesn't have yet,
 * newest first: what a rebase or pull would bring in. Only repos that are behind.
 */
export async function incoming(taskId: string): Promise<IncomingCommits[]> {
  const task = requireTask(taskId);
  const out: IncomingCommits[] = [];
  for (const r of task.repos.filter((r) => !r.freed)) {
    const wt = r.worktreePath;
    const base = await baseRef(wt, r.baseBranch).catch(() => "");
    if (!base.startsWith("origin/")) continue;
    // Unit and record separators: subjects can hold anything else.
    const log = await git(wt, "log", `-n${INCOMING_MAX}`, "--format=%h%x1f%s%x1f%an%x1f%cI%x1e", `HEAD..${base}`).catch(() => "");
    const commits = log
      .split("\x1e")
      .map((l) => l.trim())
      .filter(Boolean)
      .map((l) => {
        const [sha, subject, author, at] = l.split("\x1f");
        return { sha, subject: subject ?? "", author: author ?? "", at: at ?? "" };
      });
    if (!commits.length) continue;
    const total = Number(await git(wt, "rev-list", "--count", `HEAD..${base}`).catch(() => "0")) || commits.length;
    out.push({ repoId: r.repoId, name: db.getRepo(r.repoId)?.name ?? r.repoId, base: r.baseBranch, total, commits });
  }
  return out;
}

async function repoStatus(task: Task, r: TaskRepo, withPr: boolean): Promise<ShipRepo> {
  const name = db.getRepo(r.repoId)?.name ?? r.repoId;
  const out: ShipRepo = {
    repoId: r.repoId,
    name,
    folder: relative(task.folderPath, r.worktreePath),
    branch: null,
    upstream: null,
    base: r.baseBranch,
    uncommitted: 0,
    commits: 0,
    unpushed: 0,
    uncommittedAdditions: 0,
    uncommittedDeletions: 0,
    behind: 0,
    files: 0,
    additions: 0,
    deletions: 0,
    remote: null,
    pr: null,
    prs: [],
    error: null,
  };
  try {
    const wt = r.worktreePath;
    const head = await git(wt, "rev-parse", "--abbrev-ref", "HEAD");
    out.branch = head === "HEAD" ? null : head;
    if (out.branch) out.upstream = (await git(wt, "rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{upstream}").catch(() => "")) || null;
    // Files the user left out (a dev server's, say) aren't counted anywhere here.
    const skip = leftOut(r.repoId);
    const rest = butNot(skip);
    // (File by file when some are left out: git names a new folder as one entry.)
    out.uncommitted = (await git(wt, "status", "--porcelain", ...(skip.length ? ["--untracked-files=all"] : []), ...rest)).split("\n").filter(Boolean).length;
    if (skip.length) {
      const names = (s: string) => s.split("\0").filter(Boolean);
      out.leftOut = [...names(await git(wt, "diff", "HEAD", "--name-only", "-z", ...only(skip)).catch(() => "")), ...names(await git(wt, "ls-files", "--others", "--exclude-standard", "-z", ...only(skip)).catch(() => ""))];
    }
    if (out.uncommitted) {
      const unc = await git(wt, "diff", "HEAD", "--shortstat", ...rest).catch(() => "");
      out.uncommittedAdditions = Number(/(\d+) insertions?/.exec(unc)?.[1] ?? 0);
      out.uncommittedDeletions = Number(/(\d+) deletions?/.exec(unc)?.[1] ?? 0);
    }
    // The full read also brings the base branch up to date from GitHub (quietly, capped),
    // so "behind" can tell when the base has moved on. The quick reads use what was last fetched.
    if (withPr) await fetchBase(wt, r.baseBranch);
    const base = await baseRef(wt, r.baseBranch);
    const from = await git(wt, "merge-base", "HEAD", base).catch(() => "");
    if (base.startsWith("origin/")) out.behind = Number(await git(wt, "rev-list", "--count", `HEAD..${base}`).catch(() => "0")) || 0;
    // Already merged: nothing to catch up on. Either the base contains this very commit (a
    // merge commit; only for a branch pushed to its own branch, as a fresh branch with no
    // commits yet is in the base too and should catch up), or its pull request was merged
    // from it (a squash or rebase merge).
    const headSha = out.behind ? await git(wt, "rev-parse", "HEAD").catch(() => "") : "";
    if (out.behind && headSha) {
      const ownBranch = !!out.upstream && out.upstream !== base;
      const contained = ownBranch && (await git(wt, "merge-base", "--is-ancestor", "HEAD", base).then(() => true, () => false));
      if (contained || mergedAt.get(wt) === headSha) out.behind = 0;
    }
    if (from) {
      out.commits = Number(await git(wt, "rev-list", "--count", `${from}..HEAD`)) || 0;
      const stat = await git(wt, "diff", "--shortstat", from, ...rest);
      out.files = Number(/(\d+) files? changed/.exec(stat)?.[1] ?? 0);
      out.additions = Number(/(\d+) insertions?/.exec(stat)?.[1] ?? 0);
      out.deletions = Number(/(\d+) deletions?/.exec(stat)?.[1] ?? 0);
    }
    out.files += (await git(wt, "ls-files", "--others", "--exclude-standard", ...rest)).split("\n").filter(Boolean).length;
    out.remote = (await git(wt, "remote", "get-url", "origin").catch(() => "")) || null;
    // Commits on no remote branch: pushed to the task's branch or straight to main both count.
    out.unpushed = Number(await git(wt, "rev-list", "--count", "HEAD", "--not", "--remotes").catch(() => "0")) || 0;
    if (out.branch && withPr && out.remote) {
      // Pushed under another name on GitHub (git push origin HEAD:other): its pull request is that
      // branch's. Not when it tracks the base itself (pushed straight to main).
      const remoteBranch = out.upstream?.replace(/^[^/]+\//, "") ?? null;
      const heads = [...new Set([remoteBranch && remoteBranch !== r.baseBranch ? remoteBranch : null, out.branch].filter((b): b is string => !!b))];
      let found: Awaited<ReturnType<typeof pullRequestWithHead>> = null;
      try {
        for (const h of heads) if ((found = await pullRequestWithHead(wt, h))) break;
      } catch (e) {
        // GitHub didn't answer: unknown, so the bar keeps what it knew and doesn't offer to open one.
        out.prUnknown = true;
        console.log(`[ship] a pull request lookup failed (${/HTTP \d{3}/.exec(failure(e))?.[0] ?? "no answer"}): kept as unknown`);
      }
      if (found) found.pr.branch = out.branch;
      out.pr = found?.pr ?? null;
      const sha = headSha || (await git(wt, "rev-parse", "HEAD").catch(() => ""));
      if (found?.pr.state === "merged" && sha && found.head === sha) {
        mergedAt.set(wt, sha);
        out.behind = 0;
      } else if (!out.prUnknown) mergedAt.delete(wt);
    }
    // Earlier branches' pull requests too (a chat may have opened several in turn).
    if (withPr && out.remote) {
      const others = task.branches.filter((b) => b !== out.branch && b !== r.baseBranch);
      const found = await Promise.all(others.map((b) => pullRequest(wt, b)));
      out.prs = [...(out.pr ? [out.pr] : []), ...found.filter((p): p is PullRequest => !!p)];
    }
  } catch (err) {
    out.error = failure(err);
  }
  return out;
}
