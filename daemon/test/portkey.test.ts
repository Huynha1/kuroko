import { test } from "node:test";
import assert from "node:assert/strict";
import { parseCost, periodOf, pickPolicy, portkeySource } from "../src/portkey.ts";

test("pickPolicy: the user's own active cost policy, weekly or monthly; others never kept", () => {
  // A list that names other people's policies too.
  const weekly = [
    { name: "Uplift for someone else", type: "cost", periodic_reset: "weekly", status: "active", credit_limit: 2000, next_usage_reset_at: "2026-12-14T00:00:00Z" },
    { name: "Default weekly allowance per user", type: "tokens", periodic_reset: "weekly", status: "active", credit_limit: 5, next_usage_reset_at: "2026-12-14T00:00:00Z" },
    { name: "Old default weekly", type: "cost", periodic_reset: "weekly", status: "archived", credit_limit: 100, next_usage_reset_at: "2026-12-14T00:00:00Z" },
    { name: "Default weekly allowance per user", type: "cost", periodic_reset: "weekly", status: "active", credit_limit: 346, next_usage_reset_at: "2026-12-14T00:00:00.000Z" },
  ];
  assert.deepEqual(pickPolicy(weekly), { limit: 346, resetsAt: "2026-12-14T00:00:00.000Z", period: "weekly" });
  // One monthly policy, its reset time maybe missing.
  assert.deepEqual(pickPolicy([{ name: "Monthly allowance per user", type: "cost", periodic_reset: "monthly", status: "active", credit_limit: 2000 }]), {
    limit: 2000,
    resetsAt: null,
    period: "monthly",
  });
  // "per user" wins over a plain "default".
  assert.equal(pickPolicy([{ name: "Default team", type: "cost", periodic_reset: "weekly", credit_limit: 9 }, weekly[3]])?.limit, 346);
  // A "default" one when none says "per user".
  assert.equal(pickPolicy([{ name: "Default weekly", type: "cost", periodic_reset: "weekly", credit_limit: 9 }])?.limit, 9);
  assert.equal(pickPolicy([weekly[0]]), null);
  assert.equal(pickPolicy([{ name: "Daily allowance per user", type: "cost", periodic_reset: "daily", credit_limit: 9 }]), null);
  assert.equal(pickPolicy("nope"), null);
});

test("periodOf: a week or a calendar month before the reset; without one, the current week or month in UTC", () => {
  assert.deepEqual(periodOf("weekly", "2026-12-14T00:00:00.000Z"), { start: "2026-12-07T00:00:00.000Z", resetsAt: "2026-12-14T00:00:00.000Z" });
  assert.deepEqual(periodOf("monthly", "2027-01-01T00:00:00.000Z"), { start: "2026-12-01T00:00:00.000Z", resetsAt: "2027-01-01T00:00:00.000Z" });
  // March to February: a month, not 31 days.
  assert.equal(periodOf("monthly", "2027-03-01T00:00:00.000Z").start, "2027-02-01T00:00:00.000Z");
  const now = Date.parse("2026-12-09T04:30:00Z"); // a Wednesday
  assert.deepEqual(periodOf("monthly", null, now), { start: "2026-12-01T00:00:00.000Z", resetsAt: "2027-01-01T00:00:00.000Z" });
  assert.deepEqual(periodOf("weekly", null, now), { start: "2026-12-07T00:00:00.000Z", resetsAt: "2026-12-14T00:00:00.000Z" });
  assert.equal(periodOf("weekly", null, Date.parse("2026-12-07T00:00:00Z")).start, "2026-12-07T00:00:00.000Z");
  assert.equal(periodOf("monthly", "not a date", now).start, "2026-12-01T00:00:00.000Z");
});

test("parseCost: cents to dollars, total and points", () => {
  const r = parseCost({ summary: { total: 13964 }, data_points: [{ timestamp: "2026-12-08T00:00:00Z", total: 4000 }, { timestamp: "bad", total: 1 }, { timestamp: "2026-12-09T00:00:00Z", total: 9964 }] });
  assert.deepEqual(r, { used: 139.64, points: [{ at: "2026-12-08T00:00:00.000Z", cost: 40 }, { at: "2026-12-09T00:00:00.000Z", cost: 99.64 }] });
  assert.equal(parseCost({ data_points: [] }), null);
});

