// What each task still has to do in git, for its row in the sidebar: files not committed,
// commits not pushed, and how far behind its base branch it is. Read in the background
// for every open task, one at a time: from local git every minute, and with GitHub (a
// fetch of the base, its pull requests, so a merged branch isn't "behind") every 15
// minutes. The task open in the app is read more often by the app itself (ship.status),
// and those reads are used here too.

import { existsSync } from "node:fs";
import * as db from "./db.ts";
import * as jira from "./jira.ts";
import * as ship from "./ship.ts";
import type { ShipStatus, TaskGitSummary } from "./protocol.ts";

const FULL_EVERY = 15 * 60_000;

const summaries = new Map<string, TaskGitSummary>();
const fullAt = new Map<string, number>();

export function gitSummary(taskId: string): TaskGitSummary | null {
  return summaries.get(taskId) ?? null;
}

/** The summary of a read of a task's repos (the most behind repo names the base). */
export function summarize(status: ShipStatus): TaskGitSummary | null {
  const repos = status.repos.filter((r) => !r.error);
  if (!repos.length) return null;
  const behind = repos.filter((r) => r.branch).reduce((m, r) => (r.behind > m.behind ? r : m), { behind: 0, base: repos[0].base });
  return {
    uncommitted: repos.reduce((n, r) => n + r.uncommitted, 0),
    unpushed: repos.reduce((n, r) => n + r.unpushed, 0),
    behind: behind.behind,
    base: behind.base,
  };
}

/** Keeps a fresh read of a task; true if what the sidebar shows changed. */
export function record(taskId: string, status: ShipStatus, full: boolean): boolean {
  if (full) {
    fullAt.set(taskId, Date.now());
    // Its pull requests as just read from GitHub: the ticket moves on when one opens or all merge.
    void jira.taskPrs(taskId, db.getTask(taskId)?.ticketKey ?? null, status);
  }
  const next = summarize(status);
  const before = summaries.get(taskId) ?? null;
  if (next) summaries.set(taskId, next);
  else summaries.delete(taskId);
  return JSON.stringify(before) !== JSON.stringify(next);
}

let running = false;

/** Reads every open task's repos, one at a time; true if any row changed. */
export async function refreshAll(): Promise<boolean> {
  if (running) return false;
  running = true;
  let changed = false;
  try {
    const tasks = db.listTasks();
    const ids = new Set(tasks.map((t) => t.id));
    for (const id of [...summaries.keys()]) {
      if (ids.has(id)) continue;
      summaries.delete(id);
      fullAt.delete(id);
      changed = true;
    }
    for (const task of tasks) {
      // Completed tasks (copies freed) and missing folders have nothing to read.
      if (task.completedAt || !existsSync(task.folderPath) || task.repos.every((r) => r.freed)) {
        if (summaries.delete(task.id)) changed = true;
        continue;
      }
      const full = Date.now() - (fullAt.get(task.id) ?? 0) >= FULL_EVERY;
      try {
        const status = await ship.status(task.id, full);
        if (record(task.id, status, full)) changed = true;
      } catch {
        // gone meanwhile, or git failed: left as it was
      }
    }
  } finally {
    running = false;
  }
  return changed;
}
