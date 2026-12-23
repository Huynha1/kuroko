import { test } from "node:test";
import assert from "node:assert/strict";
import { closeSideTab, openSideTab, panelOf, reopenSideTab, setPanelFull, splitSideTab } from "../src/lib/sidePanel.ts";

test("opening what's in the split keeps the split: the two halves swap", () => {
  const notes = openSideTab("a", "notes");
  const changes = openSideTab("a", "changes");
  splitSideTab("a", notes, "right");
  openSideTab("a", "notes");
  assert.equal(panelOf("a").active, notes);
  assert.equal(panelOf("a").split?.tab, changes);
});

test("⌘⇧T doesn't open a second tab of something open again already", () => {
  const files = openSideTab("b", "files");
  openSideTab("b", "notes");
  closeSideTab("b", files);
  openSideTab("b", "files");
  assert.equal(reopenSideTab("b"), false);
  assert.equal(panelOf("b").tabs.filter((t) => t.kind === "files").length, 1);
});

test("closing a tab in full screen stays there until the last one", () => {
  const files = openSideTab("c", "files");
  const notes = openSideTab("c", "notes");
  setPanelFull("c", true);
  closeSideTab("c", notes);
  assert.equal(panelOf("c").full, true);
  closeSideTab("c", files);
  assert.equal(panelOf("c").full, false);
});

test("a tab opened into the split leaves the main half as it was", () => {
  openSideTab("d", "notes");
  const doc = openSideTab("d", "doc", { doc: "x.md" });
  const main = openSideTab("d", "changes");
  openSideTab("d", "doc", { doc: "x.md", intoSplit: "down" });
  assert.equal(panelOf("d").active, main);
  assert.equal(panelOf("d").split?.tab, doc);
});
