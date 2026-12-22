import "./harness.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { failedRunIds, parsePr } from "../src/taskPr.ts";
import { markRequired, mergeStateOf } from "../src/checks.ts";

test("parsePr: state, checks, reviews and both kinds of comment", () => {
  const pr = parsePr(
    "r1",
    "web-app",
    {
      number: 7,
      url: "https://github.com/example/app/pull/7",
      title: "Fix it",
      body: "Body",
      state: "OPEN",
      isDraft: true,
      baseRefName: "main",
      headRefName: "fix-it",
      mergeable: "CONFLICTING",
      mergeStateStatus: "BEHIND",
      reviewDecision: "CHANGES_REQUESTED",
      author: { login: "me" },
      statusCheckRollup: [
        { name: "test", workflowName: "CI", status: "COMPLETED", conclusion: "FAILURE", detailsUrl: "https://github.com/example/app/actions/runs/123/job/9" },
        { name: "lint", workflowName: "CI", status: "IN_PROGRESS", conclusion: null, detailsUrl: "https://github.com/example/app/actions/runs/123/job/8" },
        { context: "deploy", state: "SUCCESS", targetUrl: "https://example.com/d" },
        { name: "docs", status: "COMPLETED", conclusion: "SKIPPED" },
        { name: "approve", workflowName: "CI", status: "COMPLETED", conclusion: "ACTION_REQUIRED", detailsUrl: "https://github.com/example/app/actions/runs/124/job/1" },
        { name: "deploy-prod", status: "WAITING", conclusion: null, detailsUrl: "https://github.com/example/app/actions/runs/125/job/2" },
        { name: "e2e", workflowName: "CI", status: "COMPLETED", conclusion: "CANCELLED", detailsUrl: "https://github.com/example/app/actions/runs/126/job/3" },
        { context: "external-ci", state: "FAILURE", targetUrl: "https://ci.example.com/b/1" },
      ],
      reviews: [
        { author: { login: "sam" }, state: "CHANGES_REQUESTED", body: "Nearly", submittedAt: "2026-12-20T10:00:00Z" },
        { author: { login: "jo" }, state: "PENDING", body: "", submittedAt: "" },
      ],
      comments: [{ author: { login: "me" }, body: "Later", createdAt: "2026-12-20T12:00:00Z", url: "u1" }],
      reviewRequests: [{ login: "jo" }, { name: "core-team" }],
      autoMergeRequest: null,
      additions: 3,
      deletions: 1,
      changedFiles: 2,
    },
    [{ user: { login: "sam" }, body: "Here", created_at: "2026-12-20T11:00:00Z", path: "src/a.ts", line: 4, html_url: "u2" }],
  );
  assert.equal(pr.state, "draft");
  assert.equal(pr.mergeable, "conflicts");
  assert.equal(pr.behind, true);
  assert.equal(pr.review, "changes");
  assert.deepEqual(pr.checks.map((c) => c.state), ["fail", "pending", "pass", "skipped", "blocked", "blocked", "cancelled", "fail"]);
  // Only GitHub Actions jobs have a log Claude can read.
  assert.deepEqual(pr.checks.map((c) => c.actions), [true, true, false, false, true, true, true, false]);
  assert.equal(pr.checks[2].name, "deploy");
  assert.deepEqual(pr.reviews.map((r) => r.author), ["sam"]);
  assert.deepEqual(pr.reviewRequests, ["jo", "core-team"]);
  assert.deepEqual(pr.comments.map((c) => [c.author, c.path, c.line]), [["sam", "src/a.ts", 4], ["me", null, null]]);
  // Failed and cancelled Actions runs are re-run; ones waiting for approval aren't.
  assert.deepEqual(failedRunIds(pr.checks), ["123", "126"]);
});

test("parsePr: merged and closed", () => {
  assert.equal(parsePr("r", "n", { state: "MERGED", isDraft: false }, []).state, "merged");
  assert.equal(parsePr("r", "n", { state: "CLOSED" }, []).state, "closed");
});

test("mergeStateOf: GitHub's verdict on merging", () => {
  assert.equal(mergeStateOf("CLEAN"), "clean");
  assert.equal(mergeStateOf("UNSTABLE"), "unstable");
  assert.equal(mergeStateOf("BLOCKED"), "blocked");
  assert.equal(mergeStateOf("HAS_HOOKS"), "hooks");
  assert.equal(mergeStateOf(undefined), "unknown");
});

test("markRequired: required checks by name (and workflow); unknown leaves them unmarked", () => {
  const checks = parsePr("r", "n", {
    state: "OPEN",
    statusCheckRollup: [
      { name: "test", workflowName: "CI", status: "COMPLETED", conclusion: "FAILURE" },
      { name: "test", workflowName: "Nightly", status: "COMPLETED", conclusion: "FAILURE" },
      { context: "lint", state: "SUCCESS" },
    ],
  }, []).checks;
  const known = markRequired(checks, [{ name: "test", workflow: "CI" }, { name: "lint", workflow: "" }]);
  assert.equal(known.requiredKnown, true);
  assert.deepEqual(known.checks.map((c) => c.required), [true, false, true]);
  const unknown = markRequired(checks, null);
  assert.equal(unknown.requiredKnown, false);
  assert.deepEqual(unknown.checks.map((c) => c.required), [undefined, undefined, undefined]);
});
