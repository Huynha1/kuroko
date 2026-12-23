// Repo and task lifecycle.
//
// A task is a unit of work (often a Jira ticket) spanning one or more repos:
//
//   ~/.agent-orchestrator/tasks/<task>/
//   ├── CLAUDE.md        generated: what the task is and which repos are here
//   ├── <repo-a>/        git worktree of repo A (detached until it has changes,
//   └── <repo-b>/        then on the task's branch, named by branchNames.ts; the same name in every repo)
//
// The agent and the tmux terminal run in the task folder, so they see every
// repo side by side. Creating a task is all-or-nothing: if any step fails,
// everything done so far is undone.

import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve, sep } from "node:path";
import * as chats from "./chats.ts";
import { applyRule, projectRule, ruleOnDisk, type BranchRule } from "./branchNames.ts";
import { moveSessions } from "./claudeSessions.ts";
import * as db from "./db.ts";
import * as prLinks from "./prLinks.ts";
import * as side from "./side.ts";
import { cloneDir } from "./settings.ts";
import { EXTRA_SEPARATOR, errorMessage, gh, git, openInTerminal, isTaskSession, taskSessions, tmux, tmuxAttachCommand, tmuxHasSession, tmuxIsIdle, tmuxSessionNames, tmuxFindShell, tmuxNewSession } from "./exec.ts";
import { COMPLETED_TTL_MS, NEW_CHAT_TITLE, PROJECTS_DIR, TASKS_DIR, TASK_LABELS, type Project, type Repo, type RepoInfo, type Task, type TaskLabel, type TaskRepo } from "./protocol.ts";

const PORT_BASE = 4100;
const SETUP_SCRIPT = ".agent-orchestrator/setup.sh";
const TASK_NOTES = "CLAUDE.md";
/** The task's notes (side panel → Notes): links, test logins, anything; the user and agents both add to them. */
const TASK_USER_NOTES = "NOTES.md";
/** Everything under this line of a task's CLAUDE.md is the user's (the app rewrites what's above it). */
const OWN_NOTES_MARKER = "## Your notes\n\n<!-- Everything below this line is yours: the app keeps it when it updates the part above. -->";

// Mutations run one at a time so two requests can't grab the same port or name.
let queue: Promise<unknown> = Promise.resolve();
export function serialized<T>(fn: () => Promise<T>): Promise<T> {
  const next = queue.then(fn, fn);
  queue = next.catch(() => {});
  return next;
}

// ── Repos ───────────────────────────────────────────────────────────────────

export async function addRepo(inputPath: string): Promise<Repo> {
  const expanded = inputPath.startsWith("~") ? join(homedir(), inputPath.slice(1)) : inputPath;
  let repoPath: string;
  try {
    repoPath = await git(resolve(expanded), "rev-parse", "--show-toplevel");
  } catch {
    throw new Error(`Not a git repository: ${inputPath}`);
  }
  try {
    await git(repoPath, "rev-parse", "--verify", "HEAD");
  } catch {
    throw new Error("The repository has no commits yet. Make a first commit, then add it.");
  }

  const existing = db.findRepoByPath(repoPath);
  if (existing) return existing;

  const taken = new Set(db.listRepos().map((r) => r.name));
  const base = slug(basename(repoPath)) || "repo";
  let name = base;
  for (let i = 2; taken.has(name); i++) name = `${base}-${i}`;

  const repo: Repo = { id: randomUUID(), name, repoPath, createdAt: new Date().toISOString() };
  db.insertRepo(repo);
  return repo;
}

export function removeRepo(id: string) {
  if (!db.getRepo(id)) throw new Error("Repo not found");
  if (db.repoInUse(id)) throw new Error("Tasks still use this repo. Remove them first.");
  db.deleteRepo(id);
}

export async function repoInfo(id: string): Promise<RepoInfo> {
  const repo = db.getRepo(id);
  if (!repo) throw new Error("Repo not found");
  const [branch, status, lastCommit] = await Promise.all([
    git(repo.repoPath, "rev-parse", "--abbrev-ref", "HEAD"),
    git(repo.repoPath, "status", "--porcelain"),
    git(repo.repoPath, "log", "-1", "--format=%h %s (%cr)"),
  ]);
  const remote = await git(repo.repoPath, "remote", "get-url", "origin").catch(() => "");
  const webUrl = githubPage(remote);
  const about = await describe(repo.id, repo.repoPath, webUrl);
  return { branch, changedFiles: status ? status.split("\n").length : 0, lastCommit, webUrl, ...about };
}

