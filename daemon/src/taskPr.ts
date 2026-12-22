// The Pull request tab in a task's side panel: each repo's pull request for the task's branch, in
// full (description, checks, reviews, comments), and what you can do to it (ready / draft, comment,
// ask for reviewers, re-run failed checks, update the branch, merge, close / reopen). All through `gh`,
// read when the tab opens or something changes; nothing in the background.

import { homedir } from "node:os";
import * as db from "./db.ts";
import { checkOf, failedRunIds, markRequired, mergeStateOf } from "./checks.ts";
import { failure, gh, ghState, git } from "./ship.ts";
import { linkedPrs } from "./prLinks.ts";
import type { GhState, Task, TaskPr, TaskPrAction, TaskPrCheck, TaskRepo } from "./protocol.ts";

const FIELDS =
  "number,url,title,body,state,isDraft,baseRefName,headRefName,mergeable,mergeStateStatus,reviewDecision,author,statusCheckRollup,reviews,comments,additions,deletions,changedFiles,reviewRequests,autoMergeRequest,createdAt";

function requireTask(taskId: string): Task {
  const task = db.getTask(taskId);
  if (!task) throw new Error("Task not found");
  return task;
}

function repoPath(repoId: string): string {
  const repo = db.getRepo(repoId);
  if (!repo) throw new Error("Repo not found");
  return repo.repoPath;
}

const str = (v: unknown): string => (typeof v === "string" ? v : "");
const loginOf = (v: unknown): string => str((v as { login?: unknown } | null)?.login);

/** One check of the rollup: a check run (status, conclusion) or a commit status (state). */
export { failedRunIds } from "./checks.ts";

/**
 * The checks the repo requires before merging (one small request). gh exits non-zero while a
 * check fails or runs, with the list still printed; "no required checks" means none. Null: gh
 * couldn't say (an older gh without --json for this, offline…).
 */
async function requiredChecks(cwd: string, n: string, where: string[]): Promise<{ name: string; workflow: string }[] | null> {
  let out: string;
  try {
    out = await gh(cwd, "pr", "checks", n, ...where, "--required", "--json", "name,workflow");
  } catch (e) {
    out = String((e as { stdout?: unknown }).stdout ?? "").trim();
    if (!out) return /no required checks/i.test(failure(e)) ? [] : null;
  }
  try {
    const list = JSON.parse(out) as unknown;
    return Array.isArray(list) ? list.map((r) => ({ name: str((r as { name?: unknown }).name), workflow: str((r as { workflow?: unknown }).workflow) })).filter((r) => r.name) : null;
  } catch {
    return null;
  }
}

function withRequired(pr: TaskPr, required: { name: string; workflow: string }[] | null): TaskPr {
  const marked = markRequired(pr.checks, required);
  return { ...pr, ...marked };
}

export function parsePr(repoId: string, repoName: string, raw: Record<string, unknown>, inline: unknown[]): TaskPr {
  const state = str(raw.state);
  const checks = (Array.isArray(raw.statusCheckRollup) ? raw.statusCheckRollup : []).map((c) => checkOf(c as Record<string, unknown>));
  return {
    repoId,
    repoName,
    number: Number(raw.number),
    url: str(raw.url),
    title: str(raw.title),
    body: str(raw.body),
    state: state === "MERGED" ? "merged" : state === "CLOSED" ? "closed" : raw.isDraft ? "draft" : "open",
    author: loginOf(raw.author),
    base: str(raw.baseRefName),
    branch: str(raw.headRefName),
    createdAt: str(raw.createdAt),
    additions: Number(raw.additions) || 0,
    deletions: Number(raw.deletions) || 0,
    changedFiles: Number(raw.changedFiles) || 0,
    review: raw.reviewDecision === "APPROVED" ? "approved" : raw.reviewDecision === "CHANGES_REQUESTED" ? "changes" : raw.reviewDecision === "REVIEW_REQUIRED" ? "waiting" : null,
    mergeable: raw.mergeable === "MERGEABLE" ? "yes" : raw.mergeable === "CONFLICTING" ? "conflicts" : "unknown",
    behind: raw.mergeStateStatus === "BEHIND",
    mergeState: mergeStateOf(raw.mergeStateStatus),
    requiredKnown: false,
    autoMerge: !!raw.autoMergeRequest,
    checks,
    reviewRequests: (Array.isArray(raw.reviewRequests) ? raw.reviewRequests : []).map((r) => loginOf(r) || str((r as { name?: unknown }).name)).filter(Boolean),
    reviews: (Array.isArray(raw.reviews) ? raw.reviews : [])
      .map((r) => r as Record<string, unknown>)
      .filter((r) => r.state !== "PENDING")
      .map((r) => ({ author: loginOf(r.author), state: str(r.state), body: str(r.body), at: str(r.submittedAt) })),
    comments: [
      ...(Array.isArray(raw.comments) ? raw.comments : []).map((c) => c as Record<string, unknown>).map((c) => ({ author: loginOf(c.author), body: str(c.body), at: str(c.createdAt), path: null, line: null, url: str(c.url) || null })),
      ...inline.map((c) => c as Record<string, unknown>).map((c) => ({
        author: loginOf(c.user),
        body: str(c.body),
        at: str(c.created_at),
        path: str(c.path) || null,
        line: typeof c.line === "number" ? c.line : typeof c.original_line === "number" ? c.original_line : null,
        url: str(c.html_url) || null,
      })),
    ].sort((a, b) => a.at.localeCompare(b.at)),
  };
}

