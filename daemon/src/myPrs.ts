// The Pull requests page: your pull requests across every repo on GitHub, not only those Kuroko
// knows. Waiting on your review, yours (open), others' you're involved in, and yours merged this week.
// One GitHub search (through `gh`), read when the page opens or is refreshed; nothing in the background.

import { homedir } from "node:os";
import { gh, ghState } from "./ship.ts";
import type { MyPullRequest, MyPullRequests } from "./protocol.ts";
import { MERGED_SHOWN_MS } from "./repoPrs.ts";

const PR_FIELDS = `
  number url title isDraft state mergedAt updatedAt headRefName
  repository { nameWithOwner }
  author { login }
  reviewDecision
  commits(last: 1) { nodes { commit { statusCheckRollup { state } } } }
`;

const QUERY = `
query($review: String!, $mine: String!, $involved: String!, $merged: String!) {
  review: search(query: $review, type: ISSUE, first: 50) { nodes { ... on PullRequest { ${PR_FIELDS} } } }
  mine: search(query: $mine, type: ISSUE, first: 50) { nodes { ... on PullRequest { ${PR_FIELDS} } } }
  involved: search(query: $involved, type: ISSUE, first: 50) { nodes { ... on PullRequest { ${PR_FIELDS} } } }
  merged: search(query: $merged, type: ISSUE, first: 30) { nodes { ... on PullRequest { ${PR_FIELDS} } } }
}`;

export async function myPullRequests(): Promise<MyPullRequests> {
  const state = await ghState();
  if (state !== "ready") return { gh: state, prs: [] };
  const since = new Date(Date.now() - MERGED_SHOWN_MS).toISOString().slice(0, 10);
  const out = await gh(
    homedir(),
    "api",
    "graphql",
    "-f",
    `query=${QUERY}`,
    "-f",
    "review=is:pr is:open review-requested:@me archived:false sort:updated-desc",
    "-f",
    "mine=is:pr is:open author:@me archived:false sort:updated-desc",
    "-f",
    "involved=is:pr is:open involves:@me -author:@me archived:false sort:updated-desc",
    "-f",
    `merged=is:pr is:merged author:@me merged:>=${since} sort:updated-desc`,
  );
  const data = (JSON.parse(out) as { data?: Record<string, { nodes?: unknown[] }> }).data ?? {};
  const prs = parseMyPullRequests(data);
  console.log(`[prs] ${prs.length} pull request(s): ${(["review", "mine", "involved", "merged"] as const).map((g) => `${g} ${prs.filter((p) => p.group === g).length}`).join(", ")}`);
  return { gh: state, prs };
}

type Node = {
  number?: number;
  url?: string;
  title?: string;
  isDraft?: boolean;
  state?: string;
  mergedAt?: string | null;
  updatedAt?: string;
  headRefName?: string;
  repository?: { nameWithOwner?: string };
  author?: { login?: string } | null;
  reviewDecision?: string | null;
  commits?: { nodes?: { commit?: { statusCheckRollup?: { state?: string } | null } }[] };
};

/** The search's four lists as one, each pull request once: waiting on you, yours, involved, merged. */
export function parseMyPullRequests(data: Record<string, { nodes?: unknown[] } | undefined>): MyPullRequest[] {
  const seen = new Set<string>();
  const prs: MyPullRequest[] = [];
  for (const group of ["review", "mine", "involved", "merged"] as const) {
    for (const raw of data[group]?.nodes ?? []) {
      const n = raw as Node;
      if (!n.url || typeof n.number !== "number" || seen.has(n.url)) continue;
      seen.add(n.url);
      const merged = n.state === "MERGED";
      const rollup = n.commits?.nodes?.[0]?.commit?.statusCheckRollup?.state ?? null;
      prs.push({
        number: n.number,
        url: n.url,
        title: n.title ?? "",
        branch: n.headRefName ?? "",
        state: merged ? "merged" : n.isDraft ? "draft" : "open",
        review: merged ? null : n.reviewDecision === "APPROVED" ? "approved" : n.reviewDecision === "CHANGES_REQUESTED" ? "changes" : n.reviewDecision === "REVIEW_REQUIRED" ? "waiting" : null,
        checks: merged || !rollup ? null : rollup === "SUCCESS" ? "pass" : rollup === "FAILURE" || rollup === "ERROR" ? "fail" : "pending",
        mergedAt: merged ? (n.mergedAt ?? null) : null,
        repo: n.repository?.nameWithOwner ?? "",
        author: n.author?.login ?? "",
        updatedAt: n.updatedAt ?? "",
        group,
      });
    }
  }
  return prs;
}
