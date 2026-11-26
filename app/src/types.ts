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
  createdAt: string;
}

export interface TaskRepo {
  repoId: string;
  worktreePath: string;
  baseBranch: string;
}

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
export type ProjectFilter = "all" | "none" | string;
