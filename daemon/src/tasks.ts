// Repo and task lifecycle.
//
// A task is a unit of work (often a Jira ticket) spanning one or more repos:
//
//   ~/.agent-orchestrator/tasks/<task>/
//   ├── CLAUDE.md        generated: what the task is and which repos are here
//   ├── <repo-a>/        git worktree of repo A on branch agent/<task>
//   └── <repo-b>/        git worktree of repo B on the same branch
//
// The agent and the tmux terminal run in the task folder, so they see every
// repo side by side. Creating a task is all-or-nothing: if any step fails,
// everything done so far is undone.

import { randomUUID } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join, resolve, sep } from "node:path";
import * as db from "./db.ts";
import { errorMessage, git, tmux, tmuxHasSession } from "./exec.ts";
import { PROJECTS_DIR, TASKS_DIR, type Project, type Repo, type RepoInfo, type Task, type TaskRepo } from "./protocol.ts";

const PORT_BASE = 4100;
const SETUP_SCRIPT = ".agent-orchestrator/setup.sh";
const TASK_NOTES = "CLAUDE.md";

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
  return { branch, changedFiles: status ? status.split("\n").length : 0, lastCommit };
}

// ── Projects ────────────────────────────────────────────────────────────────

const PROJECT_NOTES_TEMPLATE = (title: string, description: string) => `# ${title}

Shared instructions for every task in this project. Every agent working on a
task here reads this file automatically.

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
    createdAt: new Date().toISOString(),
  };
  db.insertProject(project);
  return project;
}

export function updateProject(params: { projectId: string; title?: string; defaultRepoIds?: string[] }): Project {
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
  return db.getProject(project.id)!;
}

/** Unregisters the project. Its folder (notes, docs) stays on disk. */
export function removeProject(id: string) {
  if (!db.getProject(id)) throw new Error("Project not found");
  if (db.projectHasTasks(id)) throw new Error("Remove this project's tasks first.");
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

export async function createTask(params: { title: string; repoIds: string[]; projectId?: string | null }): Promise<Task> {
  const title = params.title.trim();
  if (!title) throw new Error("Give the task a title.");
  const project = params.projectId ? db.getProject(params.projectId) : undefined;
  if (params.projectId && !project) throw new Error("Project not found");
  const repos = [...new Set(params.repoIds)].map((id) => {
    const repo = db.getRepo(id);
    if (!repo) throw new Error("Repo not found");
    return repo;
  });
  if (repos.length === 0) throw new Error("Pick at least one repo.");

  const { name, ticketKey } = taskName(title);
  if (!name) throw new Error("The title needs at least one letter or number.");
  if (db.taskNameTaken(name)) throw new Error(`A task named "${name}" already exists.`);

  const branch = `agent/${name}`;
  // Inside the project folder, so the project's CLAUDE.md applies to this task too.
  const folderPath = project ? join(project.folderPath, "tasks", name) : join(TASKS_DIR, name);
  if (existsSync(folderPath)) throw new Error(`Folder already exists: ${folderPath}`);
  const tmuxSession = name;
  if (await tmuxHasSession(tmuxSession)) throw new Error(`tmux session ${tmuxSession} already exists.`);
  for (const repo of repos) {
    if (await branchExists(repo.repoPath, branch)) {
      throw new Error(`Branch ${branch} already exists in ${repo.name}. Pick another title or delete the branch.`);
    }
  }

  const port = nextFreePort();
  const created: { repo: Repo; taskRepo: TaskRepo }[] = [];
  let tmuxStarted = false;

  const undo = async () => {
    if (tmuxStarted) await tmux("kill-session", "-t", `=${tmuxSession}`).catch(() => {});
    for (const { repo, taskRepo } of created.reverse()) {
      await git(repo.repoPath, "worktree", "remove", "--force", taskRepo.worktreePath).catch(() => {});
      await git(repo.repoPath, "branch", "-D", branch).catch(() => {});
    }
    // Safe: the folder was checked not to exist before we started.
    rmSync(folderPath, { recursive: true, force: true });
    for (const { repo } of created) await git(repo.repoPath, "worktree", "prune").catch(() => {});
  };

  try {
    mkdirSync(folderPath, { recursive: true });

    // 1. One worktree per repo, all on the same branch.
    for (const repo of repos) {
      created.push({ repo, taskRepo: await addWorktree(repo, folderPath, branch) });
    }

    const now = new Date().toISOString();
    const task: Task = {
      id: randomUUID(),
      name,
      title,
      ticketKey,
      projectId: project?.id ?? null,
      status: "idle",
      branch,
      folderPath,
      tmuxSession,
      port,
      sessionId: null,
      repos: created.map((c) => c.taskRepo),
      createdAt: now,
      updatedAt: now,
    };
    writeTaskNotes(task);

    // 2. One terminal for the whole task, opened in the task folder.
    await tmux("new-session", "-d", "-s", tmuxSession, "-c", folderPath, "-e", `PORT=${port}`);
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
export async function addRepoToTask(params: { taskId: string; repoId: string }): Promise<Task> {
  const task = db.getTask(params.taskId);
  if (!task) throw new Error("Task not found");
  const repo = db.getRepo(params.repoId);
  if (!repo) throw new Error("Repo not found");
  if (task.repos.some((r) => r.repoId === repo.id)) throw new Error(`${repo.name} is already part of this task.`);
  if (!isManagedFolder(task.folderPath)) {
    throw new Error("This task was created before multi-repo support, so repos can't be added to it.");
  }
  if (await branchExists(repo.repoPath, task.branch)) {
    throw new Error(`Branch ${task.branch} already exists in ${repo.name}.`);
  }

  const taskRepo = await addWorktree(repo, task.folderPath, task.branch);
  try {
    db.insertTaskRepo(task.id, taskRepo);
  } catch (err) {
    await git(repo.repoPath, "worktree", "remove", "--force", taskRepo.worktreePath).catch(() => {});
    await git(repo.repoPath, "branch", "-D", task.branch).catch(() => {});
    throw err;
  }
  const updated = db.getTask(task.id)!;
  writeTaskNotes(updated);
  await runSetupScript(updated, repo);
  return updated;
}

export async function removeTask(params: { taskId: string; force?: boolean; deleteBranches?: boolean }) {
  const task = db.getTask(params.taskId);
  if (!task) throw new Error("Task not found");
  const parts = task.repos.map((tr) => ({ tr, repo: db.getRepo(tr.repoId) }));

  if (!params.force) {
    const dirty: string[] = [];
    for (const { tr, repo } of parts) {
      if (existsSync(tr.worktreePath) && (await git(tr.worktreePath, "status", "--porcelain"))) {
        dirty.push(repo?.name ?? tr.worktreePath);
      }
    }
    if (dirty.length) throw new Error(`UNCOMMITTED_CHANGES:${dirty.join(",")}`);
  }

  await tmux("kill-session", "-t", `=${task.tmuxSession}`).catch(() => {});

  for (const { tr, repo } of parts) {
    if (!repo) continue;
    if (existsSync(tr.worktreePath)) {
      await git(repo.repoPath, "worktree", "remove", ...(params.force ? ["--force"] : []), tr.worktreePath);
    } else {
      await git(repo.repoPath, "worktree", "prune").catch(() => {});
    }
    if (params.deleteBranches) await git(repo.repoPath, "branch", "-D", task.branch).catch(() => {});
  }

  // The task folder now only holds our generated notes; remove it if it's ours.
  if (isManagedFolder(task.folderPath) && existsSync(task.folderPath)) {
    rmSync(join(task.folderPath, TASK_NOTES), { force: true });
    try {
      rmdirSync(task.folderPath); // only succeeds if empty, so nothing unexpected is deleted
    } catch {}
  }

  db.deleteTask(task.id);
}

/**
 * Run at startup: bring tmux back in line with the database (e.g. after a
 * reboot killed the tmux server) and flag tasks whose files have vanished.
 */
export async function reconcile() {
  for (const task of db.listTasks()) {
    if (!existsSync(task.folderPath) || task.repos.some((r) => !existsSync(r.worktreePath))) {
      db.setTaskStatus(task.id, "error");
      continue;
    }
    if (!(await tmuxHasSession(task.tmuxSession))) {
      await tmux("new-session", "-d", "-s", task.tmuxSession, "-c", task.folderPath, "-e", `PORT=${task.port}`)
        .catch(() => {});
    }
  }
}

// ── Helpers ─────────────────────────────────────────────────────────────────

async function addWorktree(repo: Repo, folderPath: string, branch: string): Promise<TaskRepo> {
  const baseBranch = await git(repo.repoPath, "rev-parse", "--abbrev-ref", "HEAD");
  const worktreePath = join(folderPath, repo.name);
  try {
    await git(repo.repoPath, "worktree", "add", "-b", branch, worktreePath, "HEAD");
  } catch (err) {
    throw new Error(`${repo.name}: git worktree add failed: ${errorMessage(err)}`);
  }
  copyEnvFiles(repo.repoPath, worktreePath);
  return { repoId: repo.id, worktreePath, baseBranch };
}

async function runSetupScript(task: Task, repo: Repo) {
  const tr = task.repos.find((r) => r.repoId === repo.id);
  if (!tr || !existsSync(join(tr.worktreePath, SETUP_SCRIPT))) return;
  const cmd = `(cd ${shellQuote(tr.worktreePath)} && bash ${SETUP_SCRIPT})`;
  await tmux("send-keys", "-t", `=${task.tmuxSession}:`, cmd, "Enter").catch(() => {});
}

/** Notes for the agent (and you) at the top of the task folder. */
function writeTaskNotes(task: Task) {
  if (!isManagedFolder(task.folderPath)) return;
  const project = task.projectId ? db.getProject(task.projectId) : undefined;
  const lines = [
    `# ${task.title}`,
    "",
    task.ticketKey ? `Ticket: ${task.ticketKey}` : null,
    project
      ? `Project: ${project.title}. Shared instructions are in \`../../CLAUDE.md\` (loaded automatically); ` +
        `reference files for the whole project are in \`../../docs/\`.`
      : null,
    `Branch in every repo: \`${task.branch}\``,
    `Dev server port: \`$PORT\` (${task.port})`,
    "",
    "## Repos in this task",
    "",
    "Each folder below is a separate git repository (a worktree). Run git commands",
    "inside the repo folder, and commit to each repo separately.",
    "",
    ...task.repos.map((tr) => {
      const repo = db.getRepo(tr.repoId);
      return `- \`${basename(tr.worktreePath)}/\`: ${repo?.repoPath ?? "?"} (branched from \`${tr.baseBranch}\`)`;
    }),
    "",
  ].filter((l) => l !== null);
  writeFileSync(join(task.folderPath, TASK_NOTES), lines.join("\n"));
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

async function branchExists(repo: string, branch: string): Promise<boolean> {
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
    if (/^\.env(\..+)?$/.test(file) && !existsSync(join(worktree, file))) {
      copyFileSync(join(repo, file), join(worktree, file));
    }
  }
}
