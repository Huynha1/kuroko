import { test } from "node:test";
import assert from "node:assert/strict";
import { gatewayIdFor, notAllowedModel } from "../src/lib/fallbackModel.ts";

test("notAllowedModel: the plain model a 412 names", () => {
  assert.equal(notAllowedModel("API Error: 412 Model claude-opus-4-8 is not allowed"), "claude-opus-4-8");
  assert.equal(notAllowedModel('API Error: 412 {"error":"Model `claude-opus-4-8` is not allowed for this key"}'), "claude-opus-4-8");
  assert.equal(notAllowedModel("API Error: 500 Model claude-opus-4-8 is not allowed"), null);
  assert.equal(notAllowedModel("Rate limited"), null);
  assert.equal(notAllowedModel(undefined), null);
});

test("gatewayIdFor: the gateway's full name for it, plainest first", () => {
  const ids = ["@provider-a/us.anthropic.claude-opus-5-5[1m]", "@provider-a/us.anthropic.claude-opus-4-8[1m]", "@provider-a/us.anthropic.claude-opus-4-8", "claude-opus-4-8"];
  assert.equal(gatewayIdFor("claude-opus-4-8", ids), "@provider-a/us.anthropic.claude-opus-4-8");
  assert.equal(gatewayIdFor("claude-opus-4.8", ids), "@provider-a/us.anthropic.claude-opus-4-8");
  assert.equal(gatewayIdFor("claude-haiku-4-5", ids), null);
});
