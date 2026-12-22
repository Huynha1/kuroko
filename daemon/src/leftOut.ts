// Changed files the user has said aren't part of the work (the git bar's "Leave out"): ones a dev
// server or a tool writes by itself, say. Kept per repo, so for every task in it, as the tool will
// write them again there. Only what Kuroko counts and what it asks Claude to commit goes by this:
// git itself isn't told, and deleting a task still checks for every uncommitted file.

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { STATE_DIR } from "./protocol.ts";

const FILE = join(STATE_DIR, "left-out.json");

let byRepo: Record<string, string[]> = (() => {
  try {
    const v = JSON.parse(readFileSync(FILE, "utf8")) as Record<string, unknown>;
    return Object.fromEntries(Object.entries(v).map(([id, list]) => [id, Array.isArray(list) ? list.filter((p): p is string => typeof p === "string") : []]));
  } catch {
    return {};
  }
})();

/** A repo's left-out files, relative to its root. */
export function leftOut(repoId: string): string[] {
  return byRepo[repoId] ?? [];
}

/** Leaves files out, or (`out` false) puts them back. */
export function setLeftOut(repoId: string, paths: string[], out: boolean) {
  for (const p of paths) if (!p || p.startsWith("/") || p.split("/").includes("..")) throw new Error("That isn't a file in the repo.");
  const now = new Set(leftOut(repoId));
  for (const p of paths) if (out) now.add(p);
  else now.delete(p);
  byRepo = { ...byRepo, [repoId]: [...now].sort() };
  if (!now.size) delete byRepo[repoId];
  mkdirSync(STATE_DIR, { recursive: true });
  writeFileSync(FILE, JSON.stringify(byRepo, null, 2));
}

/** For git's path arguments: everything but these files (nothing when there are none). */
export const butNot = (paths: string[]): string[] => (paths.length ? ["--", ":(top)", ...paths.map((p) => `:(top,exclude,literal)${p}`)] : []);
/** For git's path arguments: only these files. */
export const only = (paths: string[]): string[] => ["--", ...paths.map((p) => `:(top,literal)${p}`)];
