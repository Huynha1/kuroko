import { test } from "node:test";
import assert from "node:assert/strict";
import { backgroundLabel, singleBackground } from "@/lib/background";

const cmd = { taskId: "a", type: "local_bash", description: "pnpm dev" };
const agent = { taskId: "b", type: "local_agent", description: "zellij strengths" };
const watch = { taskId: "c", type: "monitor", description: "DMG build progress" };

test("one background task is named, with its kind", () => {
  assert.deepEqual(singleBackground([cmd]), { lead: "Running in the background:", what: "pnpm dev", mono: true });
  assert.deepEqual(singleBackground([agent]), { lead: "Subagent still working:", what: "zellij strengths", mono: false });
  assert.equal(singleBackground([watch])?.lead, "Monitor still watching:");
});

test("several are counted by kind", () => {
  assert.equal(singleBackground([cmd, agent]), null);
  assert.equal(backgroundLabel([cmd, agent], 2), "1 subagent and 1 background command still working: Claude picks up their reports when they finish");
  assert.equal(backgroundLabel([cmd, { ...cmd, taskId: "d" }, watch], 3), "2 background commands and 1 monitor still running: Claude is told as each finishes");
});
