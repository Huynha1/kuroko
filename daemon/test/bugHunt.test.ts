// Bugs found by reading through the code (v0.1.67), each in a real git repo (harness.ts).
import { home } from "./harness.ts";
import { before, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

let tasks: typeof import("../src/tasks.ts");
let db: typeof import("../src/db.ts");
let workspace: typeof import("../src/workspace.ts");
let prLinks: typeof import("../src/prLinks.ts");

before(async () => {
  db = await import("../src/db.ts");
  tasks = await import("../src/tasks.ts");
  workspace = await import("../src/workspace.ts");
  prLinks = await import("../src/prLinks.ts");
});

const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", ["-C", cwd, "-c", "user.name=Test", "-c", "user.email=test@example.com", ...args], { encoding: "utf8" }).trim();

function repo(name: string): string {
  const dir = join(home, "repos", name);
  mkdirSync(dir, { recursive: true });
  git(dir, "init", "-q", "-b", "main");
  writeFileSync(join(dir, "café.txt"), "one\n");
  git(dir, "add", ".");
  git(dir, "commit", "-q", "-m", "start");
  return dir;
}

test("a second repo gets the branch name the agent chose in the first", async () => {
  const a = await tasks.addRepo(repo("first"));
  const b = await tasks.addRepo(repo("second"));
  const task = await tasks.createTask({ title: "Two repos", repoIds: [a.id, b.id] });
  const [one, two] = task.repos.map((r) => r.worktreePath);
  await new Promise((r) => setTimeout(r, 1100));
  git(one, "switch", "-q", "-c", "my-own-name");
  writeFileSync(join(one, "x.txt"), "x\n");
  writeFileSync(join(two, "x.txt"), "x\n");
  await tasks.syncTaskBranches(task.id);
  assert.equal(git(two, "branch", "--show-current"), "my-own-name");
  assert.equal(db.getTask(task.id)!.branch, "my-own-name");
});

test("a completed task, its copies freed, moves into a project and comes back there", async () => {
  const r = await tasks.addRepo(repo("moved"));
  const task = await tasks.createTask({ title: "Move me", repoIds: [r.id] });
  await tasks.setTaskCompleted(task.id, true)();
  assert.equal(db.getTask(task.id)!.repos[0].freed, true);
  const project = tasks.createProject({ title: "New home" });
  await tasks.setTaskProject(task.id, project.id);
  await tasks.setTaskCompleted(task.id, false)();
  const copy = db.getTask(task.id)!.repos[0].worktreePath;
  assert.ok(copy.startsWith(project.folderPath));
  assert.ok(existsSync(join(copy, "café.txt")));
});

test("one task git can't read doesn't stop the others getting their branch", async () => {
  const broken = await tasks.createTask({ title: "Broken one", repoIds: [(await tasks.addRepo(repo("broken"))).id] });
  const fine = await tasks.createTask({ title: "Fine one", repoIds: [(await tasks.addRepo(repo("fine"))).id] });
  const other = await tasks.createTask({ title: "Broken two", repoIds: [(await tasks.addRepo(repo("broken-too"))).id] });
  // Whichever order they're read in, one is broken before the good one.
  for (const t of [broken, other]) rmSync(join(t.repos[0].worktreePath, ".git"), { force: true });
  writeFileSync(join(fine.repos[0].worktreePath, "x.txt"), "x\n");
  await tasks.syncAllBranches();
  assert.equal(git(fine.repos[0].worktreePath, "branch", "--show-current"), "agent/fine-one");
});

test("a folder called .env doesn't stop a task being made", async () => {
  const dir = repo("venv");
  mkdirSync(join(dir, ".env"));
  writeFileSync(join(dir, ".env.local"), "A=1\n");
  const task = await tasks.createTask({ title: "With a venv", repoIds: [(await tasks.addRepo(dir)).id] });
  assert.ok(existsSync(join(task.repos[0].worktreePath, ".env.local")));
});

test("Changes names files with accents, whatever prefixes the user's git writes", async () => {
  const task = await tasks.createTask({ title: "Accents", repoIds: [(await tasks.addRepo(repo("accents"))).id] });
  const copy = task.repos[0].worktreePath;
  git(copy, "config", "diff.mnemonicPrefix", "true");
  writeFileSync(join(copy, "café.txt"), "two\n");
  const [changed] = await workspace.changes(task.id);
  assert.deepEqual(changed.files.map((f) => [f.path, f.uncommitted]), [["café.txt", true]]);
});

test("a delete stopped by uncommitted changes keeps the task's linked pull requests", async () => {
  const task = await tasks.createTask({ title: "Linked", repoIds: [(await tasks.addRepo(repo("linked"))).id] });
  prLinks.linkPr("https://github.com/example/app/pull/1", task.id);
  writeFileSync(join(task.repos[0].worktreePath, "x.txt"), "x\n");
  await assert.rejects(tasks.removeTask({ taskId: task.id }), /UNCOMMITTED_CHANGES/);
  assert.equal(prLinks.linkedPrs(task.id).length, 1);
  await tasks.removeTask({ taskId: task.id, force: true });
  assert.equal(prLinks.linkedPrs(task.id).length, 0);
});

test("a message to a completed task waits for its working copies", async () => {
  const chats = await import("../src/chats.ts");
  const task = await tasks.createTask({ title: "Reopen by message", repoIds: [(await tasks.addRepo(repo("reopened"))).id] });
  await tasks.setTaskCompleted(task.id, true)();
  let finish = () => {};
  chats.setReopenTask((id) => {
    const job = tasks.setTaskCompleted(id, false);
    return new Promise<void>((r) => (finish = r)).then(job);
  });
  const chat = chats.openChat(task.id, "main");
  db.setChatTitle(chat.id, "Named", true); // no title is asked for
  chats.send(chat.id, "carry on");
  assert.equal(db.getTask(task.id)!.completedAt, null);
  assert.equal(db.getChat(chat.id)!.status, "queued");
  chats.startQueued(); // another agent finishing doesn't let it go early
  assert.equal(db.getChat(chat.id)!.status, "queued");
  await chats.interrupt(chat.id); // taken back before it's sent, so no agent starts here
  finish();
  await new Promise((r) => setTimeout(r, 1500));
  assert.ok(existsSync(join(db.getTask(task.id)!.repos[0].worktreePath, "café.txt")));
});
