// Each open task's repos as git sees them: what they've changed (files, lines
// added and removed), the branch each is on now, and their pull requests. Read
// by the task's workspace, shown in its chats' status lines.

import { useSyncExternalStore } from "react";
import type { PullRequest, ShipStatus } from "@/types";

export interface TaskChanges {
  /** Everything the task's branches change compared with their base (for the details). */
  files: number;
  additions: number;
  deletions: number;
  /** Not committed yet: files, and lines added and removed. */
  uncommittedFiles: number;
  uncommittedAdditions: number;
  uncommittedDeletions: number;
  /** Commits not pushed anywhere yet. */
  unpushed: number;
  /** Commits the base branch has that the task's branch doesn't (the most of any repo), and that base. */
  behind: number;
  base: string;
  /** Per repo, for the figure's details. */
  repos: { name: string; files: number; additions: number; deletions: number; uncommitted: number; unpushed: number; behind: number; base: string }[];
}

export interface TaskGit {
  changes: TaskChanges | null;
  /**
   * Per repo: the GitHub branch the work is on (its upstream once pushed), or else the one it
   * started from (where a push to main would go); and the local branch, for the details.
   */
  branches: { repo: string; remote: string; pushed: boolean; local: string | null; url: string | null }[];
  /** Pull requests to show: each repo's current branch's (any state), and other open ones. */
  prs: { repo: string; pr: PullRequest; current: boolean }[];
  /** Several repos: figures name theirs. */
  multiRepo: boolean;
  /** Changed files the user left out: Claude's told to keep them out of commits. */
  leftOut: string[];
  /** GitHub has been asked about pull requests (before that, none is assumed missing). */
  prsKnown: boolean;
}

const byTask = new Map<string, TaskChanges | null>();
const gitByTask = new Map<string, TaskGit>();
const listeners = new Set<() => void>();

/** Called with each fresh read of the task's repos (null: none, or not read yet). */
export function setTaskChanges(taskId: string, status: ShipStatus | null, prsKnown = true) {
  const repos = (status?.repos ?? [])
    // A repo the task has worked in (it has the task's branch) stays, even once everything is
    // pushed straight to main and nothing differs any more: that's "all pushed", not nothing.
    .filter((r) => r.files > 0 || r.uncommitted > 0 || r.unpushed > 0 || !!r.branch)
    .map((r) => ({ name: r.name, files: r.files, additions: r.additions, deletions: r.deletions, uncommitted: r.uncommitted, unpushed: r.unpushed, behind: r.branch ? r.behind : 0, base: r.base }));
  const src = (status?.repos ?? []).filter((r) => repos.some((x) => x.name === r.name));
  const sum = (f: (r: (typeof src)[number]) => number) => src.reduce((n, r) => n + f(r), 0);
  const mostBehind = repos.reduce((m, r) => (r.behind > m.behind ? r : m), { behind: 0, base: "main" });
  const next: TaskChanges | null = repos.length
    ? {
        files: sum((r) => r.files),
        additions: sum((r) => r.additions),
        deletions: sum((r) => r.deletions),
        uncommittedFiles: sum((r) => r.uncommitted),
        uncommittedAdditions: sum((r) => r.uncommittedAdditions),
        uncommittedDeletions: sum((r) => r.uncommittedDeletions),
        unpushed: sum((r) => r.unpushed),
        behind: mostBehind.behind,
        base: mostBehind.base,
        repos,
      }
    : null;
  const all = status?.repos ?? [];
  const git: TaskGit = {
    changes: next,
    // Repos with work in them (all of them if none has any yet).
    branches: (all.some(active) ? all.filter(active) : all).map((r) => {
      const remote = r.upstream ?? `origin/${r.base}`;
      // Where clicking it goes: the branch's pull request, else the branch on GitHub.
      const web = githubUrl(r.remote);
      const name = remote.replace(/^[^/]+\//, "");
      const url = (r.upstream && r.pr?.url) || (web ? `${web}/tree/${name.split("/").map(encodeURIComponent).join("/")}` : null);
      return { repo: r.name, remote, pushed: !!r.upstream, local: r.branch, url };
    }),
    prs: all.flatMap((r) => [
      ...(r.pr ? [{ repo: r.name, pr: r.pr, current: true }] : []),
      ...r.prs
        .filter((p) => p.url !== r.pr?.url && (p.state === "open" || p.state === "draft"))
        .map((pr) => ({ repo: r.name, pr, current: false })),
    ]),
    multiRepo: all.length > 1,
    leftOut: all.flatMap((r) => (r.leftOut ?? []).map((f) => (all.length > 1 ? `${r.name}/${f}` : f))),
    // GitHub didn't answer for a repo whose pull request isn't known: none is assumed missing.
    prsKnown: prsKnown && !all.some((r) => r.prUnknown && !r.pr),
  };
  if (JSON.stringify(gitByTask.get(taskId) ?? null) === JSON.stringify(git)) return;
  byTask.set(taskId, next);
  gitByTask.set(taskId, git);
  listeners.forEach((l) => l());
}

/** A GitHub remote's web address ("git@github.com:o/r.git" → "https://github.com/o/r"); null for other hosts. */
export function githubUrl(remote: string | null): string | null {
  if (!remote) return null;
  const m = /github\.com[:/]([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/.exec(remote.trim());
  return m ? `https://github.com/${m[1]}/${m[2]}` : null;
}

const active = (r: ShipStatus["repos"][number]) => r.files > 0 || r.uncommitted > 0 || r.unpushed > 0 || !!r.upstream;

const NO_GIT: TaskGit = { changes: null, branches: [], prs: [], multiRepo: false, leftOut: [], prsKnown: false };

export function useTaskGit(taskId: string): TaskGit {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => gitByTask.get(taskId) ?? NO_GIT,
  );
}

export function useTaskChanges(taskId: string): TaskChanges | null {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => byTask.get(taskId) ?? null,
  );
}
