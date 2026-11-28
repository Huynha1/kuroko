// Repo and task lifecycle.
//
// A task is a unit of work (often a Jira ticket) spanning one or more repos:
//
//   ~/.agent-orchestrator/tasks/<task>/
//   ├── CLAUDE.md        generated: what the task is and which repos are here
//   ├── <repo-a>/        git worktree of repo A (detached until it has changes,
//   └── <repo-b>/        then on branch agent/<task>; the same name in every repo)
//
// The agent and the tmux terminal run in the task folder, so they see every
// repo side by side. Creating a task is all-or-nothing: if any step fails,
// everything done so far is undone.

import { randomUUID } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve, sep } from "node:path";
import * as chats from "./chats.ts";
import { moveSessions } from "./claudeSessions.ts";
import * as db from "./db.ts";
import { EXTRA_SEPARATOR, errorMessage, git, isTaskSession, taskSessions, tmux, tmuxAttachCommand, tmuxHasSession, tmuxIsIdle, tmuxSessionNames } from "./exec.ts";
import { COMPLETED_TTL_MS, NEW_CHAT_TITLE, PROJECTS_DIR, TASKS_DIR, TASK_LABELS, type Project, type Repo, type RepoInfo, type Task, type TaskLabel, type TaskRepo } from "./protocol.ts";

const PORT_BASE = 4100;
const SETUP_SCRIPT = ".agent-orchestrator/setup.sh";
const TASK_NOTES = "CLAUDE.md";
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
  return { branch, changedFiles: status ? status.split("\n").length : 0, lastCommit };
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
}): Promise<Task> {
  const title = params.title.trim();
  if (!title) throw new Error("Give the task a title.");
  const project = params.projectId ? db.getProject(params.projectId) : undefined;
  if (params.projectId && !project) throw new Error("Project not found");
  const repos = [...new Set(params.repoIds)].map((id) => {
    const repo = db.getRepo(id);
    if (!repo) throw new Error("Repo not found");
    return repo;
  });
  const derived = taskName(title);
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
  for (const tr of task.repos) {
    if (tr.branched || !existsSync(tr.worktreePath)) continue;
    const repo = db.getRepo(tr.repoId);
    if (!repo || !(await worktreeHasWork(tr))) continue;
    if (!branch) branch = await freeBranchName(task);
    try {
      // switch -c keeps both uncommitted changes and detached commits.
      await git(tr.worktreePath, "switch", "-c", branch);
    } catch (err) {
      console.error(`[branches] ${task.name}/${repo.name}: couldn't create ${branch}: ${errorMessage(err)}`);
      continue;
    }
    if (!task.branch) db.setTaskBranch(task.id, branch);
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
    if (t.repos.some((r) => !r.branched)) changed = (await syncTaskBranches(t.id)) || changed;
  }
  return changed;
}

/** agent/<name from the title>, with -2, -3… if it's taken in any of the task's repos. */
async function freeBranchName(task: Task): Promise<string> {
  const base = `agent/${taskName(task.title).name || task.name}`;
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
    if (!tr.branched || !current.branch) continue;
    // Delete the branch if asked, or if it has no commits of its own (nothing to lose).
    if (params.deleteBranches || !(await hasOwnCommits(repo.repoPath, current.branch, tr.baseBranch))) {
      await git(repo.repoPath, "branch", "-D", current.branch).catch(() => {});
    }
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
export function setTaskCompleted(taskId: string, completed: boolean) {
  if (!db.getTask(taskId)) throw new Error("Task not found");
  if (completed) chats.closeTask(taskId);
  db.setTaskCompleted(taskId, completed ? new Date().toISOString() : null);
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

export function renameTask(taskId: string, title: string): Task {
  const task = db.getTask(taskId);
  if (!task) throw new Error("Task not found");
  const t = title.trim();
  if (!t) throw new Error("Give the task a title.");
  db.setTaskTitle(task.id, t, taskName(t).ticketKey);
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
    for (const { repo, to } of parts) if (repo) await git(repo.repoPath, "worktree", "repair", to);
  } catch (err) {
    renameSync(target, task.folderPath);
    for (const { repo, tr } of parts) if (repo) await git(repo.repoPath, "worktree", "repair", tr.worktreePath).catch(() => {});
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

// ── Terminals ───────────────────────────────────────────────────────────────
//
// Each terminal tab is its own tmux session: <task> for the first, then
// <task>__2, <task>__3, … Separate sessions (rather than windows in one
// session) because tmux clients attached to the same session always show the
// same window, so two tabs would mirror each other.



async function startSession(task: Task, session: string) {
  await tmux("new-session", "-d", "-s", session, "-c", task.folderPath, "-e", `PORT=${task.port}`);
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
    if ((await tmuxHasSession(session)) && (await tmuxIsIdle(session))) return { session, created: false };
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
  return tmuxAttachCommand(session);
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
      await tmux("new-session", "-d", "-s", task.tmuxSession, "-c", task.folderPath, "-e", `PORT=${task.port}`)
        .catch(() => {});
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
  const baseBranch = await git(repo.repoPath, "rev-parse", "--abbrev-ref", "HEAD");
  const worktreePath = join(folderPath, repo.name);
  try {
    await git(repo.repoPath, "worktree", "add", "--detach", worktreePath, "HEAD");
  } catch (err) {
    throw new Error(`${repo.name}: git worktree add failed: ${errorMessage(err)}`);
  }
  copyEnvFiles(repo.repoPath, worktreePath);
  return { repoId: repo.id, worktreePath, baseBranch, branched: false };
}

/** Whether a branch has commits that its base branch doesn't. */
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
    await git(tr.worktreePath, "merge-base", "--is-ancestor", "HEAD", tr.baseBranch);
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
    task.branch
      ? `Branch: \`${task.branch}\` (the same name in every repo that has changes).`
      : task.repos.length
        ? "No branch yet: the repos are detached at their base commit. The app creates a branch named " +
          "after this task as soon as a repo has changes, keeping them; just edit and commit as usual."
        : "No repos attached yet. If the work needs a repo's code, don't edit the user's own checkout elsewhere " +
          "(e.g. in ~/projects): ask them to add the repo to this task first (Add repo in the app), so you work " +
          "on a copy of it here, on this task's branch. Reading files elsewhere is fine.",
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