test("portkeySource: the key goes only to a known Portkey control plane", () => {
  const key = { PORTKEY_API_KEY: "k1", ANTHROPIC_AUTH_TOKEN: "k2" };
  // The person's own gateways (gateways.json), whatever their hosts.
  const own = [{ id: "main", name: "Main", note: "", keysUrl: "https://keys.example.com", baseUrl: "https://llm.corp.example", controlPlane: "https://cp.corp.example/v1", keychainService: "portkey-main" }];
  assert.deepEqual(portkeySource({ ...key, ANTHROPIC_BASE_URL: "https://llm.corp.example/v1" }, own), { controlPlane: "https://cp.corp.example/v1", key: "k1" });
  assert.deepEqual(portkeySource({ ANTHROPIC_AUTH_TOKEN: "k2", ANTHROPIC_BASE_URL: "https://api.portkey.ai" }, []), { controlPlane: "https://api.portkey.ai/v1", key: "k2" });
  assert.deepEqual(
    portkeySource({ ...key, ANTHROPIC_BASE_URL: "https://portkey.example.com", C3_PORTKEY_CONTROL_PLANE_URL: "https://cp.example/v1/" }, []),
    { controlPlane: "https://cp.example/v1", key: "k1" },
  );
  // Not a Portkey gateway, nor one of theirs: nothing is sent, override or not.
  assert.equal(portkeySource({ ...key, ANTHROPIC_BASE_URL: "https://gateway.example.com", C3_PORTKEY_CONTROL_PLANE_URL: "https://cp.example/v1" }, own), null);
  // A Portkey host whose control plane isn't known: nothing either.
  assert.equal(portkeySource({ ...key, ANTHROPIC_BASE_URL: "https://portkey.other.example" }, []), null);
  assert.equal(portkeySource({ ANTHROPIC_BASE_URL: "https://llm.corp.example" }, own), null);
});

test("readBudget: reads the policy and this week's spend from the control plane; a 401 is 'expired'", async () => {
  const { createServer } = await import("node:http");
  const { readBudget } = await import("../src/portkey.ts");
  const seen: { path: string; key: string | undefined }[] = [];
  let refuse = false;
  const server = createServer((req, res) => {
    seen.push({ path: req.url ?? "", key: req.headers["x-portkey-api-key"] as string | undefined });
    if (refuse) return void res.writeHead(401).end("{}");
    res.setHeader("content-type", "application/json");
    if (req.url?.startsWith("/v1/policies/usage-limits"))
      return void res.end(JSON.stringify({ data: [{ name: "Default weekly allowance per user", type: "cost", periodic_reset: "weekly", status: "active", credit_limit: 346, next_usage_reset_at: "2026-12-14T00:00:00Z" }] }));
    if (req.url?.startsWith("/v1/analytics/graphs/cost"))
      return void res.end(JSON.stringify({ summary: { total: 13964 }, data_points: [{ timestamp: "2026-12-08T00:00:00Z", total: 13964 }] }));
    res.writeHead(404).end();
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as { port: number }).port;
  const env = { PATH: process.env.PATH ?? "", ANTHROPIC_BASE_URL: "https://portkey.example.com", PORTKEY_API_KEY: "secret", C3_PORTKEY_CONTROL_PLANE_URL: `http://127.0.0.1:${port}/v1` };
  try {
    const b = await readBudget(env);
    assert.equal(b?.status, "ok");
    assert.equal(b?.limit, 346);
    assert.equal(b?.used, 139.64);
    assert.equal(b?.resetsAt, "2026-12-14T00:00:00.000Z");
    assert.equal(b?.periodStart, "2026-12-07T00:00:00.000Z");
    assert.equal(b?.period, "weekly");
    assert.equal(seen.length, 2);
    assert.ok(seen.every((s) => s.key === "secret"));
    const q = new URL(seen[1].path, "http://x").searchParams;
    assert.equal(q.get("time_of_generation_min"), "2026-12-07T00:00:00.000Z");
    assert.ok(q.get("time_of_generation_max"));
    refuse = true;
    const expired = await readBudget(env);
    assert.equal(expired?.status, "expired");
    assert.equal(expired?.used, null);
  } finally {
    server.close();
  }
});
