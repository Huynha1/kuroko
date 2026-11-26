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
  /** When marked completed (deleted a week later); null = open. */
  completedAt: string | null;
  icon: string | null;
  color: string | null;
  createdAt: string;
  updatedAt: string;
}

/** What one chat's agent is doing (mirrors daemon/src/protocol.ts). */
export type ChatStatus = "idle" | "running" | "needs_approval" | "error";

/** One chat tab: its own Claude session in the task folder. `tabKey` is "main" for a task's first chat. */
export interface Chat {
  id: string;
  taskId: string;
  tabKey: string;
  title: string | null;
  titleByUser: boolean;
  sessionId: string | null;
  /** null: Claude Code's default model. */
  model: string | null;
  permissionMode: ChatMode;
  /** null: the model's default effort. */
  effort: Effort | null;
  status: ChatStatus;
  error: string | null;
  createdAt: string;
  updatedAt: string;
}

export type ChatEntryKind = "user" | "sdk" | "approval" | "approval_result" | "error" | "notice";

export interface ChatEntry {
  seq: number;
  at: string;
  kind: ChatEntryKind;
  data: unknown;
}

export interface ApprovalRequest {
  requestId: string;
  chatId: string;
  toolName: string;
  toolUseId: string;
  input: Record<string, unknown>;
  title: string | null;
  description: string | null;
  canAlwaysAllow: boolean;
  blockedPath: string | null;
}

export type ApprovalDecision = "allow" | "always" | "deny";

export interface Snapshot {
  projects: Project[];
  repos: Repo[];
  tasks: Task[];
  chats: Chat[];
  approvals: ApprovalRequest[];
  /** Chat and task ids whose title is being generated right now. */
  naming: string[];
}

/** A file to attach: its bytes (pasted, base64) or a path on disk (dropped or picked). */
export interface AttachmentInput {
  /** Its tag in the message, e.g. "Image 1". */
  label?: string;
  name?: string;
  mediaType?: string;
  data?: string;
  path?: string;
}

/** A file attached to a message, saved in the task's `.attachments/` folder. */
export interface Attachment {
  name: string;
  mediaType: string;
  path: string;
  /** Inside the task folder. */
  relPath: string;
  size: number;
  /** Its tag in the message text, e.g. "Image 1" (older messages have none). */
  label?: string;
}

/** How tool use is approved: Claude decides (auto), ask (default), accept edits, or plan first. */
export type ChatMode = "auto" | "default" | "acceptEdits" | "plan";
export type Effort = "low" | "medium" | "high" | "xhigh" | "max";

/** A model the chat can use, as Claude Code lists them (the first is its default). */
export interface ChatModel {
  value: string;
  displayName: string;
  description: string;
  efforts: Effort[];
  supportsAutoMode: boolean;
}

/** A slash command Claude Code understands in this chat (skill, custom or built-in). */
export interface ChatCommand {
  name: string;
  description: string;
  argumentHint: string;
  aliases?: string[];
}

export interface RepoInfo {
  branch: string;
  changedFiles: number;
  lastCommit: string;
}

export type DaemonEvent =
  | { event: "hello"; protocolVersion: number; pid: number }
  | { event: "state"; snapshot: Snapshot }
  | { event: "chat"; chatId: string; entry: ChatEntry }
  | { event: "chatStream"; chatId: string; stream: unknown }
  | { event: "disconnected" };

export type Selection =
  | { kind: "task"; id: string }
  | { kind: "repo"; id: string }
  | { kind: "project"; id: string }
  | null;

/** Which tasks the sidebar shows: all, those without a project, or one project's. */
/** Projects shown in the sidebar: null = all, else ticked project ids (and "none" for no project). */
export type ProjectFilter = string[] | null;
