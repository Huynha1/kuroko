// The status line's custom command segment: runs a command the user set in
// Settings → Status line, like Claude Code's own `statusLine` command. It gets
// the same kind of JSON on stdin (session, model, folder, cost), so a script
// written for Claude Code's status line can be reused; its first line of
// output is shown.

import { spawn } from "node:child_process";

// A login shell can be slow to start (a work Mac's profile), and some commands ask a server.
const TIMEOUT_MS = 15_000;
const MAX_OUTPUT = 4_000;

export interface ScriptResult {
  /** First line of output (ANSI colours kept), or the error. */
  text: string;
  ok: boolean;
}

/** Runs `command` in a login shell (so PATH from ~/.zprofile applies) in `cwd`, with `input` on stdin. */
export function runScript(command: string, cwd: string, input: unknown, timeoutMs = TIMEOUT_MS): Promise<ScriptResult> {
  return new Promise((resolve) => {
    const child = spawn(process.env.SHELL || "/bin/zsh", ["-lc", command], { cwd, stdio: ["pipe", "pipe", "pipe"] });
    let out = "";
    let err = "";
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      resolve({ text: `timed out after ${timeoutMs / 1000}s`, ok: false });
    }, timeoutMs);
    child.stdout.on("data", (d: Buffer) => (out = (out + d.toString()).slice(0, MAX_OUTPUT)));
    child.stderr.on("data", (d: Buffer) => (err = (err + d.toString()).slice(0, MAX_OUTPUT)));
    child.on("error", (e) => {
      clearTimeout(timer);
      resolve({ text: e.message, ok: false });
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      const first = (s: string) => s.split("\n").find((l) => l.trim()) ?? "";
      if (code === 0) resolve({ text: first(out).slice(0, 200), ok: true });
      else resolve({ text: first(err) || first(out) || `exited with ${code}`, ok: false });
    });
    child.stdin.on("error", () => {}); // a script that doesn't read stdin
    child.stdin.end(JSON.stringify(input ?? {}));
  });
}
