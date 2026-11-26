import { invoke } from "@tauri-apps/api/core";
import type { Project, Repo, RepoInfo, Snapshot, Task, TaskLabel } from "@/types";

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
