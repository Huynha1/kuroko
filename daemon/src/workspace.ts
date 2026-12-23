// What the side panel shows about a task's folder: the changes in each repo
// (Changes) and the files themselves (Files). Read-only: nothing here writes.

import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import { lstat, open, readdir, readlink, realpath, stat } from "node:fs/promises";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join, relative, sep } from "node:path";
import * as db from "./db.ts";
import { baseRef } from "./tasks.ts";
import { leftOut } from "./leftOut.ts";
import type { DiffFile, FileContent, FileEntry, RepoChanges, Task } from "./protocol.ts";

const run = promisify(execFile);

/** git with room for big diffs (execFile's default buffer is 1 MB). */
async function git(cwd: string, ...args: string[]): Promise<string> {
  const { stdout } = await run("git", ["-C", cwd, ...args], { maxBuffer: 64 * 1024 * 1024 });
  return stdout;
}

const MAX_PATCH = 300_000; // characters per file
const MAX_UNTRACKED = 200; // new files shown per repo
const MAX_NEW_FILE = 100_000; // bytes read of a new file

function requireTask(taskId: string): Task {
  const task = db.getTask(taskId);
  if (!task) throw new Error("Task not found");
  return task;
}

// ── Changes ────────────────────────────────────────────────────────────────

/**
 * Each repo's changes since the task started: everything between the point the
 * worktree branched from its base branch and the files on disk now (commits and
 * uncommitted edits alike), plus new files git doesn't track yet.
 */
export async function changes(taskId: string): Promise<RepoChanges[]> {
  const task = requireTask(taskId);
  return Promise.all(
    task.repos.filter((r) => !r.freed).map((r) => repoChanges(r.repoId, db.getRepo(r.repoId)?.name ?? r.repoId, r.worktreePath, r.baseBranch, relative(task.folderPath, r.worktreePath))),
  );
}

/** One worktree's changes since it branched from `base`. `folder`: the worktree's place in the task's folder. */
export async function repoChanges(repoId: string, name: string, worktree: string, base: string, folder = ""): Promise<RepoChanges> {
  const out: RepoChanges = { repoId, name, base, folder, files: [], error: null };
  try {
    const from = (await git(worktree, "merge-base", "HEAD", await baseRef(worktree, base)).catch(() => "HEAD")).trim() || "HEAD";
    // Whatever the user's git settings: plain a/ and b/ prefixes, and names with accents as they are.
    out.files = parsePatch(await git(worktree, "-c", "core.quotePath=false", "diff", "--no-color", "--no-ext-diff", "--src-prefix=a/", "--dst-prefix=b/", "-M", from));
    const untracked = (await git(worktree, "ls-files", "--others", "--exclude-standard", "-z")).split("\0").filter(Boolean);
    for (const path of untracked.slice(0, MAX_UNTRACKED)) out.files.push(await newFile(worktree, path));
    // Which aren't committed yet, and which of those the user has left out.
    const pending = new Set([...(await git(worktree, "diff", "HEAD", "--name-only", "-z").catch(() => "")).split("\0").filter(Boolean), ...untracked]);
    const skip = new Set(leftOut(repoId));
    for (const f of out.files) if (pending.has(f.path)) Object.assign(f, { uncommitted: true, leftOut: skip.has(f.path) });
    out.files.sort((a, b) => a.path.localeCompare(b.path));
  } catch (err) {
    const stderr = String((err as { stderr?: string }).stderr ?? "").trim().split("\n")[0];
    out.error = stderr ? `Couldn't read its changes: ${stderr.replace(/^fatal: /, "")}` : "Couldn't read its changes.";
  }
  return out;
}

