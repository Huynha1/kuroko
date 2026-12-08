import { test } from "node:test";
import assert from "node:assert/strict";
import { elapsedSince, formatElapsed } from "../src/lib/elapsed.ts";

test("formatElapsed: seconds, then minutes and seconds, then hours and minutes", () => {
  assert.equal(formatElapsed(0), "0s");
  assert.equal(formatElapsed(12_400), "12s");
  assert.equal(formatElapsed(4 * 60_000 + 12_000), "4m 12s");
  assert.equal(formatElapsed(3_600_000 + 3 * 60_000 + 59_000), "1h 03m");
  assert.equal(formatElapsed(-5000), "0s");
});

test("elapsedSince: nothing when the start (or the clock) isn't known", () => {
  assert.equal(elapsedSince(undefined, 10_000), null);
  assert.equal(elapsedSince(1000, 0), null);
  assert.equal(elapsedSince(1000, 61_000), "1m 0s");
});
