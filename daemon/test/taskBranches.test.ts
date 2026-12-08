// A task's branch in a real git repo (a throwaway Kuroko, harness.ts): it follows the
// repo's documented naming rule, and an agent's own branch is kept rather than replaced.
import "./harness.ts";
import { home } from "./harness.ts";
import { before, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

let tasks: typeof import("../src/tasks.ts");
let db: typeof import("../src/db.ts");

before(async () => {
  db = await import("../src/db.ts");
  tasks = await import("../src/tasks.ts");
});

const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", ["-C", cwd, "-c", "user.name=Test", "-c", "user.email=test@example.com", ...args], { encoding: "utf8" }).trim();

/** A repo whose CLAUDE.md documents its branch names, with one commit on main. */
function repoWithRule(name: string, rule: string | null): string {
  const dir = join(home, "repos", name);
  mkdirSync(dir, { recursive: true });
  git(dir, "init", "-q", "-b", "main");
  writeFileSync(join(dir, "CLAUDE.md"), `# ${name}\n\n${rule ?? "No rules here."}\n`);
  git(dir, "add", ".");
  git(dir, "commit", "-q", "-m", "start");
  return dir;
}

async function taskIn(repoDir: string, title: string) {
  const repo = await tasks.addRepo(repoDir);
  const task = await tasks.createTask({ title, repoIds: [repo.id] });
  return { task, copy: task.repos[0].worktreePath };
}

test("the auto branch follows the repo's documented naming rule", async () => {
  const { task, copy } = await taskIn(repoWithRule("offsets", "Branch names: EEAC-<n>-<short-desc>"), "EEAC-435 OTP tracking");
  writeFileSync(join(copy, "change.txt"), "a change\n");
  await tasks.syncTaskBranches(task.id);
  assert.equal(git(copy, "branch", "--show-current"), "EEAC-435-otp-tracking");
  assert.equal(db.getTask(task.id)!.branch, "EEAC-435-otp-tracking");
});

test("without a rule, it's agent/<task name>", async () => {
  const { task, copy } = await taskIn(repoWithRule("plain", null), "Tidy the README");
  writeFileSync(join(copy, "change.txt"), "a change\n");
  await tasks.syncTaskBranches(task.id);
  assert.equal(git(copy, "branch", "--show-current"), "agent/tidy-the-readme");
});

test("the project's template wins over the repo's", async () => {
  const project = tasks.createProject({ title: "Everyday Offsets" });
  tasks.updateProject({ projectId: project.id, branchTemplate: "feature/{ticket}-{slug}" });
  const repo = await tasks.addRepo(repoWithRule("intent", "Branch names: EEAC-<n>-<short-desc>"));
  const task = await tasks.createTask({ title: "EEAC-12 Retry intents", repoIds: [repo.id], projectId: project.id });
  const copy = task.repos[0].worktreePath;
  writeFileSync(join(copy, "change.txt"), "a change\n");
  await tasks.syncTaskBranches(task.id);
  assert.equal(git(copy, "branch", "--show-current"), "feature/EEAC-12-retry-intents");
});

test("a branch the agent made first is kept, and no other is left behind", async () => {
  const { task, copy } = await taskIn(repoWithRule("servicing", null), "EEAC-500 Statement dates");
  // A second later than the task, as an agent's would be (branches are matched to the task by time).
  await new Promise((r) => setTimeout(r, 1100));
  git(copy, "switch", "-q", "-c", "EEAC-500-statement-dates");
  writeFileSync(join(copy, "change.txt"), "a change\n");
  await tasks.syncTaskBranches(task.id);
  assert.equal(git(copy, "branch", "--show-current"), "EEAC-500-statement-dates");
  assert.equal(db.getTask(task.id)!.branch, "EEAC-500-statement-dates");
  assert.deepEqual(git(copy, "branch", "--list", "agent/*"), "");
});

test("a project template that isn't a branch name is refused", () => {
  const project = tasks.createProject({ title: "Bad template" });
  assert.throws(() => tasks.updateProject({ projectId: project.id, branchTemplate: "has spaces in it" }), /Not a branch name pattern/);
  tasks.updateProject({ projectId: project.id, branchTemplate: "" }); // clears it
  assert.equal(db.getProject(project.id)!.branchTemplate, null);
});
