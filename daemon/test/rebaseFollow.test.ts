import "./harness.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeRebase } from "../src/taskPr.ts";

const run = (cwd: string, ...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const commit = (cwd: string, file: string, text: string) => {
  writeFileSync(join(cwd, file), text);
  run(cwd, "add", "-A");
  run(cwd, "commit", "-qm", file);
};

/** A "GitHub", a task's copy on branch work, and another clone that rebases work there. */
function setup() {
  const dir = mkdtempSync(join(tmpdir(), "rebase-"));
  const hub = join(dir, "hub.git");
  const task = join(dir, "task");
  const other = join(dir, "other");
  run(dir, "init", "-q", "--bare", "-b", "main", hub);
  run(dir, "clone", "-q", hub, task);
  run(task, "checkout", "-qb", "main");
  commit(task, "a.txt", "a");
  run(task, "push", "-qu", "origin", "main");
  run(task, "checkout", "-qb", "work");
  commit(task, "work.txt", "work");
  run(task, "push", "-qu", "origin", "work");
  run(dir, "clone", "-q", hub, other);
  commit(other, "new.txt", "new");
  run(other, "push", "-q", "origin", "main");
  const rebase = () => {
    run(other, "checkout", "-q", "work");
    run(other, "rebase", "-q", "main");
    run(other, "push", "-qf", "origin", "work");
  };
  return { task, rebase };
}
const head = async () => "work";

test("after a rebase on GitHub the task's copy follows", async () => {
  const { task, rebase } = setup();
  const follow = await beforeRebase({ worktreePath: task }, 1, head);
  assert.ok(follow);
  rebase();
  assert.equal(await follow(), true);
  assert.equal(run(task, "rev-parse", "HEAD"), run(task, "rev-parse", "origin/work"));
  assert.equal(readFileSync(join(task, "new.txt"), "utf8"), "new");
});

test("unpushed commits or uncommitted files: left alone", async () => {
  const a = setup();
  commit(a.task, "more.txt", "more");
  assert.equal(await beforeRebase({ worktreePath: a.task }, 1, head), null);
  const b = setup();
  writeFileSync(join(b.task, "work.txt"), "changed");
  assert.equal(await beforeRebase({ worktreePath: b.task }, 1, head), null);
});

test("changed while GitHub was rebasing: left alone", async () => {
  const { task, rebase } = setup();
  const was = run(task, "rev-parse", "HEAD");
  const follow = await beforeRebase({ worktreePath: task }, 1, head);
  rebase();
  writeFileSync(join(task, "work.txt"), "changed");
  assert.equal(await follow!(), false);
  assert.equal(run(task, "rev-parse", "HEAD"), was);
  assert.equal(readFileSync(join(task, "work.txt"), "utf8"), "changed");
});
