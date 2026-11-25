export type TaskStatus = "running" | "needs_approval" | "idle" | "done" | "error";

export interface Project {
  id: string;
  name: string;
  repoPath: string;
}

export interface Task {
  id: string;
  projectId: string;
  title: string;
  status: TaskStatus;
  branch: string;
  worktreePath: string;
  tmuxSession: string;
  sessionId?: string;
  unread?: boolean;
}

export type ChatItem =
  | { kind: "user"; id: string; text: string }
  | { kind: "assistant"; id: string; text: string }
  | { kind: "tool"; id: string; name: string; summary: string; result?: string; isError?: boolean }
  | { kind: "approval"; id: string; tool: string; detail: string }
  | { kind: "result"; id: string; summary: string };
