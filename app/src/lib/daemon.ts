import { invoke } from "@tauri-apps/api/core";
import type { AgentSettings, ApprovalDecision, AttachmentInput, Chat, ChatCommand, ChatEntry, ChatMode, ChatModel, Effort, Project, Repo, RepoInfo, Snapshot, Task, TaskLabel } from "@/types";

/** Send one request to the daemon via the Rust bridge (src-tauri/src/daemon.rs). */
function request<T>(method: string, params?: Record<string, unknown>): Promise<T> {
  return invoke<T>("daemon_request", { method, params });
}

export const daemon = {
  state: () => request<Snapshot>("state"),
  addRepo: (repoPath: string) => request<Repo>("repos.add", { repoPath }),
  removeRepo: (repoId: string) => request<void>("repos.remove", { repoId }),
  repoInfo: (repoId: string) => request<RepoInfo>("repos.info", { repoId }),
  createProject: (title: string, description: string, defaultRepoIds: string[]) =>
    request<Project>("projects.create", { title, description, defaultRepoIds }),
  updateProject: (projectId: string, changes: { title?: string; defaultRepoIds?: string[] }) =>
    request<Project>("projects.update", { projectId, ...changes }),
  removeProject: (projectId: string) => request<void>("projects.remove", { projectId }),
  getProjectNotes: (projectId: string) => request<string>("projects.getNotes", { projectId }),
  setProjectNotes: (projectId: string, content: string) => request<void>("projects.setNotes", { projectId, content }),
  createTask: (title: string, repoIds: string[], projectId: string | null) =>
    request<Task>("tasks.create", { title, repoIds, projectId }),
  createChat: () => request<Task>("tasks.createChat"),
  renameTask: (taskId: string, title: string) => request<Task>("tasks.rename", { taskId, title }),
  setTaskLabel: (taskId: string, label: TaskLabel | null) => request<void>("tasks.setLabel", { taskId, label }),
  /** Create the task's branch in any repo that now has changes (done every 10 s anyway). */
  syncBranches: (taskId: string) => request<boolean>("tasks.syncBranches", { taskId }),
  /** Completed tasks move to the sidebar's Completed section and delete themselves after a week. */
  setTaskCompleted: (taskId: string, completed: boolean) => request<void>("tasks.setCompleted", { taskId, completed }),
  setTaskUrgent: (taskId: string, urgent: boolean) => request<void>("tasks.setUrgent", { taskId, urgent }),
  setAppearance: (kind: "task" | "project", id: string, icon: string | null, color: string | null) =>
    request<void>("appearance.set", { kind, id, icon, color }),
  setTaskProject: (taskId: string, projectId: string | null) => request<Task>("tasks.setProject", { taskId, projectId }),
  addRepoToTask: (taskId: string, repoId: string) => request<Task>("tasks.addRepo", { taskId, repoId }),
  removeTask: (taskId: string, opts: { force?: boolean; deleteBranches?: boolean } = {}) =>
    request<void>("tasks.remove", { taskId, ...opts }),
  createTerminal: (taskId: string) => request<string>("terminals.create", { taskId }),
  attachTerminal: (taskId: string, session: string) => request<string[]>("terminals.attach", { taskId, session }),
  closeTerminal: (taskId: string, session: string) => request<void>("terminals.close", { taskId, session }),
  /** The chat behind a tab ("main" for the task's first chat), created on first use. */
  openChat: (taskId: string, tabKey: string) => request<Chat>("chats.open", { taskId, tabKey }),
  chatHistory: (chatId: string, afterSeq = 0) => request<ChatEntry[]>("chats.history", { chatId, afterSeq }),
  sendMessage: (chatId: string, text: string, attachments: AttachmentInput[] = []) =>
    request<void>("chats.send", { chatId, text, attachments }),
  /** An attached file's bytes (base64), by its path inside the task folder. */
  chatAttachment: (chatId: string, relPath: string) =>
    request<{ mediaType: string; data: string }>("chats.attachment", { chatId, relPath }),
  interruptChat: (chatId: string) => request<void>("chats.interrupt", { chatId }),
  /** `answers`: for Claude's questions, question text → the chosen option(s) or the user's own answer. */
  respondToApproval: (chatId: string, requestId: string, decision: ApprovalDecision, message?: string, answers?: Record<string, string>) =>
    request<void>("chats.respond", { chatId, requestId, decision, message, answers }),
  /** An empty title goes back to the automatic one. */
  renameChat: (chatId: string, title: string) => request<void>("chats.rename", { chatId, title }),
  /** Claude Code's slash commands for this chat (starts its process if needed; no tokens). */
  chatCommands: (chatId: string) => request<ChatCommand[]>("chats.commands", { chatId }),
  /** Models this chat can use (starts its process if needed; no tokens). */
  chatModels: (chatId: string) => request<ChatModel[]>("chats.models", { chatId }),
  /** null: Claude Code's default. */
  setChatModel: (chatId: string, model: string | null) => request<void>("chats.setModel", { chatId, model }),
  setChatMode: (chatId: string, mode: ChatMode) => request<void>("chats.setMode", { chatId, mode }),
  setChatEffort: (chatId: string, effort: Effort | null) => request<void>("chats.setEffort", { chatId, effort }),
  /** App-wide agent settings; running chats restart with them once idle. */
  setAgentSettings: (change: Partial<AgentSettings>) => request<AgentSettings>("settings.set", change),
  /** Continues the chat in the Claude Code CLI (claude --resume) in a new terminal; returns its tmux session. */
  openChatInTerminal: (chatId: string) => request<string>("chats.openInTerminal", { chatId }),
  /** Takes the chat back from the terminal. Fails with "CLAUDE_RUNNING" while Claude still runs there, unless forced. */
  returnChatFromTerminal: (chatId: string, force = false) => request<void>("chats.returnFromTerminal", { chatId, force }),
  regenerateChatTitle: (chatId: string) => request<string | null>("chats.regenerateTitle", { chatId }),
  regenerateTaskTitle: (taskId: string) => request<Task>("tasks.regenerateTitle", { taskId }),
  /** Its tab closed: stop the agent, keep the history. */
  closeChat: (chatId: string) => request<void>("chats.close", { chatId }),
  removeChat: (chatId: string) => request<void>("chats.remove", { chatId }),
};

