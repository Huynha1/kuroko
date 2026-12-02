// Terminals whose folder was deleted under them, in a throwaway Kuroko (harness.ts).
import { home, tmuxTest } from "./harness.ts";
import { before, test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, realpathSync, rmSync } from "node:fs";
import { join } from "node:path";

let tasks: typeof import("../src/tasks.ts");

before(async () => {
  tasks = await import("../src/tasks.ts");
});

const pathOf = (session: string) => tmuxTest("display-message", "-p", "-t", `=${session}:`, "#{pane_current_path}");
/** Waits for a shell to be at its prompt in `dir` (a new shell takes a moment). */
async function waitUntil(check: () => boolean) {
  for (let i = 0; i < 50 && !check(); i++) await new Promise((r) => setTimeout(r, 100));
  assert.ok(check(), "timed out");
}

test("a terminal whose folder was deleted starts again in the task's folder", async () => {
  const task = await tasks.createTask({ title: "Lost shell", repoIds: [] });
  const lost = join(home, "gone");
  mkdirSync(lost);
  tmuxTest("send-keys", "-t", `=${task.tmuxSession}:`, `cd ${lost}`, "Enter");
  await waitUntil(() => pathOf(task.tmuxSession) === realpathSync(lost));
  rmSync(lost, { recursive: true });

  await tasks.terminalAttachCommand(task.id, task.tmuxSession);
  await waitUntil(() => pathOf(task.tmuxSession) === realpathSync(task.folderPath));
});

test("a terminal still in its folder is left as it is", async () => {
  const task = await tasks.createTask({ title: "Fine shell", repoIds: [] });
  const pid = tmuxTest("display-message", "-p", "-t", `=${task.tmuxSession}:`, "#{pane_pid}");
  await tasks.terminalAttachCommand(task.id, task.tmuxSession);
  assert.equal(tmuxTest("display-message", "-p", "-t", `=${task.tmuxSession}:`, "#{pane_pid}"), pid);
});

test("a terminal whose task folder was deleted gets the folder back", async () => {
  const task = await tasks.createTask({ title: "No folder", repoIds: [] });
  tmuxTest("kill-session", "-t", `=${task.tmuxSession}`);
  rmSync(task.folderPath, { recursive: true });
  await tasks.terminalAttachCommand(task.id, task.tmuxSession);
  await waitUntil(() => pathOf(task.tmuxSession) === realpathSync(task.folderPath));
});
