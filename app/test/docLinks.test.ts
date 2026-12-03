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
