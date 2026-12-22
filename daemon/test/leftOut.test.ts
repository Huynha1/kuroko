import "./harness.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { butNot, leftOut, only, setLeftOut } from "../src/leftOut.ts";
import { repoChanges } from "../src/workspace.ts";

const run = (cwd: string, ...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { cwd, encoding: "utf8" }).trim();

function repo() {
  const dir = mkdtempSync(join(tmpdir(), "leftout-"));
  run(dir, "init", "-q", "-b", "main");
  mkdirSync(join(dir, "app"));
  writeFileSync(join(dir, "app/AGENTS.md"), "a\n");
  writeFileSync(join(dir, "code.ts"), "1\n");
  run(dir, "add", "-A");
  run(dir, "commit", "-qm", "first");
  return dir;
}

test("left-out files aren't matched; an odd name is taken literally", () => {
  const dir = repo();
  writeFileSync(join(dir, "app/AGENTS.md"), "b\n");
  writeFileSync(join(dir, "code.ts"), "2\n");
  mkdirSync(join(dir, "new"));
  writeFileSync(join(dir, "new/[id].md"), "x\n");
  writeFileSync(join(dir, "new/i.md"), "x\n");
  const skip = ["app/AGENTS.md", "new/[id].md"];
  const status = run(dir, "status", "--porcelain", "--untracked-files=all", ...butNot(skip));
  assert.deepEqual(status.split("\n").map((l) => l.trim().split(" ")[1]), ["code.ts", "new/i.md"]);
  assert.equal(run(dir, "diff", "HEAD", "--name-only", ...only(skip)), "app/AGENTS.md");
  assert.equal(run(dir, "ls-files", "--others", ...only(skip)), "new/[id].md");
  // From a folder inside the repo too.
  assert.equal(run(join(dir, "app"), "diff", "HEAD", "--name-only", ...butNot(skip)), "code.ts");
});

test("only files left out: nothing to commit; none left out: no path arguments", () => {
  const dir = repo();
  writeFileSync(join(dir, "app/AGENTS.md"), "b\n");
  assert.equal(run(dir, "status", "--porcelain", ...butNot(["app/AGENTS.md"])), "");
  assert.deepEqual(butNot([]), []);
});

test("leaving out and putting back, per repo; the change list says which", async () => {
  const dir = repo();
  writeFileSync(join(dir, "app/AGENTS.md"), "b\n");
  writeFileSync(join(dir, "code.ts"), "2\n");
  setLeftOut("r1", ["app/AGENTS.md"], true);
  assert.deepEqual(leftOut("r2"), []);
  const files = (await repoChanges("r1", "r", dir, "main")).files;
  assert.deepEqual(files.map((f) => [f.path, f.uncommitted, f.leftOut]), [["app/AGENTS.md", true, true], ["code.ts", true, false]]);
  setLeftOut("r1", ["app/AGENTS.md"], false);
  assert.deepEqual(leftOut("r1"), []);
  assert.throws(() => setLeftOut("r1", ["../x"], true));
});
