// What the app is sent of a chat's history: the parts it shows, not MBs it never draws.
import "./harness.ts";
import { before, test } from "node:test";
import assert from "node:assert/strict";
import type { ChatEntry } from "../src/protocol.ts";

let chats: typeof import("../src/chats.ts");
before(async () => {
  chats = await import("../src/chats.ts");
});

const entry = (data: unknown): ChatEntry => ({ seq: 1, at: "2026-12-15T00:00:00Z", kind: "sdk", data });

test("an image a tool returned is sent without its data", () => {
  const out = chats.slimEntry(entry({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "t1", content: [{ type: "image", source: { type: "base64", data: "A".repeat(2_000_000) } }, { type: "text", text: "ok" }] }] } }));
  const content = (out.data as { message: { content: { content: unknown[] }[] } }).message.content[0].content;
  assert.deepEqual(content, [{ type: "image" }, { type: "text", text: "ok" }]);
});

test("a huge text result is cut, a normal one kept whole", () => {
  const big = chats.slimEntry(entry({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "t1", content: "x".repeat(500_000) }] } }));
  assert.equal((big.data as { message: { content: { content: string }[] } }).message.content[0].content.length, 100_000);
  const small = entry({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "t2", content: "hello" }] } });
  assert.deepEqual(chats.slimEntry(small).data, small.data);
});

test("a tool's own copy of the file goes; an edit's patch stays", () => {
  const patch = [{ oldStart: 1, oldLines: 1, newStart: 1, newLines: 1, lines: ["-a", "+b"] }];
  const out = chats.slimEntry(entry({ type: "user", message: { content: [] }, tool_use_result: { originalFile: "y".repeat(100_000), structuredPatch: patch } }));
  assert.deepEqual((out.data as { tool_use_result: unknown }).tool_use_result, { structuredPatch: patch });
  const read = chats.slimEntry(entry({ type: "user", message: { content: [] }, tool_use_result: { file: { content: "z".repeat(100_000) } } }));
  assert.equal("tool_use_result" in (read.data as object), false);
});

test("other entries pass through untouched", () => {
  const e = entry({ type: "assistant", message: { content: [{ type: "text", text: "hi" }] } });
  assert.equal(chats.slimEntry(e), e);
});

test("a step's image is found whole again, also in an older chat", async () => {
  const db = await import("../src/db.ts");
  const tasks = await import("../src/tasks.ts");
  const task = await tasks.createTask({ title: "Images", repoIds: [] });
  const chat = chats.openChat(task.id, "main");
  const image = (data: string, media_type = "image/png") => ({ type: "image", source: { type: "base64", media_type, data } });
  const stored = db.appendChatEntry(chat.id, "sdk", { type: "user", message: { content: [
    { type: "tool_result", tool_use_id: "a", content: [image("AAAA")] },
    { type: "tool_result", tool_use_id: "b", content: [{ type: "text", text: "two" }, image("BBBB"), image("CCCC", "image/jpeg"), image("DDDD", "text/html")] },
  ] } });
  assert.deepEqual(chats.resultImage(chat.id, stored.seq, "a", 0), { mediaType: "image/png", data: "AAAA" });
  assert.deepEqual(chats.resultImage(chat.id, stored.seq, "b", 1), { mediaType: "image/jpeg", data: "CCCC" });
  assert.throws(() => chats.resultImage(chat.id, stored.seq, "b", 2), /can show/);
  assert.throws(() => chats.resultImage(chat.id, stored.seq, "b", 9), /wasn't kept/);
  assert.throws(() => chats.resultImage(chat.id, 999, "a", 0), /wasn't kept/);
});
