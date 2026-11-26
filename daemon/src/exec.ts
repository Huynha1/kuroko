// Thin wrappers around git and tmux. Arguments are passed as arrays (no shell),
// so task names and paths can't inject commands.

import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { TMUX_SOCKET } from "./protocol.ts";

const run = promisify(execFile);
const TMUX_CONF = join(dirname(fileURLToPath(import.meta.url)), "..", "tmux.conf");

export async function git(cwd: string, ...args: string[]): Promise<string> {
  const { stdout } = await run("git", ["-C", cwd, ...args]);
  return stdout.trim();
}

export async function tmux(...args: string[]): Promise<string> {
  const { stdout } = await run("tmux", ["-L", TMUX_SOCKET, "-f", TMUX_CONF, ...args]);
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

/** The command a person (or the app's terminal pane) runs to attach to a task. */
export function tmuxAttachCommand(session: string): string[] {
  return ["tmux", "-L", TMUX_SOCKET, "-f", TMUX_CONF, "attach-session", "-t", `=${session}`];
}

export function errorMessage(err: unknown): string {
  if (err && typeof err === "object" && "stderr" in err && typeof err.stderr === "string" && err.stderr.trim()) {
    return err.stderr.trim();
  }
  return err instanceof Error ? err.message : String(err);
}
