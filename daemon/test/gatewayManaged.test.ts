import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readPlist, resolveModelAlias } from "../src/gateway.ts";

const env = {
  ANTHROPIC_DEFAULT_OPUS_MODEL: "@bedrock-eus1/us.anthropic.claude-opus-5-5",
  ANTHROPIC_DEFAULT_SONNET_MODEL: "@bedrock-eus1/us.anthropic.claude-sonnet-5-5",
};

test("resolveModelAlias: a short name follows its model setting", () => {
  assert.deepEqual(resolveModelAlias("sonnet", env), { id: "@bedrock-eus1/us.anthropic.claude-sonnet-5-5", alias: "sonnet" });
  assert.deepEqual(resolveModelAlias("Opus", env), { id: "@bedrock-eus1/us.anthropic.claude-opus-5-5", alias: "Opus" });
  // A full ID, or a short name with no setting, stays as it is.
  assert.deepEqual(resolveModelAlias("@bedrock-eus2/x[1m]", env), { id: "@bedrock-eus2/x[1m]", alias: null });
  assert.deepEqual(resolveModelAlias("haiku", env), { id: "haiku", alias: null });
});

// plutil is macOS-only (the build machine runs Linux; MDM profiles are a Mac thing anyway).
test("readPlist: an MDM profile's settings, read through plutil", { skip: process.platform !== "darwin" }, () => {
  const dir = mkdtempSync(join(tmpdir(), "mdm-"));
  const file = join(dir, "com.anthropic.claudecode.plist");
  writeFileSync(file, JSON.stringify({ env: { ANTHROPIC_MODEL: "sonnet" }, autoCompactWindow: 400000 }));
  execFileSync("/usr/bin/plutil", ["-convert", "xml1", file]);
  assert.deepEqual(readPlist(file), { env: { ANTHROPIC_MODEL: "sonnet" }, autoCompactWindow: 400000 });
  writeFileSync(file, "not a plist");
  assert.equal(readPlist(file), null);
  assert.equal(readPlist(join(dir, "missing.plist")), null);
});
