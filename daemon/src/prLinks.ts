// Pull requests linked to tasks by hand (the Pull requests page's "Link to a task…"), for the ones
// the branch doesn't tie to a task: opened outside Kuroko, from a branch the task never had, or a
// teammate's you're reviewing in one. A linked pull request shows in that task's Pull request tab
// as its own. Kept in a small JSON file next to the database: pull request URL → task id.

import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { STATE_DIR } from "./protocol.ts";

const FILE = join(STATE_DIR, "pr-links.json");
export const PR_URL_RE = /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)$/;

function load(): Record<string, string> {
  try {
    const v = JSON.parse(readFileSync(FILE, "utf8")) as unknown;
    if (!v || typeof v !== "object") return {};
    return Object.fromEntries(Object.entries(v as Record<string, unknown>).filter(([k, t]) => PR_URL_RE.test(k) && typeof t === "string")) as Record<string, string>;
  } catch {
    return {};
  }
}

let links = load();

/** Every hand-made link: pull request URL → task id. */
export function prLinks(): Record<string, string> {
  return { ...links };
}

/** Links a pull request to a task, or unlinks it (`taskId` null). */
export function linkPr(url: string, taskId: string | null) {
  if (!PR_URL_RE.test(url)) throw new Error("That isn't a GitHub pull request link.");
  const next = { ...links };
  if (taskId) next[url] = taskId;
  else delete next[url];
  links = next;
  writeFileSync(FILE, JSON.stringify(links, null, 2));
  console.log(`[prs] a pull request ${taskId ? "linked to a task" : "unlinked"} (${Object.keys(links).length} linked)`);
}

/** A task's pull requests linked by hand. */
export function linkedPrs(taskId: string): { url: string; repo: string; number: number }[] {
  return Object.entries(links).flatMap(([url, t]) => {
    const m = t === taskId ? PR_URL_RE.exec(url) : null;
    return m ? [{ url, repo: m[1], number: Number(m[2]) }] : [];
  });
}

/** A deleted task's links go with it. */
export function unlinkTask(taskId: string) {
  if (!Object.values(links).includes(taskId)) return;
  links = Object.fromEntries(Object.entries(links).filter(([, t]) => t !== taskId));
  writeFileSync(FILE, JSON.stringify(links, null, 2));
}
