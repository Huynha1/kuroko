// Thin wrappers around git and tmux. Arguments are passed as arrays (no shell),
// so task names and paths can't inject commands.

import { execFile, spawn } from "node:child_process";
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

const GH_BIN = findBinary("gh");

/** GitHub's CLI (signed in as the user), or a failure if it isn't installed or signed in. */
export async function gh(cwd: string, ...args: string[]): Promise<string> {
  const { stdout } = await run(GH_BIN, args, { cwd, timeout: 8_000 });
  return stdout.trim();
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