/** Attach to a task's tmux session from any terminal. */
export function attachCommand(task: Task): string {
  return `tmux -L agent-orchestrator attach -t '=${task.tmuxSession}'`;
}

export function errorText(err: unknown): string {
  return typeof err === "string" ? err : err instanceof Error ? err.message : String(err);
}

/** Mirrors the daemon's naming: "PROJ-123 Fix checkout" → "PROJ-123-fix-checkout". */
export function previewTaskName(title: string): string {
  const slug = (s: string) =>
    s.toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48);
  const m = title.match(/^\s*([A-Za-z][A-Za-z0-9]+-\d+)\b[\s:–-]*(.*)$/);
  if (m) {
    const key = m[1].toUpperCase();
    const rest = slug(m[2]);
    return (rest ? `${key}-${rest}` : key).slice(0, 60);
  }
  return slug(title);
}

/** Completed tasks delete themselves this long after being completed (mirrors the daemon). */
export const COMPLETED_TTL_MS = 7 * 24 * 60 * 60 * 1000;

/** "Deletes in 6 days" / "Deletes today" for a completed task. */
export function deletesIn(completedAt: string): string {
  const left = Date.parse(completedAt) + COMPLETED_TTL_MS - Date.now();
  const days = Math.ceil(left / 86_400_000);
  if (left <= 0) return "Deletes soon";
  if (days <= 1) return "Deletes within a day";
  return `Deletes in ${days} days`;
}
