// SQLite storage, owned by the daemon. Uses Node's built-in node:sqlite, so
// there is no native module to compile. Schema changes are tracked with
// PRAGMA user_version and migrated in place.

import { DatabaseSync } from "node:sqlite";
import { trackReply, usageFromResult, type LastReply, type UsageRow } from "./usage.ts";
import { DB_PATH, type Chat, type ChatUsage, type ChatMode, type Effort, type ChatEntry, type ChatEntryKind, type ChatStatus, type Project, type Repo, type Task, type TaskLabel, type TaskRepo, type TaskStatus } from "./protocol.ts";

const db = new DatabaseSync(DB_PATH);
db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;");

const SCHEMA_VERSION = 15;

const SCHEMA_V2 = `
  CREATE TABLE repos (
    id          TEXT PRIMARY KEY,
    name        TEXT NOT NULL UNIQUE,
    repo_path   TEXT NOT NULL UNIQUE,
    created_at  TEXT NOT NULL
  );
  CREATE TABLE tasks (
    id            TEXT PRIMARY KEY,
    name          TEXT NOT NULL UNIQUE,
    title         TEXT NOT NULL,
    ticket_key    TEXT,
    status        TEXT NOT NULL DEFAULT 'idle',
    branch        TEXT NOT NULL,
    folder_path   TEXT NOT NULL,
    tmux_session  TEXT NOT NULL UNIQUE,
    port          INTEGER NOT NULL UNIQUE,
    session_id    TEXT,
    created_at    TEXT NOT NULL,
    updated_at    TEXT NOT NULL
  );
  CREATE TABLE task_repos (
    task_id        TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    repo_id        TEXT NOT NULL REFERENCES repos(id),
    worktree_path  TEXT NOT NULL,
    base_branch    TEXT NOT NULL,
    added_at       TEXT NOT NULL,
    PRIMARY KEY (task_id, repo_id)
  );
`;

// v3: projects group tasks and share instructions; default repos per project.
const SCHEMA_V3 = `
  CREATE TABLE projects (
    id           TEXT PRIMARY KEY,
    name         TEXT NOT NULL UNIQUE,
    title        TEXT NOT NULL,
    folder_path  TEXT NOT NULL,
    created_at   TEXT NOT NULL
  );
  CREATE TABLE project_repos (
    project_id  TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    repo_id     TEXT NOT NULL REFERENCES repos(id) ON DELETE CASCADE,
    PRIMARY KEY (project_id, repo_id)
  );
  ALTER TABLE tasks ADD COLUMN project_id TEXT REFERENCES projects(id);
`;

// v4: optional icon and colour for projects and tasks.
const SCHEMA_V4 = `
  ALTER TABLE projects ADD COLUMN icon TEXT;
  ALTER TABLE projects ADD COLUMN color TEXT;
  ALTER TABLE tasks ADD COLUMN icon TEXT;
  ALTER TABLE tasks ADD COLUMN color TEXT;
`;

// v5: the user's workflow label per task.
const SCHEMA_V5 = `ALTER TABLE tasks ADD COLUMN label TEXT;`;

// v6: urgent flag per task.
const SCHEMA_V6 = `ALTER TABLE tasks ADD COLUMN urgent INTEGER NOT NULL DEFAULT 0;`;

// v7: worktrees start without a branch; existing ones already have theirs.
const SCHEMA_V7 = `ALTER TABLE task_repos ADD COLUMN branched INTEGER NOT NULL DEFAULT 1;`;

// v8: agent chats (one Claude session each) and their history.
const SCHEMA_V8 = `
  CREATE TABLE chats (
    id             TEXT PRIMARY KEY,
    task_id        TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    tab_key        TEXT NOT NULL,
    title          TEXT,
    title_by_user  INTEGER NOT NULL DEFAULT 0,
    session_id     TEXT,
    status         TEXT NOT NULL DEFAULT 'idle',
    error          TEXT,
    created_at     TEXT NOT NULL,
    updated_at     TEXT NOT NULL,
    UNIQUE (task_id, tab_key)
  );
  CREATE TABLE chat_events (
    chat_id  TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
    seq      INTEGER NOT NULL,
    at       TEXT NOT NULL,
    kind     TEXT NOT NULL,
    data     TEXT NOT NULL,
    PRIMARY KEY (chat_id, seq)
  );
`;

