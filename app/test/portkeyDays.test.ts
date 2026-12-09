import { test } from "node:test";
import assert from "node:assert/strict";
import { spendByDay } from "../src/lib/portkeyDays.ts";

const start = "2026-12-07T00:00:00Z"; // Monday 00:00 UTC
const reset = "2026-12-14T00:00:00Z";

test("spendByDay: seven days, Monday to Sunday of the budget week", () => {
  const days = spendByDay([], start, reset, Date.parse("2026-12-09T12:00:00Z"));
  assert.equal(days.length, 7);
  assert.equal(days[0].day.getTime(), Date.parse(start));
  assert.equal(days[6].day.toISOString(), "2026-12-13T00:00:00.000Z");
  assert.deepEqual(days.map((d) => d.future), [false, false, false, true, true, true, true]);
});

test("spendByDay: every dollar in the week lands in one day, none outside it", () => {
  const days = spendByDay(
    [
      { at: "2026-12-07T00:00:00Z", cost: 1 },
      { at: "2026-12-07T23:59:59Z", cost: 2 },
      { at: "2026-12-13T23:00:00Z", cost: 4 }, // Monday morning in Sydney: still this week
      { at: "2026-12-14T00:00:00Z", cost: 8 }, // next week
      { at: "2026-12-06T23:00:00Z", cost: 16 }, // last week
    ],
    start,
    reset,
  );
  assert.equal(days[0].cost, 3);
  assert.equal(days[6].cost, 4);
  assert.equal(days.reduce((a, d) => a + d.cost, 0), 7);
});

test("spendByDay: no reset time, still a week; a bad start, nothing", () => {
  assert.equal(spendByDay([], start, null).length, 7);
  assert.deepEqual(spendByDay([], "nope", reset), []);
});