/** Splits a unified diff into files, with their status and line counts. */
function parsePatch(patch: string): DiffFile[] {
  const files: DiffFile[] = [];
  for (const chunk of patch.split(/^(?=diff --git )/m)) {
    if (!chunk.startsWith("diff --git ")) continue;
    const head = chunk.slice(0, chunk.indexOf("\n") === -1 ? chunk.length : chunk.indexOf("\n"));
    const m = /^diff --git a\/(.*) b\/(.*)$/.exec(head);
    let path = m?.[2] ?? head;
    let oldPath: string | null = null;
    let status: DiffFile["status"] = "modified";
    if (/^new file mode/m.test(chunk)) status = "added";
    else if (/^deleted file mode/m.test(chunk)) status = "deleted";
    const from = /^rename from (.*)$/m.exec(chunk);
    const to = /^rename to (.*)$/m.exec(chunk);
    if (from && to) {
      status = "renamed";
      oldPath = from[1];
      path = to[1];
    }
    const binary = /^Binary files /m.test(chunk);
    let additions = 0;
    let deletions = 0;
    const hunks = chunk.indexOf("\n@@");
    const body = hunks === -1 ? "" : chunk.slice(hunks + 1);
    for (const line of body.split("\n")) {
      if (line.startsWith("+")) additions++;
      else if (line.startsWith("-")) deletions++;
    }
    const truncated = body.length > MAX_PATCH;
    files.push({ path, oldPath, status, additions, deletions, binary, truncated, patch: truncated ? body.slice(0, MAX_PATCH) : body });
  }
  return files;
}

/** A file git doesn't track yet, shown as all added lines. */
async function newFile(root: string, path: string): Promise<DiffFile> {
  const file: DiffFile = { path, oldPath: null, status: "untracked", additions: 0, deletions: 0, binary: false, truncated: false, patch: "" };
  try {
    // A link is shown as where it points, never what's there (it may be outside the repo).
    const info = await lstat(join(root, path));
    if (info.isSymbolicLink()) {
      file.additions = 1;
      file.patch = `@@ -0,0 +1,1 @@\n+→ ${await readlink(join(root, path))}`;
      return file;
    }
    const { text, binary, truncated } = await readStart(join(root, path), MAX_NEW_FILE);
    if (binary || text === null) return { ...file, binary: true };
    const lines = text.endsWith("\n") ? text.slice(0, -1).split("\n") : text.split("\n");
    file.additions = lines.length;
    file.truncated = truncated;
    file.patch = `@@ -0,0 +1,${lines.length} @@\n` + lines.map((l) => "+" + l).join("\n");
  } catch {
    // unreadable (e.g. a broken link): listed without content
  }
  return file;
}

/** The start of a file, and whether it's binary (a NUL byte early on). */
async function readStart(path: string, limit: number): Promise<{ text: string | null; binary: boolean; truncated: boolean; size: number }> {
  const handle = await open(path, "r");
  try {
    const { size } = await handle.stat();
    const length = Math.min(size, limit);
    const buf = Buffer.alloc(length);
    await handle.read(buf, 0, length, 0);
    const binary = looksBinary(buf.subarray(0, 8000));
    return { text: binary ? null : buf.toString("utf8"), binary, truncated: size > limit, size };
  } finally {
    await handle.close();
  }
}

/** A NUL byte, or bytes that aren't UTF-8 (allowing a character cut off at the end). */
function looksBinary(start: Buffer): boolean {
  if (start.includes(0)) return true;
  const strict = new TextDecoder("utf-8", { fatal: true });
  for (let cut = 0; cut <= 3 && cut < start.length; cut++) {
    try {
      strict.decode(start.subarray(0, start.length - cut));
      return false;
    } catch {
      // try again without a possibly cut-off last character
    }
  }
  return start.length > 0;
}

// ── Files ──────────────────────────────────────────────────────────────────

const HIDDEN = new Set([".git", ".DS_Store"]);
const MAX_ENTRIES = 2000;
const MAX_FILE = 1_000_000;

/** A path inside `root`, refusing anything that resolves outside it (`..`, links). */
async function inside(root: string, rel: string): Promise<string> {
  const full = await realpath(join(root, rel || "."));
  if (full !== root && !full.startsWith(root + sep)) throw new Error("That's outside the task's folder.");
  return full;
}

/** One folder of the task's folder: folders first, then files, A–Z. */
export async function list(taskId: string, rel: string): Promise<FileEntry[]> {
  return listIn(requireTask(taskId).folderPath, rel);
}

