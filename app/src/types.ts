// Mirrors daemon/src/protocol.ts.

export type TaskStatus = "running" | "needs_approval" | "idle" | "done" | "error";

export interface Repo {
  id: string;
  name: string;
  repoPath: string;
  createdAt: string;
}

export interface Project {
  id: string;
  name: string;
  title: string;
  folderPath: string;
  defaultRepoIds: string[];
  icon: string | null;
  color: string | null;
  createdAt: string;
}

export interface TaskRepo {
  repoId: string;
  worktreePath: string;
  baseBranch: string;
  /** On the task's branch yet? Worktrees start without one until they have changes. */
  branched: boolean;
}

/** The user's workflow label for a task (separate from the agent's status). */
export type TaskLabel = "in-progress" | "in-review" | "blocked" | "done";

export interface Task {
  id: string;
  name: string;
  title: string;
  ticketKey: string | null;
  projectId: string | null;
  status: TaskStatus;
  branch: string;
  folderPath: string;
  tmuxSession: string;
  port: number;
  sessionId: string | null;
  repos: TaskRepo[];
  label: TaskLabel | null;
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

export type DaemonEvent =
  | { event: "hello"; protocolVersion: number; pid: number }
  | { event: "state"; snapshot: Snapshot }
  | { event: "disconnected" };

export type Selection =
  | { kind: "task"; id: string }
  | { kind: "repo"; id: string }
  | { kind: "project"; id: string }
  | null;

/** Which tasks the sidebar shows: all, those without a project, or one project's. */
/** Projects shown in the sidebar: null = all, else ticked project ids (and "none" for no project). */
export type ProjectFilter = string[] | null;