/** "git@github.com:me/app.git" or "https://github.com/me/app.git" → "https://github.com/me/app". */
function githubPage(remote: string): string | null {
  const m = /github\.com[:/]([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/.exec(remote.trim());
  return m ? `https://github.com/${m[1]}/${m[2]}` : null;
}

/** Descriptions found this run (GitHub is asked once per repo, not on every visit). */
const descriptions = new Map<string, { description: string | null; descriptionFrom: RepoInfo["descriptionFrom"] }>();

async function describe(id: string, path: string, webUrl: string | null) {
  const known = descriptions.get(id);
  if (known) return known;
  let found: { description: string | null; descriptionFrom: RepoInfo["descriptionFrom"] } = { description: null, descriptionFrom: null };
  if (webUrl) {
    const slug = webUrl.replace("https://github.com/", "");
    const d = await gh(path, "repo", "view", slug, "--json", "description", "-q", ".description").catch(() => "");
    if (d) found = { description: d, descriptionFrom: "github" };
  }
  if (!found.description) {
    try {
      const pkg = JSON.parse(readFileSync(join(path, "package.json"), "utf8")) as { description?: unknown };
      if (typeof pkg.description === "string" && pkg.description.trim()) found = { description: pkg.description.trim(), descriptionFrom: "package" };
    } catch {
      // no package.json
    }
  }
  if (!found.description) {
    const readme = ["README.md", "readme.md", "README"].map((f) => join(path, f)).find((f) => existsSync(f));
    const para = readme ? firstParagraph(readFileSync(readme, "utf8")) : null;
    if (para) found = { description: para, descriptionFrom: "readme" };
  }
  descriptions.set(id, found);
  return found;
}

/** The README's first paragraph of prose: no headings, badges, images, HTML or code. */
function firstParagraph(md: string): string | null {
  const blocks = md.replace(/```[\s\S]*?```/g, "").split(/\n\s*\n/);
  for (const block of blocks) {
    const text = block
      .split("\n")
      .filter((l) => !/^\s*(#|<|!\[|\[!\[|>|[-*|]\s|\|)/.test(l))
      .join(" ")
      .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
      .replace(/[*_`]/g, "")
      .replace(/\s+/g, " ")
      .trim();
    if (text.length >= 20) return text.length > 280 ? `${text.slice(0, 277).trimEnd()}…` : text;
  }
  return null;
}

// ── Projects ────────────────────────────────────────────────────────────────

const PROJECT_NOTES_TEMPLATE = (title: string, description: string) => `# ${title}

Shared instructions for every task in this project. Every agent working on a
task here reads this file automatically, and adds lasting conventions and
decisions to it as it learns them. Edit it freely.

## Goal
${description ? `\n${description}\n` : ""}
## Conventions

## Links

## Decisions
`;

export function createProject(params: { title: string; description?: string; defaultRepoIds?: string[] }): Project {
  const title = params.title.trim();
  if (!title) throw new Error("Give the project a name.");
  const base = slug(title) || "project";
  let name = base;
  for (let i = 2; db.projectNameTaken(name); i++) name = `${base}-${i}`;

  const repoIds = (params.defaultRepoIds ?? []).filter((id) => db.getRepo(id));
  const folderPath = join(PROJECTS_DIR, name);

  // A folder left behind by a removed project is adopted, so its notes and docs come back.
  mkdirSync(join(folderPath, "docs"), { recursive: true });
  mkdirSync(join(folderPath, "tasks"), { recursive: true });
  const notes = join(folderPath, TASK_NOTES);
  if (!existsSync(notes)) writeFileSync(notes, PROJECT_NOTES_TEMPLATE(title, params.description?.trim() ?? ""));

  const project: Project = {
    id: randomUUID(),
    name,
    title,
    folderPath,
    defaultRepoIds: repoIds,
    icon: null,
    color: null,
    branchTemplate: null,
    createdAt: new Date().toISOString(),
  };
  db.insertProject(project);
  return project;
}

export function updateProject(params: { projectId: string; title?: string; defaultRepoIds?: string[]; branchTemplate?: string }): Project {
  const project = db.getProject(params.projectId);
  if (!project) throw new Error("Project not found");
  if (params.title !== undefined) {
    const title = params.title.trim();
    if (!title) throw new Error("Give the project a name.");
    db.updateProjectTitle(project.id, title);
  }
  if (params.defaultRepoIds) {
    db.setProjectRepos(project.id, params.defaultRepoIds.filter((id) => db.getRepo(id)));
  }
  if (params.branchTemplate !== undefined) {
    const written = params.branchTemplate.trim();
    if (written && !projectRule(written)) {
      throw new Error("Not a branch name pattern: use letters, digits, - _ . / and {ticket}, {n} or {slug} (or just a prefix, like feature/).");
    }
    db.setProjectBranchTemplate(project.id, written || null);
  }
  return db.getProject(project.id)!;
}

/** Unregisters the project. Its folder (notes, docs) stays on disk. */
/**
 * Removes a project. Its tasks, if it has any, either stay (moved out of the project) or are
 * deleted with it, as a task is deleted on its own (working copies and branches). Deleting
 * checks every task for uncommitted changes first and, unless `force`, stops before removing
 * anything: "UNCOMMITTED_CHANGES:" and "task: repo" for each, for the dialog to warn about.
 */
export async function removeProject(id: string, opts: { tasks?: "keep" | "delete"; force?: boolean } = {}) {
  if (!db.getProject(id)) throw new Error("Project not found");
  const list = db.listTasks().filter((t) => t.projectId === id);
  if (list.length && !opts.tasks) throw new Error("Remove this project's tasks first.");
  if (opts.tasks === "keep") {
    for (const t of list) await setTaskProject(t.id, null);
  } else if (opts.tasks === "delete") {
    if (!opts.force) {
      const dirty: string[] = [];
      for (const t of list) {
        for (const tr of t.repos) {
          if (existsSync(tr.worktreePath) && (await git(tr.worktreePath, "status", "--porcelain").catch(() => ""))) {
            dirty.push(`${t.title}: ${db.getRepo(tr.repoId)?.name ?? tr.worktreePath}`);
          }
        }
      }
      if (dirty.length) throw new Error(`UNCOMMITTED_CHANGES:${dirty.join("\n")}`);
    }
    for (const t of list) await removeTask({ taskId: t.id, force: true, deleteBranches: true });
  }
  db.deleteProject(id);
}

export function getProjectNotes(id: string): string {
  const project = db.getProject(id);
  if (!project) throw new Error("Project not found");
  const path = join(project.folderPath, TASK_NOTES);
  return existsSync(path) ? readFileSync(path, "utf8") : "";
}

export function setProjectNotes(id: string, content: string) {
  const project = db.getProject(id);
  if (!project) throw new Error("Project not found");
  mkdirSync(project.folderPath, { recursive: true });
  writeFileSync(join(project.folderPath, TASK_NOTES), content);
}

// ── Tasks ───────────────────────────────────────────────────────────────────

/** A quick, untitled chat (⌘T): no repos, no project, no branch until repos are attached. */
export async function createChat(): Promise<Task> {
  let name: string;
  do name = `chat-${randomUUID().slice(0, 6)}`;
  while (db.taskNameTaken(name));
  return createTask({ title: NEW_CHAT_TITLE, repoIds: [], name });
}


export async function createTask(params: {
  title: string;
  repoIds: string[];
  projectId?: string | null;
  /** Folder/session name; derived from the title when not given. */
  name?: string;
  /** A ticket the task is for (from the Issues page), kept apart from the title. */
  ticketKey?: string | null;
}): Promise<Task> {
  // No title: named from its first chat, like ⌘N's quick chats.
  let title = params.title.trim();
  if (!title) {
    title = NEW_CHAT_TITLE;
    if (!params.name) {
      let name: string;
      do name = `task-${randomUUID().slice(0, 6)}`;
      while (db.taskNameTaken(name));
      params = { ...params, name };
    }
  }
  const project = params.projectId ? db.getProject(params.projectId) : undefined;
  if (params.projectId && !project) throw new Error("Project not found");
  const repos = [...new Set(params.repoIds)].map((id) => {
    const repo = db.getRepo(id);
    if (!repo) throw new Error("Repo not found");
    return repo;
  });
  const given = params.ticketKey?.trim().toUpperCase() || null;
  if (given && !/^[A-Z][A-Z0-9_]*-\d+$/.test(given)) throw new Error("Not a ticket key.");
  // A ticket given apart from the title still names the folder and branch: "PROJ-123-fix-checkout".
  const derived = given && !taskName(title).ticketKey ? taskName(`${given} ${title}`) : taskName(title);
  const name = params.name ?? derived.name;
  const ticketKey = derived.ticketKey;
  if (!name) throw new Error("The title needs at least one letter or number.");
  if (db.taskNameTaken(name)) throw new Error(`A task named "${name}" already exists.`);

  // Inside the project folder, so the project's CLAUDE.md applies to this task too.
  const folderPath = project ? join(project.folderPath, "tasks", name) : join(TASKS_DIR, name);
  if (existsSync(folderPath)) throw new Error(`Folder already exists: ${folderPath}`);
  const tmuxSession = name;
  if (await tmuxHasSession(tmuxSession)) throw new Error(`tmux session ${tmuxSession} already exists.`);

  const port = nextFreePort();
  const created: { repo: Repo; taskRepo: TaskRepo }[] = [];
  let tmuxStarted = false;

  const undo = async () => {
    if (tmuxStarted) await tmux("kill-session", "-t", `=${tmuxSession}`).catch(() => {});
    for (const { repo, taskRepo } of created.reverse()) {
      await git(repo.repoPath, "worktree", "remove", "--force", taskRepo.worktreePath).catch(() => {});
    }
    // Safe: the folder was checked not to exist before we started.
    rmSync(folderPath, { recursive: true, force: true });
    for (const { repo } of created) await git(repo.repoPath, "worktree", "prune").catch(() => {});
  };

  try {
    mkdirSync(folderPath, { recursive: true });

    // 1. One worktree per repo, detached: the branch comes once there are changes.
    for (const repo of repos) {
      created.push({ repo, taskRepo: await addWorktree(repo, folderPath) });
    }

    const now = new Date().toISOString();
    const task: Task = {
      id: randomUUID(),
      name,
      title,
      ticketKey,
      projectId: project?.id ?? null,
      status: "idle",
      branch: "",
      branches: [],
      folderPath,
      tmuxSession,
      port,
      sessionId: null,
      repos: created.map((c) => c.taskRepo),
      label: null,
      urgent: false,
      completedAt: null,
      icon: null,
      color: null,
      createdAt: now,
      updatedAt: now,
    };
    writeTaskNotes(task);

    // 2. One terminal for the whole task, opened in the task folder.
    await tmuxNewSession(tmuxSession, folderPath, port);
    tmuxStarted = true;

    // 3. Record it.
    db.insertTask(task);

    // 4. Per-repo setup scripts, run visibly in the task's terminal.
    for (const { repo } of created) await runSetupScript(task, repo);
    return task;
  } catch (err) {
    await undo();
    throw new Error(errorMessage(err));
  }
}

/** Add another repo to a running task, e.g. when the work turns out to touch it too. */
// ── Repos found automatically ───────────────────────────────────────────────

/**
 * A repo from what an agent (or the safety net) names: a path inside it, a name the
 * app knows, a folder in the clone folder (Settings → General) or a usual place for
 * code (~/projects, ~/Developer…), or a GitHub "owner/name" or URL, which is cloned
 * into the clone folder. Registered with the app if it's new.
 */
export async function resolveRepo(spec: string): Promise<Repo> {
  const s = spec.trim();
  if (!s) throw new Error("Say which repo: its name, a path in it, or a GitHub owner/name.");
  const home = homedir();
  const asPath = s.startsWith("~") ? join(home, s.slice(1)) : s;
  if (asPath.startsWith("/")) return addRepo(asPath);
  const known = db.listRepos().find((r) => r.name.toLowerCase() === s.toLowerCase() || basename(r.repoPath).toLowerCase() === s.toLowerCase());
  if (known) return known;
  const url = /^(https?:\/\/|git@)/.test(s) ? s : /^[\w.-]+\/[\w.-]+$/.test(s) ? `https://github.com/${s}.git` : null;
  const into = cloneDir();
  if (!url) {
    const places = [into, ...["projects", "code", "src", "Developer", "dev", "repos", "Repositories"].map((d) => join(home, d))];
    for (const dir of places) {
      const candidate = join(dir, s);
      if (existsSync(join(candidate, ".git"))) return addRepo(candidate);
    }
    throw new Error(`No repo called "${s}" here. Give its path, or its GitHub owner/name to clone it.`);
  }
  // Not on this Mac: clone it into the clone folder, as an ordinary repo the user owns.
  const name = basename(url).replace(/\.git$/, "");
  let target = join(into, name);
  if (existsSync(join(target, ".git"))) return addRepo(target);
  for (let i = 2; existsSync(target); i++) target = join(into, `${name}-${i}`);
  mkdirSync(into, { recursive: true });
  await new Promise<void>((done, fail) => {
    const child = spawn("git", ["clone", "--quiet", url, target], { stdio: ["ignore", "ignore", "pipe"] });
    let err = "";
    child.stderr.on("data", (d: Buffer) => (err += d.toString()));
    child.on("error", fail);
    child.on("close", (code) => (code === 0 ? done() : fail(new Error(`Couldn't clone ${url}: ${err.trim().split("\n").pop() ?? code}`))));
  });
  return addRepo(target);
}

/**
 * The task's own working copy of a repo, made if it doesn't have one yet (agents call
 * this through the use_repo tool; the safety net when one edits the user's checkout).
 * The task's project learns the repo, so later tasks there are told about it.
 */
export async function useRepo(taskId: string, spec: string): Promise<{ repo: Repo; task: Task; tr: TaskRepo; added: boolean }> {
  const repo = await resolveRepo(spec);
  let task = db.getTask(taskId);
  if (!task) throw new Error("Task not found");
  let added = false;
  if (!task.repos.some((r) => r.repoId === repo.id)) {
    task = await addRepoToTask({ taskId, repoId: repo.id });
    added = true;
  } else if (task.repos.find((r) => r.repoId === repo.id)?.freed) {
    // Freed when the task was completed: bring the copy back to work in.
    await restoreCopies(taskId, [repo.id]);
    task = db.getTask(taskId)!;
    added = true;
  }
  if (task.projectId) {
    const project = db.getProject(task.projectId);
    if (project && !project.defaultRepoIds.includes(repo.id)) db.setProjectRepos(project.id, [...project.defaultRepoIds, repo.id]);
  }
  return { repo, task, tr: task.repos.find((r) => r.repoId === repo.id)!, added };
}

export async function addRepoToTask(params: { taskId: string; repoId: string }): Promise<Task> {
  const task = db.getTask(params.taskId);
  if (!task) throw new Error("Task not found");
  const repo = db.getRepo(params.repoId);
  if (!repo) throw new Error("Repo not found");
  if (task.repos.some((r) => r.repoId === repo.id)) throw new Error(`${repo.name} is already part of this task.`);
  if (!isManagedFolder(task.folderPath)) {
    throw new Error("This task was created before multi-repo support, so repos can't be added to it.");
  }
  // Detached like the others; it gets the task's branch once it has changes.
  const taskRepo = await addWorktree(repo, task.folderPath);
  try {
    db.insertTaskRepo(task.id, taskRepo);
  } catch (err) {
    await git(repo.repoPath, "worktree", "remove", "--force", taskRepo.worktreePath).catch(() => {});
    throw err;
  }
  const updated = db.getTask(task.id)!;
  writeTaskNotes(updated);
  await runSetupScript(updated, repo);
  return updated;
}

/**
 * Gives the task's branch to every worktree that now has work (changes or new
 * commits) but no branch yet. The branch is named from the task's title the
 * first time; later repos get the same name. Returns true if anything changed.
 */
export async function syncTaskBranches(taskId: string): Promise<boolean> {
  const task = db.getTask(taskId);
  if (!task) return false;
  let branch = task.branch;
  let changed = false;
  // Copies an agent already put on a branch first, so the others take its name rather than a made-up one.
  const todo: { tr: TaskRepo; own: string }[] = [];
  for (const tr of task.repos) {
    if (tr.branched || !existsSync(tr.worktreePath)) continue;
    todo.push({ tr, own: await git(tr.worktreePath, "branch", "--show-current").catch(() => "") });
  }
  for (const { tr, own } of todo.sort((a, b) => Number(!a.own) - Number(!b.own))) {
    const repo = db.getRepo(tr.repoId);
    if (!repo || !(await worktreeHasWork(tr))) continue;
    // The agent got there first (`git switch -c` with the repo's own naming): keep its branch
    // rather than making another and leaving that one behind (a later rename then fails on it).
    if (own && own !== tr.baseBranch) {
      if (await madeSince(tr.worktreePath, own, task.createdAt)) {
        if (!db.getTask(task.id)!.branch) db.setTaskBranch(task.id, own);
        else if (!db.getTask(task.id)!.branches.includes(own)) db.addTaskBranch(task.id, own);
        branch ||= own;
      }
      db.setTaskRepoBranched(task.id, tr.repoId);
      changed = true;
      continue;
    }
    if (!branch) branch = await freeBranchName(task);
    try {
      // switch -c keeps both uncommitted changes and detached commits.
      await git(tr.worktreePath, "switch", "-c", branch);
    } catch (err) {
      console.error(`[branches] ${task.name}/${repo.name}: couldn't create ${branch}: ${errorMessage(err)}`);
      continue;
    }
    if (!db.getTask(task.id)!.branch) db.setTaskBranch(task.id, branch);
    db.setTaskRepoBranched(task.id, tr.repoId);
    changed = true;
  }
  if (changed) writeTaskNotes(db.getTask(task.id)!);
  return changed;
}

/** Checks every task with unbranched worktrees (run every few seconds). */
export async function syncAllBranches(): Promise<boolean> {
  let changed = false;
  for (const t of db.listTasks()) {
    if (t.completedAt) continue;
    try {
      if (t.repos.some((r) => !r.branched)) changed = (await syncTaskBranches(t.id)) || changed;
      changed = (await followBranches(t.id)) || changed;
    } catch (err) {
      // One task's copy git can't read (its repo moved, say) doesn't stop the tasks after it.
      console.error(`[branches] ${t.name}: ${errorMessage(err)}`);
    }
  }
  return changed;
}

/**
 * Keeps the task's branches in line with what its agents do in git:
 * - a rename (`git branch -m`, e.g. to follow a repo's own naming rules): the task
 *   takes the new name, so later repos, the notes and deleting the task use it;
 * - a new branch (`git switch -c`, e.g. for a second pull request): the task
 *   remembers it too, so deleting the task deletes it as well.
 * Only branches made since the task started are taken on (never main, or one of
 * the user's own). Returns true if anything changed.
 */
async function followBranches(taskId: string): Promise<boolean> {
  const task = db.getTask(taskId);
  if (!task?.branch) return false;
  let changed = false;
  for (const tr of task.repos) {
    if (!tr.branched || !existsSync(tr.worktreePath)) continue;
    const current = await git(tr.worktreePath, "branch", "--show-current").catch(() => "");
    const known = db.getTask(task.id)!.branches;
    if (!current || known.includes(current) || current === tr.baseBranch) continue;
    if (!(await madeSince(tr.worktreePath, current, task.createdAt))) continue;
    const gone: string[] = [];
    for (const b of known) if (!(await branchExists(tr.worktreePath, b))) gone.push(b);
    const first = db.getTask(task.id)!.branch;
    if (gone.includes(first)) db.setTaskBranch(task.id, current); // the first one renamed
    else {
      for (const b of gone) db.forgetTaskBranch(task.id, b); // another one renamed
      db.addTaskBranch(task.id, current);
    }
    changed = true;
  }
  if (changed) writeTaskNotes(db.getTask(task.id)!);
  return changed;
}

/** Whether a branch was created after a moment (from its reflog's first entry). */
async function madeSince(cwd: string, branch: string, since: string): Promise<boolean> {
  const out = await git(cwd, "reflog", "show", "--date=unix", "--format=%gd", `refs/heads/${branch}`).catch(() => "");
  const oldest = /@\{(\d+)\}/.exec(out.split("\n").filter(Boolean).pop() ?? "")?.[1];
  // Strictly after the second the task was made: a branch the user had before is never the task's.
  return !!oldest && Number(oldest) > Math.floor(Date.parse(since) / 1000);
}

/** The naming rule for a task's branches: the project's template, else one written in a repo or the project's CLAUDE.md. */
export function branchRule(task: Task): BranchRule | null {
  const project = task.projectId ? db.getProject(task.projectId) : undefined;
  const fromProject = projectRule(project?.branchTemplate);
  if (fromProject) return fromProject;
  const dirs = task.repos
    .map((tr) => {
      const repo = db.getRepo(tr.repoId);
      const dir = existsSync(tr.worktreePath) ? tr.worktreePath : repo?.repoPath;
      return dir ? { dir, name: repo?.name ?? basename(dir) } : null;
    })
    .filter((d): d is { dir: string; name: string } => !!d);
  return ruleOnDisk(dirs, project?.folderPath ?? null);
}

/** The title's words as a branch name part, without the ticket key ("EEAC-435 OTP tracking" → "otp-tracking"). */
function titleSlug(task: Task): string {
  const { name, ticketKey } = taskName(task.title);
  if (!ticketKey) return name || task.name;
  return name.slice(ticketKey.length).replace(/^-+/, "");
}

/** The task's branch name by its rule (see branchNames.ts), else agent/<task name>. */
function branchBase(task: Task): string {
  const rule = branchRule(task);
  const named = rule && applyRule(rule.template, { ticketKey: task.ticketKey, slug: titleSlug(task) });
  return named || `agent/${taskName(task.title).name || task.name}`;
}

/** The task's branch name (branchBase), with -2, -3… if it's taken in any of the task's repos. */
async function freeBranchName(task: Task): Promise<string> {
  const base = branchBase(task);
  for (let n = 1; ; n++) {
    const candidate = n === 1 ? base : `${base}-${n}`;
    let taken = false;
    for (const tr of task.repos) {
      const repo = db.getRepo(tr.repoId);
      if (repo && (await branchExists(repo.repoPath, candidate))) taken = true;
    }
    if (!taken) return candidate;
  }
}

export async function removeTask(params: { taskId: string; force?: boolean; deleteBranches?: boolean }) {
  const task = db.getTask(params.taskId);
  if (!task) throw new Error("Task not found");
  // Commits made on a detached worktree would be lost with it: branch them first.
  await syncTaskBranches(task.id);
  const current = db.getTask(task.id)!;
  const parts = current.repos.map((tr) => ({ tr, repo: db.getRepo(tr.repoId) }));

  if (!params.force) {
    const dirty: string[] = [];
    for (const { tr, repo } of parts) {
      if (existsSync(tr.worktreePath) && (await git(tr.worktreePath, "status", "--porcelain"))) {
        dirty.push(repo?.name ?? tr.worktreePath);
      }
    }
    if (dirty.length) throw new Error(`UNCOMMITTED_CHANGES:${dirty.join(",")}`);
  }

  chats.closeTask(task.id);
  side.closeTask(task.id);
  for (const session of await taskSessions(task)) {
    await tmux("kill-session", "-t", `=${session}`).catch(() => {});
  }

  for (const { tr, repo } of parts) {
    if (!repo) continue;
    if (existsSync(tr.worktreePath)) {
      await git(repo.repoPath, "worktree", "remove", ...(params.force ? ["--force"] : []), tr.worktreePath);
    } else {
      await git(repo.repoPath, "worktree", "prune").catch(() => {});
    }
    if (!tr.branched) continue;
    // The task's branches go with it (a leftover branch had no way back to it). Asked for
    // (deleting a task: the dialog warns about unpushed commits), or nothing would be
    // lost: no commits of its own, or all of them pushed. Never the base branch; and git
    // refuses to delete one checked out elsewhere (e.g. in the user's own checkout).
    for (const branch of current.branches) {
      if (branch === tr.baseBranch || !(await branchExists(repo.repoPath, branch))) continue;
      if (
        params.deleteBranches ||
        !(await hasOwnCommits(repo.repoPath, branch, tr.baseBranch)) ||
        (await unpushedCommits(repo.repoPath, branch)) === 0
      ) {
        await git(repo.repoPath, "branch", "-D", branch).catch(() => {});
      }
    }
  }

  // The task folder now only holds our generated notes; remove it if it's ours.
  if (isManagedFolder(task.folderPath) && existsSync(task.folderPath)) {
    rmSync(join(task.folderPath, TASK_NOTES), { force: true });
    rmSync(join(task.folderPath, TASK_USER_NOTES), { force: true });
    try {
      rmdirSync(task.folderPath); // only succeeds if empty, so nothing unexpected is deleted
    } catch {}
  }

  db.deleteTask(task.id);
  prLinks.unlinkTask(task.id);
}

/**
 * Run at startup: bring tmux back in line with the database (e.g. after a
 * reboot killed the tmux server) and flag tasks whose files have vanished.
 */
/** Renames a task. Its folder, terminal sessions and existing branch keep their names. */
/** Sets (or clears, with null) the icon and colour of a task or project. */
export function setAppearance(params: { kind: string; id: string; icon: string | null; color: string | null }) {
  const { kind, id } = params;
  if (kind !== "task" && kind !== "project") throw new Error("kind must be task or project");
  if (kind === "task" ? !db.getTask(id) : !db.getProject(id)) throw new Error(`${kind === "task" ? "Task" : "Project"} not found`);
  // Names from the app's palette, e.g. "rocket" or "sky": short and plain.
  const clean = (v: string | null) => {
    if (v === null || v === "") return null;
    if (!/^[a-z0-9-]{1,32}$/.test(v)) throw new Error(`Invalid icon or colour name: ${v}`);
    return v;
  };
  db.setAppearance(kind, id, clean(params.icon), clean(params.color));
}

/** Sets (or clears, with null) a task's workflow label. */
export function setTaskLabel(taskId: string, label: string | null) {
  if (!db.getTask(taskId)) throw new Error("Task not found");
  if (label !== null && !(TASK_LABELS as readonly string[]).includes(label)) throw new Error(`Unknown label: ${label}`);
  db.setTaskLabel(taskId, label as TaskLabel | null);
}

/** Flags or unflags a task as urgent. */
/**
 * Marks a task completed (or open again). A completed task's agents stop; it
 * moves to the sidebar's Completed section and deletes itself after a week.
 */
/** Disk work running for a task after it was completed or reopened, and its last failure. */
const copyWork = new Map<string, "freeing" | "restoring">();
const copyErrors = new Map<string, string>();

/** For the snapshot: what's happening to the task's copies right now, if anything. */
export function copyState(taskId: string): { copyWork: "freeing" | "restoring" | null; copyError: string | null } {
  return { copyWork: copyWork.get(taskId) ?? null, copyError: copyErrors.get(taskId) ?? null };
}

/**
 * Marks the task completed (or open again) at once, and returns the disk work to run
 * afterwards (in the task queue): completing frees the task's copies straight away
 * (their files go, build output and all, so they take no disk and their branches can
 * be checked out elsewhere); reopening brings them back. The branches, chats and notes
 * stay. A copy with uncommitted changes is never freed.
 */
export function setTaskCompleted(taskId: string, completed: boolean): () => Promise<void> {
  if (!db.getTask(taskId)) throw new Error("Task not found");
  copyErrors.delete(taskId);
  if (completed) {
    chats.closeTask(taskId);
    db.setTaskCompleted(taskId, new Date().toISOString());
  } else {
    db.setTaskCompleted(taskId, null);
  }
  const kind = completed ? "freeing" : "restoring";
  copyWork.set(taskId, kind);
  return async () => {
    try {
      // Done in order: by now the task may have been reopened (or completed) again.
      const task = db.getTask(taskId);
      if (!task || !!task.completedAt !== completed) return;
      if (completed) await freeCopies(taskId);
      else await restoreCopies(taskId);
    } catch (err) {
      copyErrors.set(taskId, errorMessage(err));
      throw err;
    } finally {
      if (copyWork.get(taskId) === kind) copyWork.delete(taskId);
    }
  };
}

/** Deletes each clean copy's files, keeping its branch (and remembering which it was on). */
async function freeCopies(taskId: string) {
  // Commits made on a copy with no branch yet would be lost with it: branch them first.
  await syncTaskBranches(taskId);
  const task = db.getTask(taskId)!;
  for (const tr of task.repos) {
    const repo = db.getRepo(tr.repoId);
    if (!repo || tr.freed || !existsSync(tr.worktreePath)) continue;
    try {
      if (await git(tr.worktreePath, "status", "--porcelain")) continue; // uncommitted work: kept
      const branch = await git(tr.worktreePath, "branch", "--show-current").catch(() => "");
      // Clean (checked just now), so --force only clears ignored files: build output, node_modules.
      await git(repo.repoPath, "worktree", "remove", "--force", tr.worktreePath);
      db.setTaskRepoFreed(task.id, tr.repoId, branch);
    } catch (err) {
      console.error(`[complete] ${task.name}/${repo.name}: couldn't free the copy: ${errorMessage(err)}`);
    }
  }
  writeTaskNotes(db.getTask(task.id)!);
}

/**
 * Brings freed copies back (all of the task's, or only `repoIds`): on the branch each
 * was on, else from the latest base branch. Dependencies are cloned again as for a
 * new copy. Throws, after trying them all, if any couldn't come back.
 */
export async function restoreCopies(taskId: string, repoIds?: string[]) {
  const task = db.getTask(taskId);
  if (!task) throw new Error("Task not found");
  const failed: string[] = [];
  for (const tr of task.repos) {
    if (!tr.freed || (repoIds && !repoIds.includes(tr.repoId))) continue;
    const repo = db.getRepo(tr.repoId);
    if (!repo) continue;
    const branch = db.freedBranch(task.id, tr.repoId) ?? "";
    try {
      await git(repo.repoPath, "worktree", "prune").catch(() => {});
      if (branch && (await branchExists(repo.repoPath, branch))) {
        await git(repo.repoPath, "worktree", "add", tr.worktreePath, branch);
      } else {
        // Its branch is gone (or it never had one): start again from the latest base.
        const start = (await refExists(repo.repoPath, `origin/${tr.baseBranch}`)) ? `origin/${tr.baseBranch}` : tr.baseBranch;
        await git(repo.repoPath, "worktree", "add", "--detach", tr.worktreePath, start);
        db.setTaskRepoBranched(task.id, tr.repoId, false);
      }
      copyEnvFiles(repo.repoPath, tr.worktreePath);
      await cloneDependencies(repo.repoPath, tr.worktreePath);
      db.setTaskRepoFreed(task.id, tr.repoId, null);
    } catch (err) {
      failed.push(`${repo.name}: ${errorMessage(err)}`);
    }
  }
  writeTaskNotes(db.getTask(task.id)!);
  // Terminals that were in a copy when it was freed are in a deleted folder now.
  await reviveLostShells(db.getTask(task.id)!).catch(() => {});
  if (failed.length) throw new Error(`Couldn't bring back the copy of ${failed.join("; ")}`);
}

/**
 * Deletes completed tasks older than a week. Never loses work: a task whose
 * worktrees have uncommitted changes is kept (and tried again later), and
 * branches with commits are kept, as when deleting by hand.
 */
export async function purgeCompleted(): Promise<boolean> {
  let changed = false;
  for (const task of db.listTasks()) {
    if (!task.completedAt || Date.now() - Date.parse(task.completedAt) < COMPLETED_TTL_MS) continue;
    try {
      await removeTask({ taskId: task.id });
      changed = true;
      console.log(`[completed] deleted "${task.title}" (completed ${task.completedAt})`);
    } catch (err) {
      console.log(`[completed] kept "${task.title}": ${errorMessage(err)}`);
    }
  }
  return changed;
}

export function setTaskUrgent(taskId: string, urgent: boolean) {
  if (!db.getTask(taskId)) throw new Error("Task not found");
  db.setTaskUrgent(taskId, urgent);
}

/**
 * Links a task to a Jira ticket, or unlinks it (null). Its folder and branch keep their names;
 * a branch not made yet uses the ticket only if a branch rule asks for one.
 */
export function setTaskTicket(taskId: string, ticketKey: string | null): Task {
  const task = db.getTask(taskId);
  if (!task) throw new Error("Task not found");
  const key = ticketKey?.trim().toUpperCase() || null;
  if (key && !/^[A-Z][A-Z0-9_]*-\d+$/.test(key)) throw new Error("Not a ticket key.");
  db.setTaskTicket(task.id, key);
  const updated = db.getTask(task.id)!;
  writeTaskNotes(updated);
  return updated;
}

export function renameTask(taskId: string, title: string): Task {
  const task = db.getTask(taskId);
  if (!task) throw new Error("Task not found");
  const t = title.trim();
  if (!t) throw new Error("Give the task a title.");
  // A ticket kept apart from the title (from the Issues page) stays unless the new title names one.
  db.setTaskTitle(task.id, t, taskName(t).ticketKey ?? task.ticketKey);
  const updated = db.getTask(task.id)!;
  writeTaskNotes(updated);
  return updated;
}

/**
 * Moves a task into a project (or out of one). Its folder moves under the
 * project so the project's CLAUDE.md applies, then `git worktree repair` updates
 * each repo. Shells already open keep working but show the old path until you `cd`.
 */
export async function setTaskProject(taskId: string, projectId: string | null): Promise<Task> {
  const task = db.getTask(taskId);
  if (!task) throw new Error("Task not found");
  if ((task.projectId ?? null) === projectId) return task;
  const project = projectId ? db.getProject(projectId) : undefined;
  if (projectId && !project) throw new Error("Project not found");
  if (!isManagedFolder(task.folderPath)) {
    throw new Error("This task was created before projects existed, so it can't be moved.");
  }

  if (db.chatsOfTask(task.id).some((c) => c.status === "running" || c.status === "needs_approval")) {
    throw new Error("An agent is working in this task. Stop it, then move the task.");
  }
  chats.closeTask(task.id);

  const target = project ? join(project.folderPath, "tasks", task.name) : join(TASKS_DIR, task.name);
  if (existsSync(target)) throw new Error(`Folder already exists: ${target}`);
  mkdirSync(dirname(target), { recursive: true });

  // Rename the whole folder in one step (open shells keep a valid working
  // directory), then tell each repo where its worktree went.
  renameSync(task.folderPath, target);
  const parts = task.repos.map((tr) => ({ tr, repo: db.getRepo(tr.repoId), to: join(target, basename(tr.worktreePath)) }));
  try {
    // A freed copy (a completed task's) has no files to repair: it's made in its new place on reopening.
    for (const { repo, to } of parts) if (repo && existsSync(to)) await git(repo.repoPath, "worktree", "repair", to);
  } catch (err) {
    renameSync(target, task.folderPath);
    for (const { repo, tr } of parts) if (repo && existsSync(tr.worktreePath)) await git(repo.repoPath, "worktree", "repair", tr.worktreePath).catch(() => {});
    throw new Error(`Couldn't move the task: ${errorMessage(err)}`);
  }
  const moved = parts.flatMap(({ repo, to }) => (repo ? [{ repo, to }] : []));

  db.setTaskLocation(task.id, project?.id ?? null, target, moved.map((m) => ({ repoId: m.repo.id, worktreePath: m.to })));
  // Claude files sessions by folder: move the task's chats' sessions along, so they still resume.
  moveSessions(
    db.chatsOfTask(task.id).flatMap((c) => (c.sessionId ? [c.sessionId] : [])),
    task.folderPath,
    target,
  );
  const updated = db.getTask(task.id)!;
  writeTaskNotes(updated);
  return updated;
}

/** The task's notes (empty if it has none yet). */
export function getTaskNotes(taskId: string): string {
  const task = db.getTask(taskId);
  if (!task) throw new Error("Task not found");
  try {
    return readFileSync(join(task.folderPath, TASK_USER_NOTES), "utf8");
  } catch {
    return "";
  }
}

export function setTaskNotes(taskId: string, content: string) {
  const task = db.getTask(taskId);
  if (!task) throw new Error("Task not found");
  const file = join(task.folderPath, TASK_USER_NOTES);
  if (!content.trim()) rmSync(file, { force: true });
  else writeFileSync(file, content);
}

// ── Terminals ───────────────────────────────────────────────────────────────
//
// Each terminal tab is its own tmux session: <task> for the first, then
// <task>__2, <task>__3, … Separate sessions (rather than windows in one
// session) because tmux clients attached to the same session always show the
// same window, so two tabs would mirror each other.



async function startSession(task: Task, session: string) {
  await tmuxNewSession(session, task.folderPath, task.port);
}

/**
 * Terminals whose folder is gone, started again in the task's folder. A shell keeps the
 * folder it's in even once that's deleted: e.g. a working copy freed when the task was
 * completed and made again when it was reopened, or a folder removed by hand. Such a
 * shell can't run anything there ("The current directory no longer exists"). Only idle
 * ones (at a prompt); something still running is left alone.
 */
export async function reviveLostShells(task: Task, sessions?: string[]) {
  for (const session of sessions ?? (await taskSessions(task))) {
    await tmuxFindShell(session, task.folderPath).catch(() => false);
  }
}

/** Opens another terminal for the task and returns its session name. */
export async function createTerminal(taskId: string): Promise<string> {
  const task = db.getTask(taskId);
  if (!task) throw new Error("Task not found");
  const existing = new Set(await tmuxSessionNames());
  let n = 2;
  while (existing.has(`${task.tmuxSession}${EXTRA_SEPARATOR}${n}`)) n++;
  const session = `${task.tmuxSession}${EXTRA_SEPARATOR}${n}`;
  await startSession(task, session);
  return session;
}

/**
 * A terminal to continue a chat in: the task's first terminal sitting idle at a
 * prompt, else a new one. `created` says whether it was opened just for this.
 */
export async function terminalForHandoff(taskId: string): Promise<{ session: string; created: boolean }> {
  const task = db.getTask(taskId);
  if (!task) throw new Error("Task not found");
  // Not one another chat was handed to: closing that chat's terminal would end this one.
  const taken = new Set(db.chatsOfTask(taskId).map((c) => c.terminal).filter(Boolean));
  for (const session of await taskSessions(task)) {
    if (taken.has(session)) continue;
    if ((await tmuxHasSession(session)) && (await tmuxIsIdle(session))) {
      await reviveLostShells(task, [session]);
      return { session, created: false };
    }
  }
  return { session: await createTerminal(taskId), created: true };
}

/**
 * The command a terminal tab runs to attach. Recreates the session first if it
 * has gone (e.g. after a reboot, or the shell was exited), so saved tabs still work.
 */
export async function terminalAttachCommand(taskId: string, session: string): Promise<string[]> {
  const task = db.getTask(taskId);
  if (!task) throw new Error("Task not found");
  if (!isTaskSession(task, session)) throw new Error("That terminal doesn't belong to this task.");
  if (!(await tmuxHasSession(session))) await startSession(task, session);
  else await reviveLostShells(task, [session]);
  return tmuxAttachCommand(session);
}

/**
 * Opens one of the task's terminals in the Mac's Terminal app, attached to the same
 * tmux session as its tab here: e.g. to keep it on a second monitor. Typing in
 * either shows in both; closing that window leaves the session running.
 */
export async function openInTerminalApp(taskId: string, session: string) {
  await openInTerminal(await terminalAttachCommand(taskId, session));
}

/**
 * ⌘F in a terminal: tmux's own search, through the whole scrollback (the app's view
 * only has the screen). "find" starts one (searching up from the bottom), "next" goes
 * further up, "prev" back down, "end" leaves it. tmux highlights the matches itself.
 */
export async function findInTerminal(taskId: string, session: string, action: "find" | "next" | "prev" | "end", query = "") {
  const task = db.getTask(taskId);
  if (!task) throw new Error("Task not found");
  if (!isTaskSession(task, session)) throw new Error("Not this task's terminal");
  const target = `=${session}:`;
  const inMode = (await tmux("display-message", "-p", "-t", target, "#{pane_in_mode}").catch(() => "0")).trim() === "1";
  if (action === "end") {
    if (inMode) await tmux("send-keys", "-t", target, "-X", "cancel").catch(() => {});
    return;
  }
  if (action === "find") {
    if (!query) {
      if (inMode) await tmux("send-keys", "-t", target, "-X", "cancel").catch(() => {});
      return;
    }
    if (!inMode) await tmux("copy-mode", "-t", target);
    // From the bottom each time, so typing more finds the latest match again.
    await tmux("send-keys", "-t", target, "-X", "history-bottom");
    await tmux("send-keys", "-t", target, "-X", "search-backward-text", query);
    return;
  }
  if (!inMode) return;
  await tmux("send-keys", "-t", target, "-X", action === "next" ? "search-again" : "search-reverse");
}

/** Closes an extra terminal for good. The task's first terminal can't be closed. */
export async function closeTerminal(taskId: string, session: string) {
  const task = db.getTask(taskId);
  if (!task) throw new Error("Task not found");
  if (!isTaskSession(task, session) || session === task.tmuxSession) return;
  await tmux("kill-session", "-t", `=${session}`).catch(() => {});
}

export async function reconcile() {
  for (const task of db.listTasks()) {
    if (!existsSync(task.folderPath) || task.repos.some((r) => !existsSync(r.worktreePath))) {
      db.setTaskStatus(task.id, "error");
      continue;
    }
    if (!(await tmuxHasSession(task.tmuxSession))) {
      await tmuxNewSession(task.tmuxSession, task.folderPath, task.port).catch(() => {});
    }
    // The app writes this file: refreshed at start, so older tasks get what's new in it.
    try {
      writeTaskNotes(task);
    } catch {
      // not writable: the old notes stay
    }
  }
}

// ── Helpers ─────────────────────────────────────────────────────────────────

/** A detached worktree at the repo's current commit: no branch until there are changes. */
async function addWorktree(repo: Repo, folderPath: string): Promise<TaskRepo> {
  // From the repo's main branch as it is on its remote (fetched now), not whatever
  // branch or commit the user's own checkout happens to be on.
  const baseBranch = await defaultBranch(repo.repoPath);
  const start = (await refExists(repo.repoPath, `origin/${baseBranch}`)) ? `origin/${baseBranch}` : baseBranch;
  const worktreePath = join(folderPath, repo.name);
  try {
    await git(repo.repoPath, "worktree", "add", "--detach", worktreePath, start);
  } catch (err) {
    throw new Error(`${repo.name}: git worktree add failed: ${errorMessage(err)}`);
  }
  copyEnvFiles(repo.repoPath, worktreePath);
  await cloneDependencies(repo.repoPath, worktreePath);
  return { repoId: repo.id, worktreePath, baseBranch, branched: false, freed: false };
}

/** The repo's main branch: the remote's default (after fetching), else main/master, else the current one. */
async function defaultBranch(repoPath: string): Promise<string> {
  // A quick fetch, so a task starts from the latest; offline or no remote: carry on.
  await Promise.race([git(repoPath, "fetch", "--quiet", "origin").catch(() => {}), new Promise((r) => setTimeout(r, 15_000))]);
  const remote = await git(repoPath, "symbolic-ref", "--short", "refs/remotes/origin/HEAD").catch(() => "");
  if (remote.startsWith("origin/")) return remote.slice("origin/".length);
  for (const b of ["main", "master"]) if (await refExists(repoPath, b)) return b;
  return git(repoPath, "rev-parse", "--abbrev-ref", "HEAD");
}

async function refExists(cwd: string, ref: string): Promise<boolean> {
  return git(cwd, "rev-parse", "--verify", "--quiet", ref)
    .then(() => true)
    .catch(() => false);
}

/**
 * What a task's branch is compared against: the base branch as it is on the remote
 * (the task started from there), else the local one.
 */
export async function baseRef(cwd: string, base: string): Promise<string> {
  return (await refExists(cwd, `origin/${base}`)) ? `origin/${base}` : base;
}

/**
 * Installed dependencies (node_modules, a Python .venv) are cloned from the user's
 * checkout instead of installed again: copy-on-write on macOS, so instant-ish and
 * no extra disk until a file changes. Only when the lockfile matches, so the copy
 * has what this code expects; otherwise the setup script installs as usual.
 */
async function cloneDependencies(repoPath: string, worktree: string) {
  const sameFile = (f: string) => {
    try {
      return readFileSync(join(repoPath, f), "utf8") === readFileSync(join(worktree, f), "utf8");
    } catch {
      return false;
    }
  };
  const node = ["pnpm-lock.yaml", "package-lock.json", "yarn.lock", "bun.lockb"].some((f) => existsSync(join(repoPath, f)) && sameFile(f));
  const dirs = [...(node ? ["node_modules"] : []), ...(sameFile("requirements.txt") || sameFile("uv.lock") || sameFile("poetry.lock") ? [".venv"] : [])];
  for (const dir of dirs) {
    if (!existsSync(join(repoPath, dir)) || existsSync(join(worktree, dir))) continue;
    await new Promise<void>((done) => {
      const child = spawn("cp", ["-c", "-R", join(repoPath, dir), join(worktree, dir)], { stdio: "ignore" });
      child.on("error", () => done());
      child.on("close", () => done());
    });
  }
}

/** Whether a branch has commits that its base branch doesn't. */
/** Commits on a branch that no remote branch has (lost if the branch is deleted). */
export async function unpushedCommits(repoPath: string, branch: string): Promise<number> {
  try {
    return Number(await git(repoPath, "rev-list", "--count", branch, "--not", "--remotes")) || 0;
  } catch {
    return 1; // can't tell: treat as unpushed, so it's kept
  }
}

async function hasOwnCommits(repoPath: string, branch: string, base: string): Promise<boolean> {
  if (!base || base === "HEAD") return true; // unknown base: assume it does, keep it
  try {
    return (await git(repoPath, "rev-list", "--count", `${base}..${branch}`)) !== "0";
  } catch {
    return true;
  }
}

/** Whether a detached worktree has work: uncommitted changes, or commits not on its base branch. */
async function worktreeHasWork(tr: TaskRepo): Promise<boolean> {
  if (await git(tr.worktreePath, "status", "--porcelain")) return true;
  if (!tr.baseBranch || tr.baseBranch === "HEAD") return false;
  try {
    await git(tr.worktreePath, "merge-base", "--is-ancestor", "HEAD", await baseRef(tr.worktreePath, tr.baseBranch));
    return false; // HEAD is already part of the base branch: nothing new
  } catch {
    return true;
  }
}

async function runSetupScript(task: Task, repo: Repo) {
  const tr = task.repos.find((r) => r.repoId === repo.id);
  if (!tr || !existsSync(join(tr.worktreePath, SETUP_SCRIPT))) return;
  const cmd = `(cd ${shellQuote(tr.worktreePath)} && bash ${SETUP_SCRIPT})`;
  await tmux("send-keys", "-t", `=${task.tmuxSession}:`, cmd, "Enter").catch(() => {});
}

/** Notes for the agent (and you) at the top of the task folder. */
/** Repos agents may mean, for use_repo: the project's first, then the others the app knows (not already copied). */
function knownRepos(task: Task): string[] {
  const project = task.projectId ? db.getProject(task.projectId) : undefined;
  const has = new Set(task.repos.map((r) => r.repoId));
  const all = db.listRepos().filter((r) => !has.has(r.id));
  const ofProject = all.filter((r) => project?.defaultRepoIds.includes(r.id));
  const others = all.filter((r) => !ofProject.includes(r)).slice(0, 15);
  const line = (r: Repo) => `- ${r.name}: ${r.repoPath}`;
  return [
    ...(ofProject.length ? [`Repos this project uses:`, ...ofProject.map(line), ""] : []),
    ...(others.length ? [`Other repos on this Mac the app knows:`, ...others.map(line), ""] : []),
  ];
}

function writeTaskNotes(task: Task) {
  if (!isManagedFolder(task.folderPath)) return;
  const project = task.projectId ? db.getProject(task.projectId) : undefined;
  const rule = branchRule(task);
  const ruleName = rule && applyRule(rule.template, { ticketKey: task.ticketKey, slug: titleSlug(task) });
  const ruleNote = rule
    ? ruleName
      ? `Named by the rule in ${rule.source} (\`${rule.written}\`).`
      : `The rule in ${rule.source} (\`${rule.written}\`) needs a ticket this task's title doesn't have, so Kuroko used ` +
        "`agent/<task name>`: rename it to follow the rule before pushing (`git branch -m <name>`)."
    : null;
  const lines = [
    `# ${task.title}`,
    "",
    task.ticketKey ? `Ticket: ${task.ticketKey}` : null,
    project
      ? `Project: ${project.title}. Shared instructions are in \`../../CLAUDE.md\` (loaded automatically); ` +
        `reference files for the whole project are in \`../../docs/\`.`
      : null,
    task.branch
      ? `Branch: \`${task.branch}\` (the same name in every repo that has changes).`
      : task.repos.length
        ? "No branch yet: the repos are detached at their base commit. The app creates the task's branch " +
          `(\`${ruleName || `agent/${taskName(task.title).name || task.name}`}\`) as soon as a repo has changes, keeping them; just edit and commit as usual.`
        : null,
    `Dev server port: \`$PORT\` (${task.port})`,
    "",
    ...(project
      ? [
          "## Keeping the project's notes current",
          "",
          "If you learn or decide something that future tasks in this project should know (a",
          "convention, a decision and why, a gotcha, a useful link), add it briefly to the",
          "matching section of `../../CLAUDE.md`. Only lasting things, not this task's progress.",
          "Add to what's there; don't rewrite or remove it.",
          "",
        ]
      : []),
    "## Repos",
    "",
    "Before changing a repo's code, call the `use_repo` tool with the repo's name, a path in it, or a",
    "GitHub owner/name (it clones repos that aren't on this Mac). It gives this task its own copy of the",
    "repo in this folder, on this task's branch, and returns the folder to work in. Never edit the user's",
    "own checkout of a repo; reading files anywhere is fine.",
    "",
    ...(task.repos.length
      ? [
          "This task's copies (each a separate git repository: run git inside it, commit to each separately):",
          ...task.repos.map((tr) => {
            const repo = db.getRepo(tr.repoId);
            return tr.freed
              ? `- \`${basename(tr.worktreePath)}/\`: freed when the task was completed (its branch is kept). Call \`use_repo\` to bring it back.`
              : `- \`${basename(tr.worktreePath)}/\`: a copy of ${repo?.repoPath ?? "?"} (from \`${tr.baseBranch}\`)`;
          }),
          "",
        ]
      : ["This task has no copies yet.", ""]),
    ...knownRepos(task),
    "",
    "## Notes",
    "",
    `\`${TASK_USER_NOTES}\` in this folder is the task's notes, which the user sees and edits in the side panel: links,`,
    "test logins, commands, anything worth keeping. Read it when it could help. Add to it when the user asks, or when",
    "you find something they'll want to keep (a URL, a test account you made). Don't remove or rewrite what's there.",
    "",
    "## Linking notes and Markdown files",
    "",
    "When you mention a Markdown file the user may want to read (an Obsidian note, a plan, a README), link it: the",
    "user clicks it to open it in the side panel. For a note in an Obsidian vault, link",
    "`obsidian://open?path=<the note's absolute path, URL-encoded>`; for any other .md file, `file://<absolute path>`.",
    "Use the note's title as the link text, e.g. [Agent Orchestrator - Decisions](obsidian://open?path=%2FUsers%2F…).",
    "",
    "## Committing, pushing and pull requests",
    "",
    "Only when the user asks, and do what they ask for, nothing more. You do these yourself, in each copy:",
    `- **Branch:** ${task.branch ? `\`${task.branch}\`, in every copy with changes.` : "Kuroko creates the task's branch within seconds of a copy's first change; `git branch --show-current` shows it."}`,
    ruleNote ? `  ${ruleNote}` : null,
    "  Push this name (`git push -u origin HEAD` pushes the branch you're on); never push an `agent/…` name to a repo",
    "  with naming rules. If the repo has rules Kuroko didn't follow (a push refused over the name), rename it",
    "  first: `git branch -m <name>` (the same name in every copy); Kuroko follows the rename. If you make the",
    "  branch yourself before the first change (`git switch -c <name>`), Kuroko keeps yours.",
    "  For another pull request from this task (separate work), start a new branch from the latest starting",
    "  branch: `git fetch origin`, then `git switch -c <name> origin/<base>`. Kuroko keeps track of every branch the",
    "  task works on. All of this task's chats share each copy, so a switch moves them all onto that branch.",
    "- **\"Push\" (no pull request mentioned):** commit, then put the work on the copy's starting branch (usually",
    "  main): `git fetch origin`, `git rebase origin/<base>`, `git push origin HEAD:<base>`. Don't open a pull request.",
    "  If the repo's own instructions say changes go through pull requests, or the push is refused (a protected",
    "  branch), push the task's branch instead (`git push -u origin HEAD`) and tell the user.",
    "- **\"Open a PR\":** push the task's branch (`git push -u origin HEAD`), then `gh pr create` into the starting",
    "  branch, following the repo's pull request template (`.github/pull_request_template.md` or similar) and its",
    "  conventions. Once the branch has an open pull request, a later \"push\" means pushing the branch, which updates it.",
  ].filter((l) => l !== null);
  // The part under the marker is the user's: kept every time the rest is rewritten.
  const file = join(task.folderPath, TASK_NOTES);
  let own = "";
  try {
    const before = readFileSync(file, "utf8");
    const at = before.indexOf(OWN_NOTES_MARKER);
    if (at >= 0) own = before.slice(at + OWN_NOTES_MARKER.length).replace(/^\n+/, "");
  } catch {
    // no file yet
  }
  writeFileSync(file, `${lines.join("\n").trimEnd()}\n\n${OWN_NOTES_MARKER}\n\n${own}`);
}

/** "PROJ-123 Fix checkout" → name "PROJ-123-fix-checkout", ticket "PROJ-123". */
function taskName(title: string): { name: string; ticketKey: string | null } {
  const m = title.match(/^\s*([A-Za-z][A-Za-z0-9]+-\d+)\b[\s:–-]*(.*)$/);
  if (m) {
    const key = m[1].toUpperCase();
    const rest = slug(m[2]);
    return { name: (rest ? `${key}-${rest}` : key).slice(0, 60), ticketKey: key };
  }
  return { name: slug(title), ticketKey: null };
}

function slug(s: string): string {
  return s.toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48);
}

function isUnder(path: string, dir: string): boolean {
  return resolve(path).startsWith(resolve(dir) + sep);
}

/** Task folders the app created (as opposed to pre-multi-repo worktrees). */
function isManagedFolder(path: string): boolean {
  return isUnder(path, TASKS_DIR) || isUnder(path, PROJECTS_DIR);
}

function shellQuote(s: string): string {
  return `'${s.replace(/'/g, `'\\''`)}'`;
}

export async function branchExists(repo: string, branch: string): Promise<boolean> {
  try {
    await git(repo, "rev-parse", "--verify", "--quiet", `refs/heads/${branch}`);
    return true;
  } catch {
    return false;
  }
}

function nextFreePort(): number {
  const used = db.usedPorts();
  let port = PORT_BASE;
  while (used.has(port)) port++;
  return port;
}

/** .env, .env.local etc. are usually untracked, so a fresh worktree lacks them. */
function copyEnvFiles(repo: string, worktree: string) {
  for (const file of readdirSync(repo)) {
    // Files only: a folder called .env (a Python environment) can't be copied this way.
    if (/^\.env(\..+)?$/.test(file) && !existsSync(join(worktree, file)) && statSync(join(repo, file), { throwIfNoEntry: false })?.isFile()) {
      copyFileSync(join(repo, file), join(worktree, file));
    }
  }
}
