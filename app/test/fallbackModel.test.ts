import { test } from "node:test";
import assert from "node:assert/strict";
import { gatewayIdFor, guessGatewayId, notAllowedModel } from "../src/lib/fallbackModel.ts";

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

test("guessGatewayId: the plain ID under the prefix the known names share, same family first", () => {
  const ids = ["@provider-a/us.anthropic.claude-sonnet-5-5", "@provider-b/us.anthropic.claude-opus-5-5[1m]"];
  assert.equal(guessGatewayId("claude-opus-4-8", ids), "@provider-b/us.anthropic.claude-opus-4-8");
  assert.equal(guessGatewayId("claude-sonnet-5", ids), "@provider-a/us.anthropic.claude-sonnet-5");
  // No prefixed name to copy: nothing to guess.
  assert.equal(guessGatewayId("claude-opus-4-8", ["claude-opus-5-5", "sonnet"]), null);
});

test("guessGatewayId: built from the chat's own model first, region prefix kept, [1m] dropped", () => {
  const ids = ["@provider-a/us.anthropic.claude-sonnet-5-5"];
  // The chat runs on another provider's Opus 5.5 with 1M context: its prefix wins.
  assert.equal(guessGatewayId("claude-opus-4-8", ids, "@provider-b/us.anthropic.claude-opus-5-5[1m]"), "@provider-b/us.anthropic.claude-opus-4-8");
  assert.equal(guessGatewayId("claude-opus-4-8", ids, "@provider-b/eu.anthropic.claude-opus-5-5"), "@provider-b/eu.anthropic.claude-opus-4-8");
  // A chat on a short name ("opus") or the default has no prefix: the known names give it.
  assert.equal(guessGatewayId("claude-opus-4-8", ids, "opus"), "@provider-a/us.anthropic.claude-opus-4-8");
  assert.equal(guessGatewayId("claude-opus-4-8", ids, null), "@provider-a/us.anthropic.claude-opus-4-8");
});
