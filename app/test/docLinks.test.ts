import { test } from "node:test";
import assert from "node:assert/strict";
import { isDocUrl, noteMarkdown } from "@/lib/docLinks";

test("isDocUrl: notes, not other links", () => {
  assert.ok(isDocUrl("obsidian://open?vault=Notes&file=Plan"));
  assert.ok(isDocUrl("obsidian://open?path=%2FUsers%2Fme%2FPlan.md"));
  assert.ok(isDocUrl("file:///Users/me/My%20Plan.md"));
  assert.ok(isDocUrl("~/notes/plan.md#Status"));
  assert.ok(isDocUrl("/Users/me/plan.MD"));
  assert.ok(!isDocUrl("obsidian://search?query=x"));
  assert.ok(!isDocUrl("https://example.com/readme.md"));
  assert.ok(!isDocUrl("notes/plan.md"));
  assert.ok(!isDocUrl("/Users/me/image.png"));
});

test("noteMarkdown: wikilinks become links, embeds images, front matter goes, code stays", () => {
  const md = noteMarkdown("---\ntags: [a]\n---\nSee [[Plan|the plan]], [[Gone]] and [[Dir/Deep#Part]].\n\n![[pic one.png]]\n\n```\n[[Plan]]\n```\n", {
    Plan: "/v/Plan.md",
    Gone: null,
    "Dir/Deep#Part": "/v/Dir/Deep.md",
    "pic one.png": "/v/pic one.png",
  });
  assert.ok(!md.includes("tags:"));
  assert.ok(md.includes("[the plan](<file:///v/Plan.md>)"));
  assert.ok(md.includes(", Gone and"));
  assert.ok(md.includes("[Deep](<file:///v/Dir/Deep.md>)"));
  assert.ok(md.includes("![pic one.png](<file:///v/pic%20one.png>)"));
  assert.ok(md.includes("```\n[[Plan]]\n```"));
});

import { fileLinkOf, filePathOf, isFileLink, parseFileLink } from "@/lib/docLinks";

test("filePathOf: paths in a reply's code open as files", () => {
  assert.deepEqual(filePathOf("app/src/App.tsx"), { path: "app/src/App.tsx", line: null });
  assert.deepEqual(filePathOf("app/src/App.tsx:42"), { path: "app/src/App.tsx", line: 42 });
  assert.deepEqual(filePathOf("src/x.ts:42:7"), { path: "src/x.ts", line: 42 });
  assert.deepEqual(filePathOf("/Users/me/proj/main.go"), { path: "/Users/me/proj/main.go", line: null });
  assert.deepEqual(filePathOf("~/notes/todo.txt"), { path: "~/notes/todo.txt", line: null });
  assert.deepEqual(filePathOf("./Dockerfile"), { path: "./Dockerfile", line: null });
  assert.deepEqual(filePathOf("daemon/tmux.conf"), { path: "daemon/tmux.conf", line: null });
});

test("filePathOf: other code isn't a file", () => {
  for (const s of ["npm run build", "origin/main", "@types/node", "App.tsx", "https://x.com/a.js", "agent/fix-login", "a/b/", "git push origin HEAD"]) {
    assert.equal(filePathOf(s), null, s);
  }
});

test("file links: made and read back, notes excluded", () => {
  assert.equal(fileLinkOf("app/src/My File.tsx", 3), "file:app/src/My%20File.tsx#L3");
  assert.deepEqual(parseFileLink(fileLinkOf("app/src/My File.tsx", 3)), { path: "app/src/My File.tsx", line: 3 });
  assert.deepEqual(parseFileLink("file:///Users/me/x.ts"), { path: "/Users/me/x.ts", line: null });
  assert.ok(isFileLink("file:///Users/me/x.ts"));
  assert.ok(!isFileLink("file:///Users/me/Plan.md")); // a note: opens as a note
  assert.ok(!isFileLink("https://x.com"));
});
