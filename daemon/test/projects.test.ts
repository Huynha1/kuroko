// Removing a project, with and without its tasks, in a throwaway Kuroko (harness.ts).
// Tasks here have no repos, so no git or worktrees.
import "./harness.ts";
import { before, test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";

let tasks: typeof import("../src/tasks.ts");
let db: typeof import("../src/db.ts");

before(async () => {
  // Only now: the state folder is read when these load.
  db = await import("../src/db.ts");
  tasks = await import("../src/tasks.ts");
});

const projectWith = async (title: string, n: number) => {
  const project = tasks.createProject({ title });
  const made = [];
  for (let i = 0; i < n; i++) made.push(await tasks.createTask({ title: `${title} task ${i + 1}`, repoIds: [], projectId: project.id }));
  return { project, tasks: made };
};

test("an empty project is removed; its folder stays on disk", async () => {
  const { project } = await projectWith("Empty one", 0);
  await tasks.removeProject(project.id);
  assert.equal(db.getProject(project.id), undefined);
  assert.ok(existsSync(project.folderPath));
});

test("a project with tasks isn't removed without saying what happens to them", async () => {
  const { project, tasks: made } = await projectWith("Busy one", 2);
  await assert.rejects(tasks.removeProject(project.id), /tasks first/);
  assert.ok(db.getProject(project.id));
  assert.equal(made.filter((t) => db.getTask(t.id)).length, 2);
});

test("keeping its tasks moves them out of the project", async () => {
  const { project, tasks: made } = await projectWith("Keep them", 2);
  await tasks.removeProject(project.id, { tasks: "keep" });
  assert.equal(db.getProject(project.id), undefined);
  for (const t of made) {
    const now = db.getTask(t.id);
    assert.ok(now, "the task is still there");
    assert.equal(now.projectId ?? null, null);
  }
});

test("deleting its tasks removes them with it", async () => {
  const { project, tasks: made } = await projectWith("Delete them", 3);
  const other = await projectWith("Someone else's", 1);
  await tasks.removeProject(project.id, { tasks: "delete" });
  assert.equal(db.getProject(project.id), undefined);
  for (const t of made) assert.equal(db.getTask(t.id), undefined);
  // Nothing else goes with it.
  assert.ok(db.getProject(other.project.id));
  assert.ok(db.getTask(other.tasks[0].id));
});

test("an unknown project is an error", async () => {
  await assert.rejects(tasks.removeProject("nope"), /not found/);
});