export async function listIn(folder: string, rel: string): Promise<FileEntry[]> {
  const root = await realpath(folder);
  const dir = await inside(root, rel);
  const entries = (await readdir(dir, { withFileTypes: true })).filter((e) => !HIDDEN.has(e.name));
  const out: FileEntry[] = [];
  for (const e of entries.slice(0, MAX_ENTRIES)) {
    let isDir = e.isDirectory();
    if (e.isSymbolicLink()) isDir = await stat(join(dir, e.name)).then((st) => st.isDirectory()).catch(() => false);
    out.push({ name: e.name, path: relative(root, join(dir, e.name)), dir: isDir });
  }
  return out.sort((a, b) => (a.dir === b.dir ? a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" }) : a.dir ? -1 : 1));
}

/** A file's text (up to 1 MB), or that it's binary. */
export async function read(taskId: string, rel: string): Promise<FileContent> {
  return readIn(requireTask(taskId).folderPath, rel);
}

export async function readIn(folder: string, rel: string): Promise<FileContent> {
  const full = await inside(await realpath(folder), rel);
  if ((await stat(full)).isDirectory()) throw new Error("That's a folder.");
  const { text, binary, truncated, size } = await readStart(full, MAX_FILE);
  return { path: rel, text, binary, truncated, size };
}

/**
 * A file a chat linked or named (`app/src/App.tsx`, `~/notes/x.txt`, `/Users/…/y.ts`), for its
 * own side panel tab. A relative path is looked for in the task's folder, then in each of its
 * repo copies, then in those repos' own checkouts. `path` in the result is where it was found.
 */
export async function readLinked(taskId: string, linked: string): Promise<FileContent> {
  const task = requireTask(taskId);
  const raw = linked.trim();
  const candidates: string[] = [];
  if (raw.startsWith("~/")) candidates.push(join(homedir(), raw.slice(2)));
  else if (isAbsolute(raw)) candidates.push(raw);
  else {
    const rel = raw.replace(/^\.\//, "");
    candidates.push(join(task.folderPath, rel));
    for (const tr of task.repos) candidates.push(join(tr.worktreePath, rel));
    for (const tr of task.repos) {
      const repo = db.getRepo(tr.repoId);
      if (repo) candidates.push(join(repo.repoPath, rel));
    }
  }
  for (const full of candidates) {
    let info;
    try {
      info = await stat(full);
    } catch {
      continue;
    }
    if (info.isDirectory()) continue;
    const { text, binary, truncated, size } = await readStart(full, MAX_FILE);
    return { path: full, text, binary, truncated, size };
  }
  throw new Error(`Couldn't find ${raw}${isAbsolute(raw) || raw.startsWith("~/") ? "" : " in the task's folder or its repos"}.`);
}

// ── Open in VS Code ────────────────────────────────────────────────────────

/**
 * Opens a file (at a line) or folder of the task's folder, or a repo, in VS
 * Code: its `code` command through a login shell (so it's found on PATH), else
 * the app itself. Only paths inside the task's folder or a known repo.
 */
export async function openInEditor(target: { taskId: string; path: string; line?: number } | { repoId: string }) {
  let full: string;
  if ("repoId" in target) {
    const repo = db.getRepo(target.repoId);
    if (!repo) throw new Error("Repo not found");
    full = repo.repoPath;
  } else {
    full = await inside(await realpath(requireTask(target.taskId).folderPath), target.path);
  }
  const line = "line" in target && target.line && target.line > 0 ? Math.floor(target.line) : null;
  const viaCode = await new Promise<boolean>((resolve) => {
    const args = line ? ["-g", `${full}:${line}`] : [full];
    const child = spawn(process.env.SHELL || "/bin/zsh", ["-lc", 'command -v code >/dev/null && code "$@"', "code", ...args], { stdio: "ignore" });
    child.on("error", () => resolve(false));
    child.on("close", (code) => resolve(code === 0));
  });
  if (viaCode) return;
  // The `code` command inside the app (PATH doesn't have it until VS Code's "Install 'code' command").
  const bundled = ["/Applications", join(homedir(), "Applications")]
    .map((dir) => join(dir, "Visual Studio Code.app/Contents/Resources/app/bin/code"))
    .find((p) => existsSync(p));
  if (bundled) {
    const ok = await new Promise<boolean>((resolve) => {
      const child = spawn(bundled, line ? ["-g", `${full}:${line}`] : [full], { stdio: "ignore" });
      child.on("error", () => resolve(false));
      child.on("close", (code) => resolve(code === 0));
    });
    if (ok) return;
  }
  // No `code` on PATH (VS Code's "Install 'code' command" not run): the app opens it, without the line.
  await new Promise<void>((resolve, reject) => {
    const child = spawn("open", ["-a", "Visual Studio Code", full], { stdio: "ignore" });
    child.on("error", () => reject(new Error("Couldn't find VS Code.")));
    child.on("close", (code) => (code === 0 ? resolve() : reject(new Error("Couldn't find VS Code. Install it, or run “Shell Command: Install 'code' command” in it."))));
  });
}