/** The pull request a repo has for the task: the newest branch's first. */
async function findPr(cwd: string, task: Task, r: TaskRepo): Promise<number | null> {
  // The branch it's pushed to on GitHub first (it can differ from the local name), then the task's.
  const upstream = (await git(r.worktreePath, "rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{upstream}").catch(() => "")).replace(/^[^/]+\//, "");
  const pushedTo = upstream && upstream !== r.baseBranch ? upstream : "";
  const branches = [...new Set([pushedTo, task.branch, ...task.branches].filter((b) => b && b !== r.baseBranch))];
  for (const b of branches) {
    const list = JSON.parse(await gh(cwd, "pr", "list", "--head", b, "--state", "all", "--limit", "1", "--json", "number")) as { number: number }[];
    if (list[0]) return list[0].number;
  }
  return null;
}

export async function taskPullRequests(taskId: string): Promise<{ gh: GhState; prs: TaskPr[] }> {
  const task = requireTask(taskId);
  const state = await ghState();
  if (state !== "ready") return { gh: state, prs: [] };
  const prs = await Promise.all(
    task.repos.map(async (r): Promise<TaskPr | null> => {
      const repo = db.getRepo(r.repoId);
      if (!repo) return null;
      try {
        const n = await findPr(repo.repoPath, task, r);
        if (n === null) return null;
        const [view, inline, required] = await Promise.all([
          gh(repo.repoPath, "pr", "view", String(n), "--json", FIELDS),
          gh(repo.repoPath, "api", `repos/{owner}/{repo}/pulls/${n}/comments?per_page=100`).catch(() => "[]"),
          requiredChecks(repo.repoPath, String(n), []),
        ]);
        const comments = JSON.parse(inline) as unknown;
        return withRequired(parsePr(repo.id, repo.name, JSON.parse(view) as Record<string, unknown>, Array.isArray(comments) ? comments : []), required);
      } catch (e) {
        console.log(`[prs] couldn't read the task's pull request in a repo (${/HTTP \d{3}/.exec(failure(e))?.[0] ?? "no answer"})`);
        return null;
      }
    }),
  );
  const found = prs.filter((p): p is TaskPr => !!p);
  // And the ones linked to it by hand (not already found by branch).
  const linked = await Promise.all(
    linkedPrs(taskId)
      .filter((l) => !found.some((p) => p.url === l.url))
      .map((l) => pullRequestByRepo(l.repo, l.number).then((r) => r.prs[0] ?? null, () => null)),
  );
  return { gh: state, prs: [...found, ...linked.filter((p): p is TaskPr => !!p)] };
}

/**
 * A rebase on GitHub rewrites the branch there, leaving the task's copy on the old commits (the git
 * bar would offer to push them back). Taken before it: a function that moves the copy along after.
 * Null when the copy isn't exactly what's on GitHub (commits not pushed, files not committed,
 * another branch): then it's left alone, for the user or Claude to sort out.
 */
export async function beforeRebase(r: Pick<TaskRepo, "worktreePath">, number: number, headOf = prHead): Promise<(() => Promise<boolean>) | null> {
  const wt = r.worktreePath;
  try {
    const branch = await headOf(wt, number);
    const upstream = await git(wt, "rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{upstream}");
    if (!branch || upstream !== `origin/${branch}`) return null;
    await git(wt, "fetch", "--quiet", "origin", branch);
    const was = await git(wt, "rev-parse", "HEAD");
    const clean = async () => !(await git(wt, "status", "--porcelain")) && (await git(wt, "rev-parse", "HEAD")) === was;
    if ((await git(wt, "rev-parse", upstream)) !== was || !(await clean())) return null;
    return async () => {
      // GitHub may take a moment to move the branch.
      for (let i = 0; i < 5; i++) {
        await git(wt, "fetch", "--quiet", "origin", `+refs/heads/${branch}:refs/remotes/${upstream}`);
        if ((await git(wt, "rev-parse", upstream)) !== was) break;
        await new Promise((done) => setTimeout(done, 1000));
      }
      // Something changed here meanwhile (an agent working): left alone. --keep refuses, too,
      // rather than lose a changed file.
      if (!(await clean())) return false;
      await git(wt, "reset", "--quiet", "--keep", upstream);
      return true;
    };
  } catch {
    return null;
  }
}

async function prHead(cwd: string, number: number): Promise<string> {
  return str((JSON.parse(await gh(cwd, "pr", "view", String(number), "--json", "headRefName")) as { headRefName?: unknown }).headRefName);
}

/** Does one thing to a task's pull request. Merging and closing are confirmed in the app first. */
export async function taskPrAction(taskId: string, repoId: string, number: number, action: TaskPrAction): Promise<void> {
  const task = requireTask(taskId);
  // A pull request linked to the task by hand: by its repo on GitHub (only if it is linked to this task).
  if (repoId.startsWith("gh:")) {
    const repo = repoId.slice(3);
    if (!linkedPrs(task.id).some((l) => l.repo === repo && l.number === number)) throw new Error("That pull request isn't linked to this task.");
    await pullRequestByRepoAction(repo, number, action);
    return;
  }
  if (!task.repos.some((r) => r.repoId === repoId)) throw new Error("That repo isn't part of this task.");
  if (!Number.isInteger(number) || number <= 0) throw new Error("No pull request number.");
  const follow = action.kind === "updateBranch" ? await beforeRebase(task.repos.find((r) => r.repoId === repoId)!, number) : null;
  await runPrAction(repoPath(repoId), [], number, action);
  if (follow) await follow().catch((e) => console.log(`[prs] the task's copy wasn't moved to its rebased branch: ${failure(e).split("\n")[0].slice(0, 80)}`));
  console.log(`[prs] ${action.kind} on a task's pull request: done`);
}

/** "owner/name", as GitHub writes it: anything else is refused before gh sees it. */
const REPO_RE = /^[\w.-]+\/[\w.-]+$/;
function checkRepo(repo: string, number: number) {
  if (!REPO_RE.test(repo)) throw new Error("That isn't a GitHub repo (owner/name).");
  if (!Number.isInteger(number) || number <= 0) throw new Error("No pull request number.");
}

/** Any pull request on GitHub, by repo and number (the Pull requests page), shaped as the task tab's. */
export async function pullRequestByRepo(repo: string, number: number): Promise<{ gh: GhState; prs: TaskPr[] }> {
  checkRepo(repo, number);
  const state = await ghState();
  if (state !== "ready") return { gh: state, prs: [] };
  const n = String(number);
  try {
    const [view, inline, required] = await Promise.all([
      gh(homedir(), "pr", "view", n, "-R", repo, "--json", FIELDS),
      gh(homedir(), "api", `repos/${repo}/pulls/${n}/comments?per_page=100`).catch(() => "[]"),
      requiredChecks(homedir(), n, ["-R", repo]),
    ]);
    const comments = JSON.parse(inline) as unknown;
    return { gh: state, prs: [withRequired(parsePr(`gh:${repo}`, repo, JSON.parse(view) as Record<string, unknown>, Array.isArray(comments) ? comments : []), required)] };
  } catch (e) {
    throw new Error(failure(e));
  }
}

/** Does one thing to any pull request, by repo and number. */
export async function pullRequestByRepoAction(repo: string, number: number, action: TaskPrAction): Promise<void> {
  checkRepo(repo, number);
  await runPrAction(homedir(), ["-R", repo], number, action);
  console.log(`[prs] ${action.kind} on a pull request: done`);
}

/** The gh commands for each action; `where` names the repo when not run inside it. */
async function runPrAction(cwd: string, where: string[], number: number, action: TaskPrAction): Promise<void> {
  const n = String(number);
  try {
    switch (action.kind) {
      case "ready":
        await gh(cwd, "pr", "ready", n, ...where);
        break;
      case "draft":
        await gh(cwd, "pr", "ready", n, "--undo", ...where);
        break;
      case "comment": {
        const body = action.body.trim();
        if (!body) throw new Error("The comment is empty.");
        await gh(cwd, "pr", "comment", n, "--body", body, ...where);
        break;
      }
      case "reviewers": {
        const who = action.reviewers.map((r) => r.trim().replace(/^@/, "")).filter((r) => /^[\w.-]+(\/[\w.-]+)?$/.test(r));
        if (!who.length) throw new Error("Give a GitHub username (or org/team).");
        await gh(cwd, "pr", "edit", n, "--add-reviewer", who.join(","), ...where);
        break;
      }
      case "rerun": {
        const view = JSON.parse(await gh(cwd, "pr", "view", n, "--json", "statusCheckRollup", ...where)) as { statusCheckRollup?: Record<string, unknown>[] };
        const ids = failedRunIds((view.statusCheckRollup ?? []).map(checkOf));
        if (!ids.length) throw new Error("No failed or cancelled GitHub Actions runs to re-run (other checks re-run from their own site).");
        for (const id of ids) await gh(cwd, "run", "rerun", id, "--failed", ...where);
        break;
      }
      case "updateBranch":
        await gh(cwd, "pr", "update-branch", n, "--rebase", ...where);
        break;
      case "merge":
        await gh(cwd, "pr", "merge", n, `--${action.method}`, ...(action.auto ? ["--auto"] : []), ...where);
        break;
      case "cancelAutoMerge":
        await gh(cwd, "pr", "merge", n, "--disable-auto", ...where);
        break;
      case "close":
        await gh(cwd, "pr", "close", n, ...where);
        break;
      case "reopen":
        await gh(cwd, "pr", "reopen", n, ...where);
        break;
    }
  } catch (e) {
    throw new Error(failure(e));
  }
}
