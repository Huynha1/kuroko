import { test } from "node:test";
import assert from "node:assert/strict";
import { checkSettings, modelSettings, offered } from "../src/modelCheck.ts";

const env = {
  ANTHROPIC_BASE_URL: "https://gateway.example.com/v1",
  ANTHROPIC_MODEL: "sonnet",
  ANTHROPIC_DEFAULT_OPUS_MODEL: "@provider-a/us.anthropic.claude-opus-5-5[1m]",
  ANTHROPIC_DEFAULT_SONNET_MODEL: "@provider-a/us.anthropic.claude-sonnet-5-5",
  ANTHROPIC_SMALL_FAST_MODEL: "@provider-a/us.anthropic.claude-haiku-4-5",
  CLAUDE_CODE_SUBAGENT_MODEL: "claude-sonnet-4-6",
  OTHER: "x",
};

test("modelSettings: every model setting, short names followed, [1m] dropped, managed ones marked", () => {
  const list = modelSettings(env, ["CLAUDE_CODE_SUBAGENT_MODEL"]);
  assert.deepEqual(
    list.map((s) => [s.setting, s.model, s.managed]),
    [
      ["ANTHROPIC_MODEL", "@provider-a/us.anthropic.claude-sonnet-5-5", false],
      ["CLAUDE_CODE_SUBAGENT_MODEL", "claude-sonnet-4-6", true],
      ["ANTHROPIC_SMALL_FAST_MODEL", "@provider-a/us.anthropic.claude-haiku-4-5", false],
      ["ANTHROPIC_DEFAULT_OPUS_MODEL", "@provider-a/us.anthropic.claude-opus-5-5", false],
      ["ANTHROPIC_DEFAULT_SONNET_MODEL", "@provider-a/us.anthropic.claude-sonnet-5-5", false],
    ],
  );
  // "inherit", and a short name with no setting behind it, aren't checked.
  assert.deepEqual(modelSettings({ CLAUDE_CODE_SUBAGENT_MODEL: "inherit", ANTHROPIC_MODEL: "opus" }, []), []);
});

test("offered: what the gateway's answer says", () => {
  assert.equal(offered(200, "{}"), true);
  assert.equal(offered(412, "Model x is not allowed for this integration"), false);
  assert.equal(offered(404, ""), false);
  assert.equal(offered(400, '{"error":{"message":"invalid model ID"}}'), false);
  assert.equal(offered(401, "bad key"), null);
  assert.equal(offered(500, "upstream"), null);
});

test("checkSettings: each model asked once; refused and unknown ones carry the gateway's reason", async () => {
  const asked: string[] = [];
  const checks = await checkSettings(modelSettings(env, ["CLAUDE_CODE_SUBAGENT_MODEL"]), async (model) => {
    asked.push(model);
    if (model.endsWith("haiku-4-5")) return { status: 412, body: '{"error":{"message":"Model is not allowed for this integration"}}' };
    if (model === "claude-sonnet-4-6") return { status: 412, body: "not allowed for this integration" };
    if (model.endsWith("opus-5-5")) throw new Error("timed out");
    return { status: 200, body: "{}" };
  });
  // ANTHROPIC_MODEL and ANTHROPIC_DEFAULT_SONNET_MODEL name the same model: asked once.
  assert.equal(asked.length, 4);
  const by = Object.fromEntries(checks.map((c) => [c.setting, c]));
  assert.equal(by.ANTHROPIC_MODEL.ok, true);
  assert.equal(by.ANTHROPIC_SMALL_FAST_MODEL.ok, false);
  assert.match(by.ANTHROPIC_SMALL_FAST_MODEL.detail!, /^412: Model is not allowed/);
  assert.equal(by.CLAUDE_CODE_SUBAGENT_MODEL.ok, false);
  assert.equal(by.CLAUDE_CODE_SUBAGENT_MODEL.managed, true);
  assert.equal(by.ANTHROPIC_DEFAULT_OPUS_MODEL.ok, null);
  assert.equal(by.ANTHROPIC_DEFAULT_OPUS_MODEL.detail, "timed out");
});
