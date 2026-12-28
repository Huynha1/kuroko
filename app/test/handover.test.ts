import { test } from "node:test";
import assert from "node:assert/strict";
import { keepDraft, recallDraft, setDraftElsewhere, takeDrafts } from "@/lib/composerDrafts";
import { giveTask, receiveTask } from "@/lib/handover";
import { openSideTab, panelOf, putPanel, setPanelOpen } from "@/lib/sidePanel";

// Side chats listen for the daemon's events once there is one.
(globalThis as { window?: unknown }).window = { __TAURI_INTERNALS__: { transformCallback: () => 1, invoke: async () => 1 } };

test("a task takes its unsent text and side panel with it, and nothing of another's", () => {
  const side = openSideTab("a", "chat");
  openSideTab("a", "notes");
  openSideTab("b", "files");
  keepDraft("chat:a:main", "half a message", [{ id: "f1" }]);
  keepDraft(`side:${side}`, "a side question");
  keepDraft("chat:b:main", "stays");
  // A side chat with something in it goes along; as it is over the wire.
  putPanel("a", { panel: panelOf("a"), chats: [[side, { messages: [{ role: "user", text: "hi" }], live: [], busy: false, model: null }]] });

  const state = JSON.parse(JSON.stringify(giveTask("a")));
  assert.deepEqual(state.drafts.map((d: { key: string }) => d.key).sort(), ["chat:a:main", `side:${side}`].sort());
  assert.equal(recallDraft("chat:a:main").text, "", "gone from the window it left");
  assert.equal(recallDraft("chat:b:main").text, "stays");
  assert.equal(giveTask("a").panel, null, "asked again (a reload): nothing to give");

  receiveTask("a", state);
  assert.deepEqual(recallDraft("chat:a:main"), { text: "half a message", files: [{ id: "f1" }] });
  assert.deepEqual(panelOf("a").tabs.map((t) => t.kind), ["chat", "notes"]);
  assert.equal(giveTask("a").panel?.chats[0][1].messages.length, 1);
});

test("an empty handover leaves the panel as saved", () => {
  openSideTab("c", "changes");
  setPanelOpen("c", true);
  receiveTask("c", { drafts: [], panel: null });
  assert.equal(panelOf("c").open, true);
});

test("a draft in another window is marked, not taken", () => {
  setDraftElsewhere("d", true);
  assert.deepEqual(takeDrafts((k) => k.startsWith("chat:d:")), []);
  setDraftElsewhere("d", false);
});
