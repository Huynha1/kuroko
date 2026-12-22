// The Pull requests page: your pull requests across every repo on GitHub, not only those Kuroko
// knows. Waiting on your review, yours (open), others' you're involved in, and yours merged this week.
// Six GitHub searches (through `gh`), side by side, read when the page opens or is refreshed; nothing in
// the background. Asked as one query, GitHub could give up on it (HTTP 502) in big orgs; separately each is
// light, one that fails is asked again once, and the others still show.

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

const GROUPS = ["review", "mine", "involved", "merged"] as const;
type Group = (typeof GROUPS)[number];

// The searches, each about you, not your teams: a review asked of you by name (not of a team you're
// in, which in a big org is every pull request touching its code), yours, ones assigned to you, ones
// you've reviewed or commented on, and yours merged this week. GitHub's search can't OR these, so
// "involved" is three searches. (involves:@me was too wide too: it counts mentions of your teams.)
const SEARCHES = [
  { group: "review", first: 30, q: "is:pr is:open user-review-requested:@me archived:false sort:updated-desc" },
  { group: "mine", first: 30, q: "is:pr is:open author:@me archived:false sort:updated-desc" },
  { group: "involved", first: 20, q: "is:pr is:open assignee:@me -author:@me archived:false sort:updated-desc" },
  { group: "involved", first: 20, q: "is:pr is:open reviewed-by:@me -author:@me archived:false sort:updated-desc" },
  { group: "involved", first: 20, q: "is:pr is:open commenter:@me -author:@me archived:false sort:updated-desc" },
  { group: "merged", first: 20, q: "is:pr is:merged author:@me merged:>={since} sort:updated-desc" },
] as const satisfies readonly { group: Group; first: number; q: string }[];
const queryFor = (first: number) => `query($q: String!) { s: search(query: $q, type: ISSUE, first: ${first}) { nodes { ... on PullRequest { ${PR_FIELDS} } } } }`;

/** GitHub was busy or slow (5xx, a timeout, a dropped connection): worth asking again. */
const passing = (e: unknown) => /\b50[234]\b|timed? ?out|timeout|ECONNRESET|EOF|something went wrong/i.test(e instanceof Error ? e.message : String(e));

async function searchOnce(first: number, q: string): Promise<{ nodes?: unknown[] }> {
  const ask = async () => {
    const out = await gh(homedir(), "api", "graphql", "-f", `query=${queryFor(first)}`, "-f", `q=${q}`);
    return (JSON.parse(out) as { data?: { s?: { nodes?: unknown[] } } }).data?.s ?? {};
  };
  try {
    return await ask();
  } catch (e) {
    if (!passing(e)) throw e;
    await new Promise((r) => setTimeout(r, 1500));
    return ask();
  }
}

export async function myPullRequests(): Promise<MyPullRequests> {
  const state = await ghState();
  if (state !== "ready") return { gh: state, prs: [] };
  const since = new Date(Date.now() - MERGED_SHOWN_MS).toISOString().slice(0, 10);
  const results = await Promise.allSettled(SEARCHES.map((x) => searchOnce(x.first, x.q.replace("{since}", since))));
  // Each group's searches as one list (involved's three, most recently updated first).
  const data: Record<string, { nodes?: unknown[] }> = {};
  const missed: Group[] = [];
  results.forEach((r, i) => {
    const g = SEARCHES[i].group;
    if (r.status === "fulfilled") (data[g] ??= { nodes: [] }).nodes!.push(...(r.value.nodes ?? []));
    else if (!missed.includes(g)) missed.push(g);
  });
  if (results.every((r) => r.status === "rejected")) throw (results[0] as PromiseRejectedResult).reason;
  if (data.involved?.nodes) data.involved.nodes.sort((a, b) => String((b as Node).updatedAt ?? "").localeCompare(String((a as Node).updatedAt ?? "")));
  const prs = parseMyPullRequests(data);
  console.log(`[prs] ${prs.length} pull request(s): ${GROUPS.map((g) => `${g} ${prs.filter((p) => p.group === g).length}`).join(", ")}${missed.length ? `; not read: ${missed.join(", ")}` : ""}`);
  return { gh: state, prs, ...(missed.length ? { missed } : {}) };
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
