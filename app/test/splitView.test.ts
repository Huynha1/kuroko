import { test } from "node:test";
import assert from "node:assert/strict";
import { canOpenBeside, closePane, coveredPane, focusPane, openBeside, prune, show, type View } from "../src/lib/splitView.ts";

const t = (id: string) => ({ kind: "task" as const, id });
const one: View = { selection: t("a"), split: null };
const two = openBeside(one, "b");

test("opens a task to the side and goes to it", () => {
  assert.deepEqual(two, { selection: t("b"), split: { main: "a", side: "b", focus: "side" } });
  assert.equal(canOpenBeside(one, "a"), false);
  assert.equal(canOpenBeside(two, "a"), false);
  assert.equal(canOpenBeside({ selection: { kind: "project", id: "p" }, split: null }, "a"), false);
  // A third takes the side's place, never the main one's.
  assert.deepEqual(openBeside(focusPane(two, "main"), "c").split, { main: "a", side: "c", focus: "side" });
});

test("a task picked in the sidebar replaces the active half, or is gone to if it's in the split", () => {
  assert.deepEqual(show(two, t("c")), { selection: t("c"), split: { main: "a", side: "c", focus: "side" } });
  assert.deepEqual(show(focusPane(two, "main"), t("c")).split, { main: "c", side: "b", focus: "main" });
  assert.deepEqual(show(two, t("a")), { selection: t("a"), split: { main: "a", side: "b", focus: "main" } });
});

test("a project's page covers the split, which comes back after", () => {
  const page = show(two, { kind: "project", id: "p" });
  assert.deepEqual(page.split, two.split);
  assert.equal(focusPane(page, "main"), page);
  assert.deepEqual(show(page, null), two);
});

test("closing a half, or deleting its task, leaves the other", () => {
  assert.deepEqual(closePane(two, "side"), one);
  assert.deepEqual(closePane(two, "main"), { selection: t("b"), split: null });
  assert.deepEqual(prune(two, (id) => id !== "a"), { selection: t("b"), split: null });
  assert.equal(prune(two, () => true), two);
});

test("a side panel covers the other chat; the one opened last wins", () => {
  assert.equal(coveredPane(false, false, null, "main"), null);
  assert.equal(coveredPane(true, false, null, "main"), "side");
  assert.equal(coveredPane(false, true, null, "main"), "main");
  assert.equal(coveredPane(true, true, "side", "main"), "main"); // the side's opened over the main's
  assert.equal(coveredPane(true, true, "main", "side"), "side");
  assert.equal(coveredPane(true, true, null, "side"), "main"); // both at once: the active half's stays
});
