import { test } from "node:test";
import assert from "node:assert/strict";
import { withoutTerminalReplies } from "@/lib/terminalReplies";

test("drops answers to terminal questions", () => {
  assert.equal(withoutTerminalReplies("\x1b[?1;2c\x1b[>0;276;0c\x1b[?2026;2$y"), "");
  assert.equal(withoutTerminalReplies("\x1bP>|xterm.js(6.0.0)\x1b\\"), "");
});

test("keeps keys, arrows and pasted text", () => {
  for (const keys of ["ls -la\r", "\x1b[A", "\x1b[1;3D", "\x1bb", "\x1b[200~text\x1b[201~", "abc c$y"]) assert.equal(withoutTerminalReplies(keys), keys);
});
