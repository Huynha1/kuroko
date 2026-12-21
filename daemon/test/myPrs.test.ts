import "./harness.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseMyPullRequests } from "../src/myPrs.ts";

const node = (number: number, extra: Record<string, unknown> = {}) => ({
  number,
  url: `https://github.com/example/app/pull/${number}`,
  title: `PR ${number}`,
  isDraft: false,
  state: "OPEN",
  mergedAt: null,
  updatedAt: "2026-12-20T10:00:00Z",
  headRefName: `branch-${number}`,
  repository: { nameWithOwner: "example/app" },
  author: { login: "someone" },
  reviewDecision: null,
  commits: { nodes: [{ commit: { statusCheckRollup: { state: "SUCCESS" } } }] },
  ...extra,
});

test("parseMyPullRequests: groups, each pull request once, review and checks", () => {
  const prs = parseMyPullRequests({
    review: { nodes: [node(1, { reviewDecision: "REVIEW_REQUIRED" })] },
    mine: { nodes: [node(2, { reviewDecision: "CHANGES_REQUESTED", commits: { nodes: [{ commit: { statusCheckRollup: { state: "FAILURE" } } }] } }), node(3, { isDraft: true, commits: { nodes: [] } })] },
    // #1 is also "involved": it stays under review.
    involved: { nodes: [node(1), node(4, { reviewDecision: "APPROVED", commits: { nodes: [{ commit: { statusCheckRollup: { state: "PENDING" } } }] } }), {}] },
    merged: { nodes: [node(5, { state: "MERGED", mergedAt: "2026-12-19T09:00:00Z", reviewDecision: "APPROVED" })] },
  });
  assert.deepEqual(
    prs.map((p) => [p.number, p.group, p.state, p.review, p.checks]),
    [
      [1, "review", "open", "waiting", "pass"],
      [2, "mine", "open", "changes", "fail"],
      [3, "mine", "draft", null, null],
      [4, "involved", "open", "approved", "pending"],
      [5, "merged", "merged", null, null],
    ],
  );
  assert.equal(prs[0].repo, "example/app");
  assert.equal(prs[0].author, "someone");
  assert.equal(prs[4].mergedAt, "2026-12-19T09:00:00Z");
});

test("parseMyPullRequests: missing lists are fine", () => {
  assert.deepEqual(parseMyPullRequests({}), []);
});
