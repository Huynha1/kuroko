// A tmux server whose own folder was deleted, as on a Mac where an update started it from
// a temporary copy of the app: it ignores -c, so every shell it starts lands in that dead
// folder ("getcwd: cannot access parent directories"). Kuroko's terminals must still
// start in their task's folder. In a throwaway Kuroko (harness.ts).
import { home, socket, tmuxTest } from "./harness.ts";
import { before, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, realpathSync, rmSync } from "node:fs";
import { join } from "node:path";

let tasks: typeof import("../src/tasks.ts");
const dead = join(home, "tauri_updated_app");

before(async () => {
  // The server, started from a folder that's then deleted (before Kuroko starts any).
  mkdirSync(dead);
  execFileSync("tmux", ["-L", socket, "new-session", "-d", "-s", "first"], { cwd: dead });
  rmSync(dead, { recursive: true });
  tasks = await import("../src/tasks.ts");
});

const pathOf = (session: string) => tmuxTest("display-message", "-p", "-t", `=${session}:`, "#{pane_current_path}");
async function waitUntil(check: () => boolean) {
  for (let i = 0; i < 50 && !check(); i++) await new Promise((r) => setTimeout(r, 100));
  assert.ok(check(), "timed out");
}

// Whether this tmux shows the problem: 3.8 on macOS does; Linux CI's older tmux honours
// -c anyway. Without it, the checks that need a lost shell to start with are skipped.
let lostServer = false;

test("the server is lost: a plain new session lands in the dead folder", (t) => {
  tmuxTest("new-session", "-d", "-s", "plain", "-c", home);
  lostServer = /tauri_updated_app/.test(pathOf("plain"));
  if (!lostServer) t.skip(`tmux ${tmuxTest("-V")} still honours -c here`);
});

test("a new task's terminal starts in the task's folder anyway", async () => {
  const task = await tasks.createTask({ title: "On a lost server", repoIds: [] });
  await waitUntil(() => pathOf(task.tmuxSession) === realpathSync(task.folderPath));
});

test("another terminal for the task does too", async () => {
  const task = await tasks.createTask({ title: "Second tab", repoIds: [] });
  const session = await tasks.createTerminal(task.id);
  await waitUntil(() => pathOf(session) === realpathSync(task.folderPath));
});

test("a terminal already in the dead folder is moved when it's opened", async (t) => {
  if (!lostServer) return t.skip("this tmux doesn't lose shells");
  const task = await tasks.createTask({ title: "Already lost", repoIds: [] });
  // Like the work Mac's: made by an older Kuroko, before this fix.
  tmuxTest("kill-session", "-t", `=${task.tmuxSession}`);
  tmuxTest("new-session", "-d", "-s", task.tmuxSession, "-c", task.folderPath);
  // Linux's tmux isn't consistent about this; on macOS (3.8) it always lands there.
  if (!/tauri_updated_app/.test(pathOf(task.tmuxSession))) return t.skip("this tmux didn't lose the shell");
  await tasks.terminalAttachCommand(task.id, task.tmuxSession);
  await waitUntil(() => pathOf(task.tmuxSession) === realpathSync(task.folderPath));
});
