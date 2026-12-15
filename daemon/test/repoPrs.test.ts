// Your pull requests on a repo's page: which show, in what order, and how review and checks read.
import "./harness.ts";
import { before, test } from "node:test";
import assert from "node:assert/strict";

let prs: typeof import("../src/repoPrs.ts");
before(async () => {
  prs = await import("../src/repoPrs.ts");
});

const now = Date.parse("2026-12-14T12:00:00Z");
const base = { url: "https://github.com/example/app/pull/1", title: "T", headRefName: "b", isDraft: false, reviewDecision: null, statusCheckRollup: [], mergedAt: null };

test("open first, newest first; merged this week after; closed and old merged left out", () => {
  const out = prs.parsePullRequests(
    [
      { ...base, number: 1, state: "OPEN" },
      { ...base, number: 5, state: "MERGED", mergedAt: "2026-12-12T00:00:00Z" },
      { ...base, number: 3, state: "MERGED", mergedAt: "2026-11-01T00:00:00Z" },
      { ...base, number: 4, state: "CLOSED" },
      { ...base, number: 2, state: "OPEN", isDraft: true },
    ],
    now,
  );
  assert.deepEqual(out.map((p) => [p.number, p.state]), [[2, "draft"], [1, "open"], [5, "merged"]]);
});

test("review decision", () => {
  const one = (reviewDecision: string | null) => prs.parsePullRequests([{ ...base, number: 1, state: "OPEN", reviewDecision }], now)[0].review;
  assert.equal(one("APPROVED"), "approved");
  assert.equal(one("CHANGES_REQUESTED"), "changes");
  assert.equal(one("REVIEW_REQUIRED"), "waiting");
  assert.equal(one(null), null);
});

test("checks: any failure fails, else anything running is pending, else pass", () => {
  assert.equal(prs.checksOf([]), null);
  assert.equal(prs.checksOf([{ status: "COMPLETED", conclusion: "SUCCESS" }, { state: "SUCCESS" }, { status: "COMPLETED", conclusion: "SKIPPED" }]), "pass");
  assert.equal(prs.checksOf([{ status: "COMPLETED", conclusion: "SUCCESS" }, { status: "IN_PROGRESS", conclusion: null }]), "pending");
  assert.equal(prs.checksOf([{ state: "PENDING" }, { status: "COMPLETED", conclusion: "FAILURE" }]), "fail");
  assert.equal(prs.checksOf([{ state: "ERROR" }]), "fail");
});
