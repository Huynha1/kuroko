import { test } from "node:test";
import assert from "node:assert/strict";
import { buildTimeline, type ToolItem } from "../src/components/chat/timeline.ts";
import type { ChatEntry } from "../src/types.ts";

const sdk = (seq: number, data: unknown): ChatEntry => ({ seq, at: "2026-12-28T00:00:00Z", kind: "sdk", data }) as ChatEntry;

test("a step knows how many images it gave Claude, and where they're stored", () => {
  const items = buildTimeline([
    sdk(1, { type: "assistant", parent_tool_use_id: null, message: { content: [{ type: "tool_use", id: "t", name: "Read", input: {} }] } }),
    sdk(2, { type: "user", parent_tool_use_id: null, message: { content: [{ type: "tool_result", tool_use_id: "t", content: [{ type: "image" }, { type: "text", text: "ok" }, { type: "image" }] }] } }),
  ]);
  assert.deepEqual((items.find((i) => i.kind === "tool") as ToolItem).result, { text: "ok", isError: false, images: 2, seq: 2 });
});
