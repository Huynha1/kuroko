// Thin wrappers around git and tmux. Arguments are passed as arrays (no shell),
// so task names and paths can't inject commands.

import { execFile, spawn } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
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

const GH_BIN = findBinary("gh");

/** GitHub's CLI (signed in as the user), or a failure if it isn't installed or signed in. */
export async function gh(cwd: string, ...args: string[]): Promise<string> {
  const { stdout } = await run(GH_BIN, args, { cwd, timeout: 8_000 });
  return stdout.trim();
}

export async function git(cwd: string, ...args: string[]): Promise<string> {
  const { stdout } = await run("git", ["-C", cwd, ...args], { maxBuffer: 64 * 1024 * 1024 });
  return stdout.trim();
}

export async function tmux(...args: string[]): Promise<string> {
  // From the home folder: the first command starts the tmux server, which stays in the
  // folder it was started from for good. The daemon's own folder is inside the app, and
  // an update replaces it (or ran it from a temporary copy, since deleted).
  const { stdout } = await run(TMUX_BIN, ["-L", TMUX_SOCKET, "-f", TMUX_CONF, ...args], { cwd: homedir() });
  return stdout.trim();
}

/** Re-reads tmux.conf into a tmux server that's already running (one from before an update keeps its old settings). */
export async function tmuxReloadConfig() {
  await tmux("source-file", TMUX_CONF).catch(() => {}); // no server yet: it reads the file when it starts
}

/** A terminal session for a task, its shell in the task's folder. */
export async function tmuxNewSession(session: string, folder: string, port: number) {
  // A shell started in a folder that isn't there starts lost ("getcwd: cannot access parent directories").
  mkdirSync(folder, { recursive: true });
  await tmux("new-session", "-d", "-s", session, "-c", folder, "-e", `PORT=${port}`);
  await tmuxFindShell(session, folder);
}

/**
 * Restarts a terminal's shell in `folder` if it's in one that no longer exists, and is
 * idle (at a prompt; something still running is left alone). Says whether it did.
 *
 * A tmux server whose own folder was deleted (one started from an update's temporary
 * copy of the app) ignores -c: every shell it starts lands in that dead folder. So the
 * shell is started with an explicit cd instead, which works either way.
 */
export async function tmuxFindShell(session: string, folder: string): Promise<boolean> {
  const path = await tmux("display-message", "-p", "-t", `=${session}:`, "#{pane_current_path}").catch(() => "");
  if (!path || existsSync(path) || !(await tmuxIsIdle(session))) return false;
  mkdirSync(folder, { recursive: true });
  await tmux("respawn-pane", "-k", "-t", `=${session}:`, "-c", folder, shellIn(folder));
  return true;
}

/** A command that starts the user's login shell in `folder`. */
export function shellIn(folder: string): string {
  return `cd -- '${folder.replaceAll("'", `'\\''`)}' && exec "\${SHELL:-/bin/zsh}" -l`;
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

/** Runs a command (as arguments, each quoted for the shell) in a new window of the Mac's Terminal app. */
export async function openInTerminal(argv: string[]) {
  const quote = (a: string) => `'${a.replace(/'/g, `'\\''`)}'`;
  const command = argv.map(quote).join(" ");
  const forAppleScript = command.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
  const script = `tell application "Terminal"\nactivate\ndo script "${forAppleScript}"\nend tell`;
  await new Promise<void>((resolve, reject) => {
    const child = spawn("osascript", ["-e", script]);
    let err = "";
    child.stderr.on("data", (d: Buffer) => (err += d.toString()));
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) return resolve();
      // macOS asks once whether this app may control Terminal; "Don't Allow" (or no answer) lands here.
      if (/-1743|-1712|not allowed|timed out/i.test(err)) {
        return reject(new Error("Kuroko isn't allowed to control Terminal. Allow it in System Settings → Privacy & Security → Automation, then try again."));
      }
      reject(new Error(err.trim() || "Couldn't open Terminal."));
    });
  });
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

/** Shells, as tmux reports a pane's foreground command: the terminal is idle at a prompt. */
const SHELL = /^-?(zsh|bash|fish|sh|dash|tmux)$/;

/** True when the terminal is just sitting at a shell prompt (nothing running in it). */
export async function tmuxIsIdle(session: string): Promise<boolean> {
  const cmd = await tmux("display-message", "-p", "-t", `=${session}:`, "#{pane_current_command}").catch(() => "");
  return SHELL.test(cmd.trim());
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Types a command into a terminal once its tab has attached (or after a few
 * seconds regardless). A new tmux session starts at 80 columns until a tab
 * attaches; a program started before that prints at 80 columns for good.
 */
export async function runWhenAttached(session: string, command: string) {
  for (let i = 0; i < 50; i++) {
    const n = await tmux("display-message", "-p", "-t", `=${session}:`, "#{session_attached}").catch(() => "0");
    if (Number(n.trim()) > 0) {
      await sleep(250); // let the tab resize the window first
      break;
    }
    await sleep(100);
  }
  await tmux("send-keys", "-t", `=${session}:`, "-l", "--", command);
  await tmux("send-keys", "-t", `=${session}:`, "Enter");
}

/**
 * Ends whatever runs in the terminal (e.g. Claude Code), leaving its shell:
 * SIGTERM to the shell's children, then SIGKILL if they're still there after 3s.
 */
export async function tmuxEndForeground(session: string) {
  if (await tmuxIsIdle(session)) return;
  const pid = (await tmux("display-message", "-p", "-t", `=${session}:`, "#{pane_pid}").catch(() => "")).trim();
  if (!/^\d+$/.test(pid)) return;
  const kill = (signal: string) =>
    new Promise<void>((resolve) => execFile("pkill", [`-${signal}`, "-P", pid], () => resolve()));
  await kill("TERM");
  for (let i = 0; i < 30; i++) {
    await sleep(100);
    if (await tmuxIsIdle(session)) return;
  }
  await kill("KILL");
  await sleep(200);
}
