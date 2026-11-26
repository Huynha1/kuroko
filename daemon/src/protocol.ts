// Wire protocol between the Tauri app and the daemon.
//
// Transport: a Unix domain socket (local only, no TCP port), one JSON object
// per line. The app sends requests; the daemon replies with a response carrying
// the same id, and pushes events at any time (state changes, later agent output).

import { homedir } from "node:os";
import { join } from "node:path";

export const STATE_DIR = process.env.AGENT_ORCHESTRATOR_HOME ?? join(homedir(), ".agent-orchestrator");
export const SOCKET_PATH = join(STATE_DIR, "daemon.sock");
export const PID_PATH = join(STATE_DIR, "daemon.pid");
export const DB_PATH = join(STATE_DIR, "state.db");
/** Tasks without a project: tasks/<task>/<repo>/ */
export const TASKS_DIR = join(STATE_DIR, "tasks");
/** Projects: projects/<project>/{CLAUDE.md, docs/, tasks/<task>/<repo>/} */
export const PROJECTS_DIR = join(STATE_DIR, "projects");

/** Our own tmux server (`tmux -L <name>`), so we never touch the user's tmux or ~/.tmux.conf. */
export const TMUX_SOCKET = "agent-orchestrator";

export const PROTOCOL_VERSION = 8;

export type TaskStatus = "running" | "needs_approval" | "idle" | "done" | "error";

/** The user's workflow label for a task (separate from the agent's status). */
export const TASK_LABELS = ["in-progress", "in-review", "blocked", "done"] as const;
export type TaskLabel = (typeof TASK_LABELS)[number];

/** Optional icon and colour shown next to a project or task (names from the app's palette). */
export interface Appearance {
  icon: string | null;
  color: string | null;
}

/** A git repository registered with the app. */
export interface Repo {
  id: string;
  name: string;
  repoPath: string;
  createdAt: string;
}

/**
 * A group of related tasks (like an epic) sharing instructions and reference
 * files. Its CLAUDE.md sits above every task folder in it, so Claude Code
 * loads it automatically for each task's agent.
 */
export interface Project {
  id: string;
  name: string;
  title: string;
  folderPath: string;
  /** Repos pre-ticked when creating a task in this project. */
  defaultRepoIds: string[];
  icon: string | null;
  color: string | null;
  createdAt: string;
}

/** One repo's part of a task: a worktree on the task's branch. */
export interface TaskRepo {
  repoId: string;
  worktreePath: string;
  baseBranch: string;
  /**
   * Whether this worktree is on the task's branch yet. Worktrees start detached
   * (no branch); the daemon creates the branch once the repo has changes.
   */
  branched: boolean;
}

/** A unit of work (e.g. a Jira ticket) spanning one or more repos. */
export interface Task {
  id: string;
  name: string;
  title: string;
  ticketKey: string | null;
  projectId: string | null;
  status: TaskStatus;
  branch: string;
  /** Where the agent and terminal run. Contains one worktree per repo. */
  folderPath: string;
  tmuxSession: string;
  port: number;
  sessionId: string | null;
  repos: TaskRepo[];
  label: TaskLabel | null;
  /** Flagged as urgent by the user: shown with a red "!" and listed first. */
  urgent: boolean;
  icon: string | null;
  color: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface Snapshot {
  projects: Project[];
  repos: Repo[];
  tasks: Task[];
}

export interface RepoInfo {
  branch: string;
  changedFiles: number;
  lastCommit: string;
}

export type Request = { id: number; method: string; params?: Record<string, unknown> };

export type Response =
  | { id: number; ok: true; result: unknown }
  | { id: number; ok: false; error: string };

export type Event =
  | { event: "hello"; protocolVersion: number; pid: number }
  | { event: "state"; snapshot: Snapshot };