// v9: model, permission mode and effort per chat (null = Claude Code's default).
const SCHEMA_V9 = `
  ALTER TABLE chats ADD COLUMN model TEXT;
  ALTER TABLE chats ADD COLUMN permission_mode TEXT NOT NULL DEFAULT 'default';
  ALTER TABLE chats ADD COLUMN effort TEXT;
`;

// v10: tasks can be marked completed (and delete themselves a week later).
const SCHEMA_V10 = `ALTER TABLE tasks ADD COLUMN completed_at TEXT;`;

// v11: usage per finished turn, for the status line (and later totals per task, project and day).
const SCHEMA_V11 = `
  CREATE TABLE chat_usage (
    id                  INTEGER PRIMARY KEY AUTOINCREMENT,
    chat_id             TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
    task_id             TEXT NOT NULL,
    at                  TEXT NOT NULL,
    session_id          TEXT,
    model               TEXT,
    cost_usd            REAL NOT NULL,
    input_tokens        INTEGER NOT NULL,
    output_tokens       INTEGER NOT NULL,
    cache_read_tokens   INTEGER NOT NULL,
    cache_write_tokens  INTEGER NOT NULL,
    duration_ms         INTEGER NOT NULL,
    api_ms              INTEGER NOT NULL,
    context_tokens      INTEGER,
    context_window      INTEGER
  );
  CREATE INDEX chat_usage_chat ON chat_usage (chat_id, id);
  CREATE INDEX chat_usage_at ON chat_usage (at);
`;

// v12: a chat handed over to the CLI in a terminal ("Open in terminal").
const SCHEMA_V12 = `
  ALTER TABLE chats ADD COLUMN terminal TEXT;
  ALTER TABLE chats ADD COLUMN terminal_from INTEGER;
`;

// v13: every branch a task has worked on (a chat may open several pull requests in turn),
// besides its first one in \`branch\`. Deleting the task deletes them all.
const SCHEMA_V13 = `ALTER TABLE tasks ADD COLUMN other_branches TEXT NOT NULL DEFAULT '[]';`;

// v14: a completed task's copies are freed straight away (the files deleted, the
// branch kept); \`freed_on\` holds the branch the copy was on ("" detached) until reopened.
const SCHEMA_V14 = `ALTER TABLE task_repos ADD COLUMN freed_on TEXT;`;

// v15: a project's branch name template ("EEAC-{n}-{slug}", or a prefix), for its tasks' branches.
const SCHEMA_V15 = `ALTER TABLE projects ADD COLUMN branch_template TEXT;`;

migrate();

