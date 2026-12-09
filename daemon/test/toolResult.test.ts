import { test } from "node:test";
import assert from "node:assert/strict";
import { slimToolResult } from "../src/toolResult.ts";

test("slimToolResult: an edit keeps only its patch", () => {
  const patch = [{ oldStart: 1, oldLines: 1, newStart: 1, newLines: 1, lines: ["-a", "+b"] }];
  const msg = { type: "user", tool_use_result: { filePath: "/x", oldString: "a", newString: "b", originalFile: "a\n".repeat(1000), structuredPatch: patch } };
  assert.deepEqual(slimToolResult(msg).tool_use_result, { filePath: "/x", structuredPatch: patch });
});

test("slimToolResult: other results as they are", () => {
  const msg = { type: "user", tool_use_result: { stdout: "hi" } };
  assert.equal(slimToolResult(msg), msg);
  const none = { type: "user" };
  assert.equal(slimToolResult(none), none);
});
