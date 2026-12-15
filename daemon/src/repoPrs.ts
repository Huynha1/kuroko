// Your pull requests in a repo, for its page: each one's review and checks, so it says what's
// waiting on you or on others. Open ones, and ones merged in the last week; closed ones are left out.
// Read with `gh` when the page opens (nothing in the background).

import * as db from "./db.ts";
import { gh, ghState } from "./ship.ts";
import type { RepoPullRequest, RepoPullRequests } from "./protocol.ts";

/** How long a merged pull request stays on the page. */
export const MERGED_SHOWN_MS = 7 * 24 * 60 * 60_000;

const FIELDS = "number,url,title,headRefName,state,isDraft,reviewDecision,statusCheckRollup,mergedAt";

export async function repoPullRequests(repoId: string): Promise<RepoPullRequests> {
  const repo = db.getRepo(repoId);
  if (!repo) throw new Error("Repo not found");
  const state = await ghState();
  if (state !== "ready") return { gh: state, prs: [] };
  try {
    const out = await gh(repo.repoPath, "pr", "list", "--author", "@me", "--state", "all", "--limit", "40", "--json", FIELDS);
    return { gh: state, prs: parsePullRequests(JSON.parse(out), Date.now()) };
  } catch {
    return { gh: state, prs: [] }; // not on GitHub, offline, …: nothing to show
  }
}

type Check = { status?: string; conclusion?: string | null; state?: string };
type Raw = {
  number: number;
  url: string;
  title: string;
  headRefName: string;
  state: string;
  isDraft?: boolean;
  reviewDecision?: string | null;
  statusCheckRollup?: Check[] | null;
  mergedAt?: string | null;
};

/** gh's list, as the page shows it: open first (newest first), then merged this week. */
export function parsePullRequests(list: Raw[], now: number): RepoPullRequest[] {
  const prs: RepoPullRequest[] = [];
  for (const p of list) {
    const merged = p.state === "MERGED";
    if (!merged && p.state !== "OPEN") continue;
    if (merged && (!p.mergedAt || now - Date.parse(p.mergedAt) > MERGED_SHOWN_MS)) continue;
    prs.push({
      number: p.number,
      url: p.url,
      title: p.title,
      branch: p.headRefName,
      state: merged ? "merged" : p.isDraft ? "draft" : "open",
      review: merged ? null : p.reviewDecision === "APPROVED" ? "approved" : p.reviewDecision === "CHANGES_REQUESTED" ? "changes" : p.reviewDecision === "REVIEW_REQUIRED" ? "waiting" : null,
      checks: merged ? null : checksOf(p.statusCheckRollup ?? []),
      mergedAt: merged ? (p.mergedAt ?? null) : null,
    });
  }
  const rank = (p: RepoPullRequest) => (p.state === "merged" ? 1 : 0);
  return prs.sort((a, b) => rank(a) - rank(b) || b.number - a.number);
}

/** Any failed check: failing. Else any still running: pending. Else passing (null with none). */
export function checksOf(checks: Check[]): RepoPullRequest["checks"] {
  if (checks.length === 0) return null;
  let pending = false;
  for (const c of checks) {
    // A commit status (state) or a check run (status, then conclusion).
    const s = (c.state ?? (c.status === "COMPLETED" ? c.conclusion : "PENDING") ?? "").toUpperCase();
    if (["FAILURE", "ERROR", "TIMED_OUT", "CANCELLED", "ACTION_REQUIRED", "STARTUP_FAILURE"].includes(s)) return "fail";
    if (["PENDING", "EXPECTED", "QUEUED", "IN_PROGRESS", "WAITING", ""].includes(s)) pending = true;
  }
  return pending ? "pending" : "pass";
}
