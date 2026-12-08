import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { applyRule, findRule, projectRule, ruleOnDisk, toTemplate } from "../src/branchNames.ts";

test("toTemplate: the usual ways a pattern is written", () => {
  assert.equal(toTemplate("EEAC-<n>-<short-desc>"), "EEAC-{n}-{slug}");
  assert.equal(toTemplate("feature/{ticket}-{slug}"), "feature/{ticket}-{slug}");
  assert.equal(toTemplate("<JIRA-KEY>_<description>"), "{ticket}_{slug}");
  assert.equal(toTemplate("bugfix/<ticket number>"), "bugfix/{n}");
});

test("toTemplate: not a pattern Kuroko can fill", () => {
  assert.equal(toTemplate("main"), null); // no parts
  assert.equal(toTemplate("<type>/<desc>"), null); // a part it can't fill
  assert.equal(toTemplate("EEAC <n> desc"), null); // spaces: not a branch name
});

test("findRule: a line about branches, quoted or not", () => {
  assert.deepEqual(findRule("# Repo\n\nBranch names: EEAC-<n>-<short-desc>.\n", "r/CLAUDE.md"), {
    template: "EEAC-{n}-{slug}",
    source: "r/CLAUDE.md",
    written: "EEAC-<n>-<short-desc>",
  });
  assert.equal(findRule("Name your branch `feature/<ticket>-<slug>` please", "x")?.template, "feature/{ticket}-{slug}");
  // A pattern on a line that isn't about branches isn't a branch rule.
  assert.equal(findRule("Commit messages: <ticket>: <summary>", "x"), null);
});

test("applyRule: fills in the ticket and the title", () => {
  const task = { ticketKey: "EEAC-435", slug: "otp-tracking" };
  assert.equal(applyRule("EEAC-{n}-{slug}", task), "EEAC-435-otp-tracking");
  assert.equal(applyRule("feature/{ticket}-{slug}", task), "feature/EEAC-435-otp-tracking");
});

test("applyRule: a rule needing a ticket can't be followed without one", () => {
  assert.equal(applyRule("EEAC-{n}-{slug}", { ticketKey: null, slug: "otp-tracking" }), null);
  assert.equal(applyRule("feature/{slug}", { ticketKey: null, slug: "otp-tracking" }), "feature/otp-tracking");
});

test("projectRule: a template, or just a prefix", () => {
  assert.equal(projectRule("EEAC-{n}-{slug}")?.template, "EEAC-{n}-{slug}");
  const prefix = projectRule("feature/")!;
  assert.equal(applyRule(prefix.template, { ticketKey: "EEAC-9", slug: "x" }), "feature/EEAC-9-x");
  assert.equal(applyRule(prefix.template, { ticketKey: null, slug: "x" }), "feature/x");
  assert.equal(projectRule("  "), null);
  assert.equal(projectRule("bad name"), null);
});

test("ruleOnDisk: a repo copy's documented rule wins over the project's CLAUDE.md", () => {
  const root = mkdtempSync(join(tmpdir(), "branch-rule-"));
  const repo = join(root, "offsets");
  const project = join(root, "project");
  mkdirSync(join(repo, ".github"), { recursive: true });
  mkdirSync(project);
  writeFileSync(join(repo, "CLAUDE.md"), "# Offsets\nNothing about naming here.\n");
  writeFileSync(join(repo, ".github", "pull_request_template.md"), "Branch: `EEAC-<n>-<short-desc>`\n");
  writeFileSync(join(project, "CLAUDE.md"), "Branch names: team/<slug>\n");
  assert.deepEqual(ruleOnDisk([{ dir: repo, name: "offsets" }], project), {
    template: "EEAC-{n}-{slug}",
    source: "offsets/.github/pull_request_template.md",
    written: "EEAC-<n>-<short-desc>",
  });
  // No rule in the repo: the project's.
  assert.equal(ruleOnDisk([{ dir: join(root, "none"), name: "none" }], project)?.template, "team/{slug}");
  assert.equal(ruleOnDisk([], null), null);
});
