import { invoke } from "@tauri-apps/api/core";
import type { Repo, RepoInfo, Snapshot, Task } from "@/types";

/** Send one request to the daemon via the Rust bridge (src-tauri/src/daemon.rs). */
function request<T>(method: string, params?: Record<string, unknown>): Promise<T> {
  return invoke<T>("daemon_request", { method, params });
}

export const daemon = {
  state: () => request<Snapshot>("state"),
  addRepo: (repoPath: string) => request<Repo>("repos.add", { repoPath }),
  removeRepo: (repoId: string) => request<void>("repos.remove", { repoId }),
  repoInfo: (repoId: string) => request<RepoInfo>("repos.info", { repoId }),
  createTask: (title: string, repoIds: string[]) => request<Task>("tasks.create", { title, repoIds }),
  addRepoToTask: (taskId: string, repoId: string) => request<Task>("tasks.addRepo", { taskId, repoId }),
  removeTask: (taskId: string, opts: { force?: boolean; deleteBranches?: boolean } = {}) =>
    request<void>("tasks.remove", { taskId, ...opts }),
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