function migrate() {
  const version = (db.prepare("PRAGMA user_version").get() as { user_version: number }).user_version;
  if (version >= SCHEMA_VERSION) return;

  db.exec("BEGIN");
  try {
    if (version < 2) migrateToV2();
    if (version < 3) db.exec(SCHEMA_V3);
    if (version < 4) db.exec(SCHEMA_V4);
    if (version < 5) db.exec(SCHEMA_V5);
    if (version < 6) db.exec(SCHEMA_V6);
    if (version < 7) db.exec(SCHEMA_V7);
    if (version < 8) db.exec(SCHEMA_V8);
    if (version < 9) db.exec(SCHEMA_V9);
    if (version < 10) db.exec(SCHEMA_V10);
    if (version < 11) {
      db.exec(SCHEMA_V11);
      backfillUsage();
    }
    if (version < 12) db.exec(SCHEMA_V12);
    if (version < 13) db.exec(SCHEMA_V13);
    if (version < 14) db.exec(SCHEMA_V14);
    if (version < 15) db.exec(SCHEMA_V15);
    db.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`);
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}

function migrateToV2() {
  const hasTable = (name: string) =>
    !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name);

  if (hasTable("projects")) {
    // v1 (Phase 2 first draft): one repo ("project") per task. Each old task
    // keeps its worktree where it is, and that worktree becomes its folder.
    db.exec("ALTER TABLE tasks RENAME TO tasks_v1; ALTER TABLE projects RENAME TO projects_v1;");
    db.exec(SCHEMA_V2);
    db.exec(`
      INSERT INTO repos (id, name, repo_path, created_at)
        SELECT id, name, repo_path, created_at FROM projects_v1;
      INSERT INTO tasks (id, name, title, ticket_key, status, branch, folder_path, tmux_session, port, session_id, created_at, updated_at)
        SELECT id, name, title, NULL, status, branch, worktree_path, tmux_session, port, session_id, created_at, updated_at FROM tasks_v1;
      INSERT INTO task_repos (task_id, repo_id, worktree_path, base_branch, added_at)
        SELECT id, project_id, worktree_path, base_branch, created_at FROM tasks_v1;
      DROP TABLE tasks_v1;
      DROP TABLE projects_v1;
    `);
  } else {
    db.exec(SCHEMA_V2);
  }
}

type Row = Record<string, unknown>;

const toRepo = (r: Row): Repo => ({
  id: r.id as string,
  name: r.name as string,
  repoPath: r.repo_path as string,
  createdAt: r.created_at as string,
});

const toTaskRepo = (r: Row): TaskRepo => ({
  repoId: r.repo_id as string,
  worktreePath: r.worktree_path as string,
  baseBranch: r.base_branch as string,
  branched: Number(r.branched ?? 1) === 1,
  freed: r.freed_on !== null && r.freed_on !== undefined,
});

/** The task's first branch, then any others it has worked on. */
function allBranches(r: Row): string[] {
  let others: string[] = [];
  try {
    others = JSON.parse((r.other_branches as string | null) ?? "[]");
  } catch {
    // unreadable: just the first
  }
  return [...new Set([r.branch as string, ...others].filter(Boolean))];
}

function toTask(r: Row): Task {
  return {
    id: r.id as string,
    name: r.name as string,
    title: r.title as string,
    ticketKey: (r.ticket_key as string | null) ?? null,
    projectId: (r.project_id as string | null) ?? null,
    status: r.status as TaskStatus,
    branch: r.branch as string,
    branches: allBranches(r),
    folderPath: r.folder_path as string,
    tmuxSession: r.tmux_session as string,
    port: r.port as number,
    sessionId: (r.session_id as string | null) ?? null,
    repos: db
      .prepare("SELECT * FROM task_repos WHERE task_id = ? ORDER BY added_at")
      .all(r.id as string)
      .map(toTaskRepo),
    label: (r.label as TaskLabel | null) ?? null,
    urgent: Number(r.urgent ?? 0) === 1,
    completedAt: (r.completed_at as string | null) ?? null,
    icon: (r.icon as string | null) ?? null,
    color: (r.color as string | null) ?? null,
    createdAt: r.created_at as string,
    updatedAt: r.updated_at as string,
  };
}

// ── Projects ────────────────────────────────────────────────────────────────

function toProject(r: Row): Project {
  return {
    id: r.id as string,
    name: r.name as string,
    title: r.title as string,
    folderPath: r.folder_path as string,
    defaultRepoIds: db
      .prepare("SELECT repo_id FROM project_repos WHERE project_id = ?")
      .all(r.id as string)
      .map((x) => x.repo_id as string),
    icon: (r.icon as string | null) ?? null,
    color: (r.color as string | null) ?? null,
    branchTemplate: (r.branch_template as string | null) ?? null,
    createdAt: r.created_at as string,
  };
}

export function listProjects(): Project[] {
  return db.prepare("SELECT * FROM projects ORDER BY title COLLATE NOCASE").all().map(toProject);
}

export function getProject(id: string): Project | undefined {
  const r = db.prepare("SELECT * FROM projects WHERE id = ?").get(id);
  return r ? toProject(r) : undefined;
}

export function projectNameTaken(name: string): boolean {
  return !!db.prepare("SELECT 1 FROM projects WHERE name = ?").get(name);
}

export function insertProject(p: Project) {
  db.exec("BEGIN");
  try {
    db.prepare("INSERT INTO projects (id, name, title, folder_path, created_at) VALUES (?, ?, ?, ?, ?)")
      .run(p.id, p.name, p.title, p.folderPath, p.createdAt);
    setProjectRepos(p.id, p.defaultRepoIds);
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}

export function updateProjectTitle(id: string, title: string) {
  db.prepare("UPDATE projects SET title = ? WHERE id = ?").run(title, id);
}

export function setProjectBranchTemplate(id: string, template: string | null) {
  db.prepare("UPDATE projects SET branch_template = ? WHERE id = ?").run(template, id);
}

export function setProjectRepos(id: string, repoIds: string[]) {
  db.prepare("DELETE FROM project_repos WHERE project_id = ?").run(id);
  const insert = db.prepare("INSERT INTO project_repos (project_id, repo_id) VALUES (?, ?)");
  for (const repoId of new Set(repoIds)) insert.run(id, repoId);
}

export function deleteProject(id: string) {
  db.prepare("DELETE FROM projects WHERE id = ?").run(id);
}

export function projectHasTasks(id: string): boolean {
  return !!db.prepare("SELECT 1 FROM tasks WHERE project_id = ? LIMIT 1").get(id);
}

// ── Repos ───────────────────────────────────────────────────────────────────

export function listRepos(): Repo[] {
  return db.prepare("SELECT * FROM repos ORDER BY name").all().map(toRepo);
}

export function getRepo(id: string): Repo | undefined {
  const r = db.prepare("SELECT * FROM repos WHERE id = ?").get(id);
  return r ? toRepo(r) : undefined;
}

export function findRepoByPath(repoPath: string): Repo | undefined {
  const r = db.prepare("SELECT * FROM repos WHERE repo_path = ?").get(repoPath);
  return r ? toRepo(r) : undefined;
}

export function insertRepo(repo: Repo) {
  db.prepare("INSERT INTO repos (id, name, repo_path, created_at) VALUES (?, ?, ?, ?)")
    .run(repo.id, repo.name, repo.repoPath, repo.createdAt);
}

export function deleteRepo(id: string) {
  db.prepare("DELETE FROM repos WHERE id = ?").run(id);
}

export function repoInUse(id: string): boolean {
  return !!db.prepare("SELECT 1 FROM task_repos WHERE repo_id = ? LIMIT 1").get(id);
}

// ── Tasks ───────────────────────────────────────────────────────────────────

export function listTasks(): Task[] {
  return db.prepare("SELECT * FROM tasks ORDER BY created_at DESC").all().map(toTask);
}

export function getTask(id: string): Task | undefined {
  const r = db.prepare("SELECT * FROM tasks WHERE id = ?").get(id);
  return r ? toTask(r) : undefined;
}

export function taskNameTaken(name: string): boolean {
  return !!db.prepare("SELECT 1 FROM tasks WHERE name = ?").get(name);
}

/** Inserts the task and its repo rows in one transaction. */
export function insertTask(t: Task) {
  db.exec("BEGIN");
  try {
    db.prepare(`
      INSERT INTO tasks (id, name, title, ticket_key, project_id, status, branch, folder_path,
        tmux_session, port, session_id, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(t.id, t.name, t.title, t.ticketKey, t.projectId, t.status, t.branch, t.folderPath,
      t.tmuxSession, t.port, t.sessionId, t.createdAt, t.updatedAt);
    for (const r of t.repos) insertTaskRepo(t.id, r);
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}

export function insertTaskRepo(taskId: string, r: TaskRepo) {
  db.prepare(
    "INSERT INTO task_repos (task_id, repo_id, worktree_path, base_branch, branched, added_at) VALUES (?, ?, ?, ?, ?, ?)",
  ).run(taskId, r.repoId, r.worktreePath, r.baseBranch, r.branched ? 1 : 0, new Date().toISOString());
  db.prepare("UPDATE tasks SET updated_at = ? WHERE id = ?").run(new Date().toISOString(), taskId);
}

export function deleteTask(id: string) {
  db.prepare("DELETE FROM tasks WHERE id = ?").run(id);
}

/** Remembers another branch the task worked on (a second pull request). */
export function addTaskBranch(id: string, branch: string) {
  const row = db.prepare("SELECT branch, other_branches FROM tasks WHERE id = ?").get(id) as Row | undefined;
  if (!row || allBranches(row).includes(branch)) return;
  const others = allBranches(row).filter((b) => b !== row.branch);
  db.prepare("UPDATE tasks SET other_branches = ?, updated_at = ? WHERE id = ?").run(JSON.stringify([...others, branch]), new Date().toISOString(), id);
}

/** A branch renamed (or deleted): the task forgets the old name. */
export function forgetTaskBranch(id: string, branch: string) {
  const row = db.prepare("SELECT branch, other_branches FROM tasks WHERE id = ?").get(id) as Row | undefined;
  if (!row) return;
  const others = allBranches(row).filter((b) => b !== row.branch && b !== branch);
  db.prepare("UPDATE tasks SET other_branches = ? WHERE id = ?").run(JSON.stringify(others), id);
}

export function setTaskBranch(id: string, branch: string) {
  db.prepare("UPDATE tasks SET branch = ?, updated_at = ? WHERE id = ?").run(branch, new Date().toISOString(), id);
}

export function setTaskTitle(id: string, title: string, ticketKey: string | null) {
  db.prepare("UPDATE tasks SET title = ?, ticket_key = ?, updated_at = ? WHERE id = ?")
    .run(title, ticketKey, new Date().toISOString(), id);
}

/** Links a task to a Jira ticket (Issues → Link to task), or unlinks it. */
export function setTaskTicket(id: string, ticketKey: string | null) {
  db.prepare("UPDATE tasks SET ticket_key = ?, updated_at = ? WHERE id = ?").run(ticketKey, new Date().toISOString(), id);
}

/** Records a task's new folder and worktree paths after moving it between projects. */
export function setTaskLocation(
  id: string,
  projectId: string | null,
  folderPath: string,
  worktrees: { repoId: string; worktreePath: string }[],
) {
  db.exec("BEGIN");
  try {
    db.prepare("UPDATE tasks SET project_id = ?, folder_path = ?, updated_at = ? WHERE id = ?")
      .run(projectId, folderPath, new Date().toISOString(), id);
    const update = db.prepare("UPDATE task_repos SET worktree_path = ? WHERE task_id = ? AND repo_id = ?");
    for (const w of worktrees) update.run(w.worktreePath, id, w.repoId);
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}

export function setAppearance(kind: "task" | "project", id: string, icon: string | null, color: string | null) {
  const table = kind === "task" ? "tasks" : "projects";
  db.prepare(`UPDATE ${table} SET icon = ?, color = ? WHERE id = ?`).run(icon, color, id);
}

export function setTaskLabel(id: string, label: TaskLabel | null) {
  db.prepare("UPDATE tasks SET label = ?, updated_at = ? WHERE id = ?").run(label, new Date().toISOString(), id);
}

export function setTaskCompleted(id: string, completedAt: string | null) {
  db.prepare("UPDATE tasks SET completed_at = ?, updated_at = ? WHERE id = ?").run(completedAt, new Date().toISOString(), id);
}

export function setTaskUrgent(id: string, urgent: boolean) {
  db.prepare("UPDATE tasks SET urgent = ?, updated_at = ? WHERE id = ?").run(urgent ? 1 : 0, new Date().toISOString(), id);
}

export function setTaskRepoBranched(taskId: string, repoId: string, branched = true) {
  db.prepare("UPDATE task_repos SET branched = ? WHERE task_id = ? AND repo_id = ?").run(branched ? 1 : 0, taskId, repoId);
}

/** A copy freed (its files deleted), remembering the branch it was on ("" detached); null: back again. */
export function setTaskRepoFreed(taskId: string, repoId: string, branch: string | null) {
  db.prepare("UPDATE task_repos SET freed_on = ? WHERE task_id = ? AND repo_id = ?").run(branch, taskId, repoId);
}

/** The branch a freed copy was on ("" detached); undefined if it isn't freed. */
export function freedBranch(taskId: string, repoId: string): string | undefined {
  const row = db.prepare("SELECT freed_on FROM task_repos WHERE task_id = ? AND repo_id = ?").get(taskId, repoId) as Row | undefined;
  return row?.freed_on === null || row?.freed_on === undefined ? undefined : String(row.freed_on);
}

export function setTaskStatus(id: string, status: TaskStatus) {
  db.prepare("UPDATE tasks SET status = ?, updated_at = ? WHERE id = ?").run(status, new Date().toISOString(), id);
}

export function usedPorts(): Set<number> {
  return new Set(db.prepare("SELECT port FROM tasks").all().map((r) => r.port as number));
}

// ── Chats ───────────────────────────────────────────────────────────────────

const toChat = (r: Row): Chat => ({
  id: r.id as string,
  taskId: r.task_id as string,
  tabKey: r.tab_key as string,
  title: (r.title as string | null) ?? null,
  titleByUser: Number(r.title_by_user) === 1,
  sessionId: (r.session_id as string | null) ?? null,
  model: (r.model as string | null) ?? null,
  permissionMode: (r.permission_mode as ChatMode | null) ?? "default",
  effort: (r.effort as Effort | null) ?? null,
  status: r.status as ChatStatus,
  error: (r.error as string | null) ?? null,
  usage: usageOf(r.id as string),
  terminal: (r.terminal as string | null) ?? null,
  createdAt: r.created_at as string,
  updatedAt: r.updated_at as string,
});

export function listChats(): Chat[] {
  return db.prepare("SELECT * FROM chats ORDER BY created_at").all().map(toChat);
}

export function getChat(id: string): Chat | undefined {
  const r = db.prepare("SELECT * FROM chats WHERE id = ?").get(id);
  return r ? toChat(r) : undefined;
}

export function findChat(taskId: string, tabKey: string): Chat | undefined {
  const r = db.prepare("SELECT * FROM chats WHERE task_id = ? AND tab_key = ?").get(taskId, tabKey);
  return r ? toChat(r) : undefined;
}

export function chatsOfTask(taskId: string): Chat[] {
  return db.prepare("SELECT * FROM chats WHERE task_id = ? ORDER BY created_at").all(taskId).map(toChat);
}

export function insertChat(c: Chat) {
  db.prepare(`
    INSERT INTO chats (id, task_id, tab_key, title, title_by_user, session_id, model, permission_mode, effort, status, error, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(c.id, c.taskId, c.tabKey, c.title, c.titleByUser ? 1 : 0, c.sessionId, c.model, c.permissionMode, c.effort, c.status, c.error, c.createdAt, c.updatedAt);
}

export function setChatStatus(id: string, status: ChatStatus, error: string | null = null) {
  db.prepare("UPDATE chats SET status = ?, error = ?, updated_at = ? WHERE id = ?").run(status, error, new Date().toISOString(), id);
}

export function setChatModel(id: string, model: string | null) {
  db.prepare("UPDATE chats SET model = ? WHERE id = ?").run(model, id);
}

export function setChatMode(id: string, mode: ChatMode) {
  db.prepare("UPDATE chats SET permission_mode = ? WHERE id = ?").run(mode, id);
}

export function setChatEffort(id: string, effort: Effort | null) {
  db.prepare("UPDATE chats SET effort = ? WHERE id = ?").run(effort, id);
}

/** Hands a chat to a terminal (session name, and how many session messages existed then), or takes it back (null). */
export function setChatTerminal(id: string, terminal: string | null, from: number | null) {
  db.prepare("UPDATE chats SET terminal = ?, terminal_from = ? WHERE id = ?").run(terminal, from, id);
}

export function chatTerminalFrom(id: string): number {
  const r = db.prepare("SELECT terminal_from FROM chats WHERE id = ?").get(id) as { terminal_from: number | null } | undefined;
  return r?.terminal_from ?? 0;
}

export function touchChat(id: string) {
  db.prepare("UPDATE chats SET updated_at = ? WHERE id = ?").run(new Date().toISOString(), id);
}

export function setChatSession(id: string, sessionId: string) {
  db.prepare("UPDATE chats SET session_id = ? WHERE id = ?").run(sessionId, id);
}

export function setChatTitle(id: string, title: string | null, byUser: boolean) {
  db.prepare("UPDATE chats SET title = ?, title_by_user = ?, updated_at = ? WHERE id = ?")
    .run(title, byUser ? 1 : 0, new Date().toISOString(), id);
}

export function deleteChat(id: string) {
  db.prepare("DELETE FROM chats WHERE id = ?").run(id);
}

/** Appends to a chat's history and returns the stored entry. */
export function appendChatEntry(chatId: string, kind: ChatEntryKind, data: unknown): ChatEntry {
  const last = db.prepare("SELECT MAX(seq) AS seq FROM chat_events WHERE chat_id = ?").get(chatId) as { seq: number | null };
  const entry: ChatEntry = { seq: (last.seq ?? 0) + 1, at: new Date().toISOString(), kind, data };
  db.prepare("INSERT INTO chat_events (chat_id, seq, at, kind, data) VALUES (?, ?, ?, ?, ?)")
    .run(chatId, entry.seq, entry.at, kind, JSON.stringify(data));
  return entry;
}

/** One stored entry, whole. */
export function chatEntry(chatId: string, seq: number): ChatEntry | null {
  const r = db.prepare("SELECT seq, at, kind, data FROM chat_events WHERE chat_id = ? AND seq = ?").get(chatId, seq);
  return r ? { seq: r.seq as number, at: r.at as string, kind: r.kind as ChatEntryKind, data: JSON.parse(r.data as string) } : null;
}

export function chatHistory(chatId: string, afterSeq = 0, limit = -1): ChatEntry[] {
  return db
    .prepare("SELECT seq, at, kind, data FROM chat_events WHERE chat_id = ? AND seq > ? ORDER BY seq LIMIT ?")
    .all(chatId, afterSeq, limit)
    .map((r) => ({ seq: r.seq as number, at: r.at as string, kind: r.kind as ChatEntryKind, data: JSON.parse(r.data as string) }));
}

// ── Usage ───────────────────────────────────────────────────────────────────

/** Stores a finished turn's usage; returns its row id (to add the exact context size later). */
export function insertUsage(chatId: string, taskId: string, u: UsageRow, at = new Date().toISOString()): number {
  const r = db.prepare(`
    INSERT INTO chat_usage (chat_id, task_id, at, session_id, model, cost_usd, input_tokens, output_tokens,
      cache_read_tokens, cache_write_tokens, duration_ms, api_ms, context_tokens, context_window)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(chatId, taskId, at, u.sessionId, u.model, u.costUsd, u.inputTokens, u.outputTokens,
    u.cacheReadTokens, u.cacheWriteTokens, u.durationMs, u.apiMs, u.contextTokens, u.contextWindow);
  return Number(r.lastInsertRowid);
}

/** The SDK's exact context report, which arrives just after the turn's row. */
export function setUsageContext(id: number, tokens: number, window: number) {
  db.prepare("UPDATE chat_usage SET context_tokens = ?, context_window = ? WHERE id = ?").run(tokens, window, id);
}

function usageOf(chatId: string): ChatUsage | null {
  const [last, prev] = db.prepare("SELECT * FROM chat_usage WHERE chat_id = ? ORDER BY id DESC LIMIT 2").all(chatId);
  if (!last) return null;
  const totals = db
    .prepare("SELECT COUNT(*) AS turns, SUM(duration_ms) AS work, SUM(api_ms) AS api FROM chat_usage WHERE chat_id = ?")
    .get(chatId) as { turns: number; work: number; api: number };
  const n = (r: Row | undefined, k: string) => Number(r?.[k] ?? 0);
  // Totals run on within one session; a new session (or a /clear) starts again from zero.
  const continues = !!prev && prev.session_id === last.session_id && n(last, "cost_usd") >= n(prev, "cost_usd");
  const turn = (k: string) => n(last, k) - (continues ? n(prev, k) : 0);
  return {
    model: (last.model as string | null) ?? null,
    contextTokens: (last.context_tokens as number | null) ?? null,
    contextWindow: (last.context_window as number | null) ?? null,
    costUsd: n(last, "cost_usd"),
    turnCostUsd: turn("cost_usd"),
    inputTokens: n(last, "input_tokens"),
    outputTokens: n(last, "output_tokens"),
    cacheReadTokens: n(last, "cache_read_tokens"),
    cacheWriteTokens: n(last, "cache_write_tokens"),
    turnInputTokens: turn("input_tokens") + turn("cache_read_tokens") + turn("cache_write_tokens"),
    turnOutputTokens: turn("output_tokens"),
    turns: totals.turns,
    workMs: totals.work ?? 0,
    apiMs: totals.api ?? 0,
    lastTurnMs: n(last, "duration_ms"),
    at: last.at as string,
  };
}

/** v11: rebuilds usage rows from the results already in each chat's history. */
function backfillUsage() {
  const chats = db.prepare("SELECT id, task_id FROM chats").all();
  const events = db.prepare("SELECT at, data FROM chat_events WHERE chat_id = ? AND kind = 'sdk' ORDER BY seq");
  for (const c of chats) {
    const last: LastReply = { model: null, contextTokens: null };
    for (const e of events.all(c.id as string)) {
      const msg = JSON.parse(e.data as string) as { type?: string };
      trackReply(last, msg);
      if (msg.type === "result") insertUsage(c.id as string, c.task_id as string, usageFromResult(msg, last), e.at as string);
    }
  }
}
