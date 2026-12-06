import { test } from "node:test";
import assert from "node:assert/strict";
import { costOf, modelKey, modelName } from "../src/pricing.ts";

test("model ids from Claude Code and gateways", () => {
  assert.equal(modelKey("claude-opus-5-5"), "opus-5.5");
  assert.equal(modelKey("claude-opus-4-20250514"), "opus-4");
  assert.equal(modelKey("claude-opus-4-1-20250805"), "opus-4.1");
  assert.equal(modelKey("us.anthropic.claude-sonnet-4-6-v1:0"), "sonnet-4.6");
  assert.equal(modelKey("@anthropic/claude-haiku-5-5"), "haiku-5.5");
  assert.equal(modelKey("gpt-5"), null);
  assert.equal(modelName("claude-fable-5-2"), "Fable 5.2");
  assert.equal(modelName("gpt-5"), "gpt-5");
});

test("cost at list prices", () => {
  const t = { input: 1e6, output: 1e6, cacheRead: 1e6, cacheWrite5m: 1e6, cacheWrite1h: 1e6 };
  // Opus 5.5: $4 in, $20 out, $0.20 cache hits, $5 / $8 cache writes.
  assert.equal(costOf("claude-opus-5-5", t)!.toFixed(2), "37.20");
  // Fast mode doubles Opus 5.5's base; US-only inference is 1.1×.
  assert.equal(costOf("claude-opus-5-5", { ...t, cacheRead: 0, cacheWrite5m: 0, cacheWrite1h: 0 }, { fast: true })!.toFixed(2), "48.00");
  assert.equal(costOf("claude-sonnet-5-5", { ...t, cacheRead: 0, cacheWrite5m: 0, cacheWrite1h: 0 }, { us: true })!.toFixed(2), "13.20");
  // Haiku 5.5 over 100k prompt tokens pays its higher tier.
  const small = { input: 50_000, output: 1000, cacheRead: 0, cacheWrite5m: 0, cacheWrite1h: 0 };
  assert.equal(costOf("claude-haiku-5-5", small)!.toFixed(4), "0.0055");
  assert.equal(costOf("claude-haiku-5-5", { ...small, input: 200_000 })!.toFixed(4), "0.1025");
  assert.equal(costOf("gpt-5", t), null);
});
