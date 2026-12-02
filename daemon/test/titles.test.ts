import { test } from "node:test";
import assert from "node:assert/strict";
import { attemptOrder, cleanTitle } from "../src/titles.ts";

test("attemptOrder: cheapest models first, then the chat's own, then with its settings", () => {
  assert.deepEqual(attemptOrder("opus[1m]", null), [
    { model: "haiku", full: false },
    { model: "sonnet", full: false },
    { model: "opus", full: false },
    { model: "opus[1m]", full: false },
    { model: "opus[1m]", full: true },
  ]);
});

test("attemptOrder: no chat model means Claude Code's default ('')", () => {
  const order = attemptOrder(null, null);
  assert.deepEqual(order.slice(-2), [
    { model: "", full: false },
    { model: "", full: true },
  ]);
});

test("attemptOrder: a model already in the list isn't tried twice", () => {
  const order = attemptOrder("sonnet", null);
  assert.equal(order.filter((a) => a.model === "sonnet" && !a.full).length, 1);
});

test("attemptOrder: the way that worked last time goes first", () => {
  const last = { model: "sonnet", full: true };
  const order = attemptOrder("sonnet", last);
  assert.deepEqual(order[0], last);
  assert.equal(order.filter((a) => a.model === "sonnet" && a.full).length, 1);
});

test("cleanTitle: tidies what the model wrote", () => {
  assert.equal(cleanTitle("Fix checkout rounding"), "Fix checkout rounding");
  assert.equal(cleanTitle("Title: Fix checkout rounding."), "Fix checkout rounding");
  assert.equal(cleanTitle('"Fix checkout rounding"'), "Fix checkout rounding");
  assert.equal(cleanTitle("**Add dark mode**"), "Add dark mode");
  assert.equal(cleanTitle("\n\nAdd dark mode\nBecause the user asked"), "Add dark mode");
});

test("cleanTitle: nothing usable is null; a long one is cut with …", () => {
  assert.equal(cleanTitle(""), null);
  assert.equal(cleanTitle("   \n "), null);
  const long = cleanTitle("A".repeat(80));
  assert.ok(long && long.length <= 58 && long.endsWith("…"));
});
