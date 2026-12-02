// A throwaway Kuroko for a test file: its own state folder (AGENT_ORCHESTRATOR_HOME) and
// tmux server (AGENT_ORCHESTRATOR_TMUX), never the real database or the app's terminals.
// Import this first; load the daemon's modules with `await import(...)` after it.
import { after } from "node:test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export const home = mkdtempSync(join(tmpdir(), "kuroko-test-"));
export const socket = `kuroko-test-${process.pid}`;
process.env.AGENT_ORCHESTRATOR_HOME = home;
process.env.AGENT_ORCHESTRATOR_TMUX = socket;

/** A tmux command on the test's own server. */
export const tmuxTest = (...args: string[]) => execFileSync("tmux", ["-L", socket, ...args], { encoding: "utf8" }).trim();

after(() => {
  try {
    tmuxTest("kill-server");
  } catch {
    // no sessions were started, or no tmux
  }
  // tmux leaves its socket file behind.
  rmSync(join(process.env.TMUX_TMPDIR ?? "/tmp", `tmux-${process.getuid?.()}`, socket), { force: true });
  rmSync(home, { recursive: true, force: true });
});
