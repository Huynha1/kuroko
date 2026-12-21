import { test } from "node:test";
import assert from "node:assert/strict";
import { DAY_MS, HOUR_MS, WEEK_MS, paceOf, portkeyWindowMs, resetText } from "../src/lib/pace.ts";

const now = Date.parse("2026-12-18T12:00:00Z");
const resetIn = (ms: number) => new Date(now + ms).toISOString();

test("ahead of pace runs out before the reset", () => {
  // 5-hour window, halfway through, 80% used: the rest goes in under an hour more.
  const p = paceOf(80, resetIn(2.5 * HOUR_MS), 5 * HOUR_MS, now)!;
  assert.equal(p.pace, "ahead");
  assert.equal(p.early, false);
  assert.equal(p.elapsed, 0.5);
  assert.equal(p.runsOutAt, now + 0.625 * HOUR_MS);
  assert.equal(p.leftAtReset, 0);
});

test("under pace leaves some at the reset", () => {
  // A week, 4 days gone, 40% used: about 30% left at the reset.
  const p = paceOf(40, resetIn(3 * DAY_MS), WEEK_MS, now)!;
  assert.equal(p.pace, "under");
  assert.equal(p.runsOutAt, null);
  assert.equal(Math.round(p.leftAtReset), 30);
});

test("within 5 points is on pace", () => {
  assert.equal(paceOf(53, resetIn(2.5 * HOUR_MS), 5 * HOUR_MS, now)!.pace, "on");
});

test("too early to judge in the first tenth of the window", () => {
  const p = paceOf(20, resetIn(4.75 * HOUR_MS), 5 * HOUR_MS, now)!;
  assert.equal(p.pace, "ahead");
  assert.equal(p.early, true);
});

test("no reset time, no pace", () => {
  assert.equal(paceOf(50, null, WEEK_MS, now), null);
});

test("Portkey's window: start to reset, else by its period", () => {
  const base = { status: "ok", limit: 100, used: 10, points: [], at: "" } as const;
  assert.equal(portkeyWindowMs({ ...base, period: "weekly", periodStart: resetIn(-2 * DAY_MS), resetsAt: resetIn(29 * DAY_MS) } as never), 31 * DAY_MS);
  assert.equal(portkeyWindowMs({ ...base, period: "monthly", periodStart: null, resetsAt: null } as never), 30 * DAY_MS);
  assert.equal(portkeyWindowMs({ ...base, period: "weekly", periodStart: null, resetsAt: null } as never), WEEK_MS);
});

// The budget's reset, in words, from the policy's own reset time: weekly and monthly alike.
test("resetText: a weekly policy resetting within the week names the day", () => {
  const now = new Date(2026, 11, 16, 10, 0).getTime(); // a Wednesday, local time
  const monday = new Date(2026, 11, 21, 0, 0);
  assert.equal(resetText(monday.toISOString(), now), `Resets ${monday.toLocaleDateString(undefined, { weekday: "short" })}`);
  assert.equal(resetText(new Date(2026, 11, 16, 23, 0).toISOString(), now), "Resets today");
  assert.equal(resetText(new Date(2026, 11, 17, 9, 0).toISOString(), now), "Resets tomorrow");
});

test("resetText: a monthly policy a while off counts the days; no reset time, no text", () => {
  const now = new Date(2026, 11, 13, 10, 0).getTime();
  assert.equal(resetText(new Date(2027, 0, 1, 0, 0).toISOString(), now), "Resets in 19 days");
  assert.equal(resetText(null, now), null);
});
