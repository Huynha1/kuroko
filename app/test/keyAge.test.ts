import { test } from "node:test";
import assert from "node:assert/strict";
import { keyAge } from "../src/lib/keyAge.ts";

const now = Date.parse("2026-12-09T12:00:00Z");
const ago = (days: number) => new Date(now - days * 86_400_000).toISOString();

test("keyAge: quiet until day 25, then counts down to the 30-day expiry", () => {
  assert.equal(keyAge(null, now), null);
  assert.deepEqual(keyAge(ago(3), now), { days: 3, warn: null });
  assert.deepEqual(keyAge(ago(24.5), now), { days: 24, warn: null });
  assert.equal(keyAge(ago(25), now)?.warn, "Expires in 5 days");
  assert.equal(keyAge(ago(29), now)?.warn, "Expires tomorrow");
  assert.equal(keyAge(ago(30), now)?.warn, "Expires today");
  assert.equal(keyAge(ago(33), now)?.warn, "Probably expired");
});
