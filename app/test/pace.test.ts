import { test } from "node:test";
import assert from "node:assert/strict";
import { DAY_MS, HOUR_MS, WEEK_MS, daysText, paceOf, portkeyWindowMs, resetText, runsOutText } from "../src/lib/pace.ts";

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

// Local dates (as the user lives them), so these hold in any time zone. 2026-12-14 is a Monday.
const local = (d: number, h = 0) => new Date(2026, 11, d, h).getTime();
const WEEKDAYS = [1, 2, 3, 4, 5];

test("weekdays only: the weekend doesn't count as time going by", () => {
  // A week from Monday 00:00 to the next Monday. Wednesday noon: 2.5 of 5 weekdays gone.
  const reset = new Date(local(21)).toISOString();
  const p = paceOf(50, reset, local(21) - local(14), local(16, 12), WEEKDAYS)!;
  assert.equal(p.elapsed, 0.5);
  assert.equal(p.pace, "on");
  // Counting every day, the same moment is 2.5 of 7 days gone: 50% used is ahead.
  assert.equal(paceOf(50, reset, local(21) - local(14), local(16, 12))!.pace, "ahead");
});

test("weekdays only: Saturday and Sunday leave the pace where Friday did", () => {
  const reset = new Date(local(21)).toISOString();
  const win = local(21) - local(14);
  const sat = paceOf(90, reset, win, local(19, 15), WEEKDAYS)!;
  const sun = paceOf(90, reset, win, local(20, 9), WEEKDAYS)!;
  assert.equal(sat.elapsed, 1);
  assert.equal(sun.elapsed, 1);
});

test("weekdays only: running out is projected over weekdays", () => {
  // Monday 2026-12-14 to Monday 2026-12-28 (two weeks). Wednesday noon, 2.5 weekdays gone, 50%
  // used: the other 50% takes 2.5 more weekdays (the rest of Wednesday, Thursday, Friday), so it
  // runs out at the end of Friday, Saturday 00:00, well before the reset.
  const reset = new Date(local(28)).toISOString();
  const p = paceOf(50, reset, local(28) - local(14), local(16, 12), WEEKDAYS)!;
  assert.equal(p.pace, "ahead");
  assert.equal(p.runsOutAt, local(19));
});

test("daysText names the days counted", () => {
  assert.equal(daysText([1, 2, 3, 4, 5]), "Mon–Fri");
  assert.equal(daysText([1, 3, 5]), "Mon, Wed, Fri");
  assert.equal(daysText([0, 1, 2, 3, 4, 5, 6]), "every day");
});

test("when it runs out: only when ahead of pace, with the date when far off", () => {
  const now = new Date(2026, 11, 22, 12).getTime();
  const at = (days: number) => ({ elapsed: 0.3, pace: "ahead" as const, early: false, runsOutAt: now + days * 86_400_000, leftAtReset: 0 });
  assert.match(runsOutText(at(3), 40, now)!, /12:00/);
  assert.doesNotMatch(runsOutText(at(12), 40, now)!, /:/);
  assert.equal(runsOutText({ ...at(3), pace: "on" }, 40, now), null);
  assert.equal(runsOutText({ ...at(3), early: true }, 40, now), null);
  assert.equal(runsOutText(at(0), 100, now), null);
});
