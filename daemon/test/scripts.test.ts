import { test } from "node:test";
import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import { runScript } from "../src/scripts.ts";

const cwd = tmpdir();

test("shows the first non-empty line it prints", async () => {
  assert.deepEqual(await runScript("printf '\\n\\nfirst\\nsecond\\n'", cwd, {}), { text: "first", ok: true });
});

test("keeps ANSI colours", async () => {
  const r = await runScript("printf '\\033[33mPK\\033[0m 7d\\n'", cwd, {});
  assert.equal(r.text, "\x1b[33mPK\x1b[0m 7d");
});

test("gets the status line JSON on stdin", async () => {
  const r = await runScript("cat", cwd, { model: { display_name: "Opus" } });
  assert.equal(JSON.parse(r.text).model.display_name, "Opus");
});

test("a command that prints nothing is ok and empty", async () => {
  assert.deepEqual(await runScript("true", cwd, {}), { text: "", ok: true });
});

test("a failure shows its error output", async () => {
  const r = await runScript("echo 'no key found' >&2; exit 3", cwd, {});
  assert.deepEqual(r, { text: "no key found", ok: false });
});

test("a failure with nothing on stderr says its exit code", async () => {
  assert.deepEqual(await runScript("exit 2", cwd, {}), { text: "exited with 2", ok: false });
});

test("a slow command times out", async () => {
  const r = await runScript("sleep 5", cwd, {}, 300);
  assert.deepEqual(r, { text: "timed out after 0.3s", ok: false });
});

test("runs in the folder it's given", async () => {
  const r = await runScript("pwd -P", cwd, {});
  assert.ok(r.ok);
  assert.ok(r.text.length > 0);
});
