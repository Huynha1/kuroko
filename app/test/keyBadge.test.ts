import { test } from "node:test";
import assert from "node:assert/strict";
import { keyBadge } from "../src/lib/keyBadge.ts";
import type { PortkeyBudget, PortkeyGateway } from "../src/types.ts";

const DAY = 86_400_000;
const now = Date.parse("2026-12-09T12:00:00Z");
const gw = (change: Partial<PortkeyGateway> = {}): PortkeyGateway => ({
  id: "main",
  name: "Main",
  note: "",
  keysUrl: "https://keys.example.com",
  baseUrl: "https://llm.example.com",
  active: true,
  key: { last4: "abcd", savedAt: new Date(now - 1 * DAY).toISOString() },
  canImport: false,
  keyChanged: false,
  budget: null,
  ...change,
});
const expired: PortkeyBudget = { status: "expired", period: null, limit: null, used: null, resetsAt: null, periodStart: null, points: [], at: "" };

test("keyBadge: a fresh key shows the gateway and days left; a click opens its row", () => {
  const b = keyBadge([gw({ active: false, id: "other" }), gw()], null, now)!;
  assert.equal(b.text, "Main · key expires in 29 days");
  assert.match(b.tip, /^Key expires in 29 days/);
  assert.match(b.tip, /not the budget/);
  assert.equal(b.tone, "ok");
  assert.deepEqual(b.target, { gateway: "main", replace: false });
});

test("keyBadge: expiring from day 25, and expired, open Replace key", () => {
  const expiring = keyBadge([gw({ key: { last4: "abcd", savedAt: new Date(now - 26 * DAY).toISOString() } })], null, now)!;
  assert.equal(expiring.text, "Main · key expires in 4 days");
  assert.equal(expiring.tone, "warn");
  assert.deepEqual(expiring.target, { gateway: "main", replace: true });
  const old = keyBadge([gw({ key: { last4: "abcd", savedAt: new Date(now - 31 * DAY).toISOString() } })], null, now)!;
  assert.equal(old.text, "Main · key expired");
  assert.equal(old.target.replace, true);
  // Portkey refusing the key (401/403) wins over its age.
  const refused = keyBadge([gw()], expired, now)!;
  assert.equal(refused.text, "Main · key refused");
  assert.equal(refused.tone, "bad");
  assert.equal(refused.target.replace, true);
});

test("keyBadge: a key changed outside Kuroko is said first, and opens the row (not the dialog)", () => {
  const b = keyBadge([gw({ keyChanged: true, canImport: true })], expired, now)!;
  assert.equal(b.text, "Main · key changed");
  assert.deepEqual(b.target, { gateway: "main", replace: false });
  // Never the key itself.
  assert.ok(!/abcd/.test(b.text + b.tip));
});

test("keyBadge: nothing without a gateway in use", () => {
  assert.equal(keyBadge([gw({ active: false })], null, now), null);
  assert.equal(keyBadge([], null, now), null);
});
