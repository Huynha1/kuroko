// How much disk Kuroko uses, and on what (Settings → Storage). Measured with `du`
// when asked, never in the background.
//
// A task's copy is split three ways: its code, its build output (not shared: every
// task builds its own) and its dependencies. Dependencies are cloned copy-on-write
// from the user's checkout, so they share its disk until a file changes; `du` can't
// tell shared blocks from new ones, so they're listed but not added to the total.

import { execFile } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import * as db from "./db.ts";
import { cloneDir } from "./settings.ts";
import { DB_PATH, STATE_DIR, type StorageUsage, type TaskStorage } from "./protocol.ts";

const run = promisify(execFile);

/** Folders a build or test run makes (top level of a copy). */
const BUILD_DIRS = [".next", "dist", "build", "out", ".turbo", ".cache", ".parcel-cache", ".vite", ".svelte-kit", "coverage", "target", "__pycache__", ".pytest_cache"];
/** Installed dependencies: cloned from the user's checkout. */
const DEPENDENCY_DIRS = ["node_modules", ".venv"];

/** Bytes a folder takes (0 if it isn't there). */
async function size(path: string): Promise<number> {
  if (!existsSync(path)) return 0;
  try {
    const { stdout } = await run("du", ["-sk", path], { maxBuffer: 1024 * 1024 });
    return (Number(stdout.trim().split(/\s+/)[0]) || 0) * 1024;
  } catch {
    return 0;
  }
}

const fileSize = (path: string) => {
  try {
    return statSync(path).size;
  } catch {
    return 0;
  }
};

const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

export async function usage(): Promise<StorageUsage> {
  const tasks: TaskStorage[] = [];
  for (const task of db.listTasks()) {
    const repos = await Promise.all(
      task.repos.map(async (tr) => {
        const name = db.getRepo(tr.repoId)?.name ?? tr.repoId;
        if (tr.freed || !existsSync(tr.worktreePath)) return { name, freed: true, code: 0, build: 0, dependencies: 0 };
        const [total, build, dependencies] = await Promise.all([
          size(tr.worktreePath),
          Promise.all(BUILD_DIRS.map((d) => size(join(tr.worktreePath, d)))).then(sum),
          Promise.all(DEPENDENCY_DIRS.map((d) => size(join(tr.worktreePath, d)))).then(sum),
        ]);
        return { name, freed: false, code: Math.max(0, total - build - dependencies), build, dependencies };
      }),
    );
    // The task's own files beside the copies: its notes, the CLAUDE.md.
    const folder = await size(task.folderPath);
    const inCopies = sum(repos.map((r) => r.code + r.build + r.dependencies));
    tasks.push({
      taskId: task.id,
      title: task.title,
      completed: !!task.completedAt,
      folderPath: task.folderPath,
      repos,
      other: Math.max(0, folder - inCopies),
    });
  }

  const database = fileSize(DB_PATH) + fileSize(`${DB_PATH}-wal`) + fileSize(`${DB_PATH}-shm`);
  const logs = fileSize(join(STATE_DIR, "daemon.log"));
  const whole = await size(STATE_DIR);
  const inTasks = sum(tasks.map((t) => sum(t.repos.map((r) => r.code + r.build + r.dependencies)) + t.other));
  const clones = cloneDir();

  return {
    dataDir: STATE_DIR,
    tasks: tasks.sort((a, b) => counted(b) - counted(a)),
    database,
    logs,
    // Project folders (shared instructions, docs) and anything else of Kuroko's.
    other: Math.max(0, whole - inTasks - database - logs),
    clones: existsSync(clones) ? { path: clones, bytes: await size(clones) } : null,
    measuredAt: new Date().toISOString(),
  };
}

/** What a task adds to the disk: everything but the shared dependencies. */
function counted(t: TaskStorage): number {
  return sum(t.repos.map((r) => r.code + r.build)) + t.other;
}
