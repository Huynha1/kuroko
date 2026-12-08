import { test } from "node:test";
import assert from "node:assert/strict";
import { parseCost, pickPolicy, portkeySource } from "../src/portkey.ts";

test("pickPolicy: only the active weekly default cost policy, others ignored", () => {
  const list = [
    { name: "Uplift for someone else", type: "cost", periodic_reset: "weekly", status: "active", credit_limit: 2000, next_usage_reset_at: "2026-12-14T00:00:00Z" },
    { name: "Default monthly", type: "cost", periodic_reset: "monthly", status: "active", credit_limit: 900, next_usage_reset_at: "2026-12-31T00:00:00Z" },
    { name: "Default weekly budget per user", type: "tokens", periodic_reset: "weekly", status: "active", credit_limit: 5, next_usage_reset_at: "2026-12-14T00:00:00Z" },
    { name: "Old default weekly", type: "cost", periodic_reset: "weekly", status: "archived", credit_limit: 100, next_usage_reset_at: "2026-12-14T00:00:00Z" },
    { name: "Default weekly budget per user", type: "cost", periodic_reset: "weekly", status: "active", credit_limit: 346, next_usage_reset_at: "2026-12-14T00:00:00Z" },
  ];
  assert.deepEqual(pickPolicy(list), { limit: 346, resetsAt: "2026-12-14T00:00:00.000Z" });
  assert.equal(pickPolicy([list[0]]), null);
  assert.equal(pickPolicy("nope"), null);
});

test("parseCost: cents to dollars, total and points", () => {
  const r = parseCost({ summary: { total: 13964 }, data_points: [{ timestamp: "2026-12-08T00:00:00Z", total: 4000 }, { timestamp: "bad", total: 1 }, { timestamp: "2026-12-09T00:00:00Z", total: 9964 }] });
  assert.deepEqual(r, { used: 139.64, points: [{ at: "2026-12-08T00:00:00.000Z", cost: 40 }, { at: "2026-12-09T00:00:00.000Z", cost: 99.64 }] });
  assert.equal(parseCost({ data_points: [] }), null);
});

test("portkeySource: the key goes only to a known Portkey control plane", () => {
  const key = { PORTKEY_API_KEY: "k1", ANTHROPIC_AUTH_TOKEN: "k2" };
  assert.deepEqual(portkeySource({ ...key, ANTHROPIC_BASE_URL: "https://portkey.aipe.cba/v1" }), { controlPlane: "https://portkey.genai.cba/albus/v1", key: "k1" });
  assert.deepEqual(portkeySource({ ANTHROPIC_AUTH_TOKEN: "k2", ANTHROPIC_BASE_URL: "https://api.portkey.ai" }), { controlPlane: "https://api.portkey.ai/v1", key: "k2" });
  assert.deepEqual(
    portkeySource({ ...key, ANTHROPIC_BASE_URL: "https://portkey.aipe.cba", C3_PORTKEY_CONTROL_PLANE_URL: "https://cp.example/v1/" }),
    { controlPlane: "https://cp.example/v1", key: "k1" },
  );
  // Not a Portkey gateway: nothing is sent, override or not.
  assert.equal(portkeySource({ ...key, ANTHROPIC_BASE_URL: "https://gateway.example.com", C3_PORTKEY_CONTROL_PLANE_URL: "https://cp.example/v1" }), null);
  // A Portkey host whose control plane isn't known: nothing either.
  assert.equal(portkeySource({ ...key, ANTHROPIC_BASE_URL: "https://portkey.other.corp" }), null);
  assert.equal(portkeySource({ ANTHROPIC_BASE_URL: "https://portkey.aipe.cba" }), null);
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
      return void res.end(JSON.stringify({ data: [{ name: "Default weekly budget per user", type: "cost", periodic_reset: "weekly", status: "active", credit_limit: 346, next_usage_reset_at: "2026-12-14T00:00:00Z" }] }));
    if (req.url?.startsWith("/v1/analytics/graphs/cost"))
      return void res.end(JSON.stringify({ summary: { total: 13964 }, data_points: [{ timestamp: "2026-12-08T00:00:00Z", total: 13964 }] }));
    res.writeHead(404).end();
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as { port: number }).port;
  const env = { PATH: process.env.PATH ?? "", ANTHROPIC_BASE_URL: "https://portkey.aipe.cba", PORTKEY_API_KEY: "secret", C3_PORTKEY_CONTROL_PLANE_URL: `http://127.0.0.1:${port}/v1` };
  try {
    const b = await readBudget(env);
    assert.equal(b?.status, "ok");
    assert.equal(b?.limit, 346);
    assert.equal(b?.used, 139.64);
    assert.equal(b?.resetsAt, "2026-12-14T00:00:00.000Z");
    assert.equal(b?.weekStart, "2026-12-07T00:00:00.000Z");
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
