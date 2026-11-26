// Thin wrappers around git and tmux. Arguments are passed as arrays (no shell),
// so task names and paths can't inject commands.

import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { promisify } from "node:util";
import { delimiter, join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { TMUX_SOCKET, type Task } from "./protocol.ts";

const run = promisify(execFile);
const TMUX_CONF = join(dirname(fileURLToPath(import.meta.url)), "..", "tmux.conf");

/** Absolute path, so the app can run it even when started without the shell's PATH (e.g. from Finder). */
const TMUX_BIN = findBinary("tmux");

function findBinary(name: string): string {
  const dirs = [...(process.env.PATH ?? "").split(delimiter), "/opt/homebrew/bin", "/usr/local/bin", "/usr/bin"];
  for (const dir of dirs) {
    if (dir && existsSync(join(dir, name))) return join(dir, name);
  }
  return name;
}

export async function git(cwd: string, ...args: string[]): Promise<string> {
  const { stdout } = await run("git", ["-C", cwd, ...args]);
  return stdout.trim();
}

export async function tmux(...args: string[]): Promise<string> {
  const { stdout } = await run(TMUX_BIN, ["-L", TMUX_SOCKET, "-f", TMUX_CONF, ...args]);
  return stdout.trim();
}

export async function tmuxHasSession(name: string): Promise<boolean> {
  try {
    await tmux("has-session", "-t", `=${name}`);
    return true;
  } catch {
    return false;
  }
}

export async function tmuxSessionNames(): Promise<string[]> {
  try {
    const out = await tmux("list-sessions", "-F", "#{session_name}");
    return out ? out.split("\n") : [];
  } catch {
    return []; // no tmux server running yet
  }
}

/** The command a person (or the app's terminal tab) runs to attach to a session. */
export function tmuxAttachCommand(session: string): string[] {
  return [TMUX_BIN, "-L", TMUX_SOCKET, "-f", TMUX_CONF, "attach-session", "-t", `=${session}`];
}

export function errorMessage(err: unknown): string {
  if (err && typeof err === "object" && "stderr" in err && typeof err.stderr === "string" && err.stderr.trim()) {
    return err.stderr.trim();
  }
  return err instanceof Error ? err.message : String(err);
}

/** Extra terminals of a task are tmux sessions named `<task session>__<n>`. */
export const EXTRA_SEPARATOR = "__";

export function isTaskSession(task: Task, session: string): boolean {
  return session === task.tmuxSession || session.startsWith(task.tmuxSession + EXTRA_SEPARATOR);
}

/** The task's terminals (tmux sessions), its first one first. */
export async function taskSessions(task: Task): Promise<string[]> {
  const names = (await tmuxSessionNames()).filter((s) => isTaskSession(task, s));
  return names.includes(task.tmuxSession) ? names : [task.tmuxSession, ...names];
}
