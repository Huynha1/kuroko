// Markdown files shown in the side panel (a "doc" tab): an Obsidian note from an
// obsidian:// link, or a .md file by its path. Read-only: editing stays in Obsidian.
//
// Only .md files in one of Obsidian's vaults (its own list, in Application Support),
// Kuroko's data folder (task folders) or a repository Kuroko knows are read. Wikilinks
// ([[Note]], [[Folder/Note|alias]], ![[image.png]]) are resolved the way Obsidian does:
// by path from the vault's root, else by file name anywhere in the vault.

import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, extname, isAbsolute, join, relative, resolve } from "node:path";
import { STATE_DIR } from "./protocol.ts";
import { listRepos } from "./db.ts";

const MAX_BYTES = 2 * 1024 * 1024;

export interface Vault {
  name: string;
  path: string;
}

/** The vaults Obsidian knows on this Mac. */
export function vaults(): Vault[] {
  try {
    const file = join(homedir(), "Library", "Application Support", "obsidian", "obsidian.json");
    const data = JSON.parse(readFileSync(file, "utf8")) as { vaults?: Record<string, { path?: string }> };
    return Object.values(data.vaults ?? {})
      .map((v) => v.path)
      .filter((p): p is string => typeof p === "string" && existsSync(p))
      .map((p) => ({ name: basename(p), path: p }));
  } catch {
    return [];
  }
}

const inside = (dir: string, path: string) => {
  const rel = relative(dir, path);
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
};

const real = (p: string) => {
  try {
    return realpathSync(p);
  } catch {
    return p;
  }
};

/** A note's file from what a link says: an obsidian:// URL, a file:// URL, "~/…" or an absolute path. */
export function resolveDoc(input: string): string {
  let s = input.trim();
  const hash = s.indexOf("#");
  if (hash > 0 && !s.startsWith("obsidian:")) s = s.slice(0, hash);
  if (/^obsidian:/i.test(s)) {
    const url = new URL(s);
    const path = url.searchParams.get("path");
    if (path) s = path;
    else {
      const vaultName = url.searchParams.get("vault");
      const file = url.searchParams.get("file");
      const vault = vaults().find((v) => v.name === vaultName) ?? (vaultName ? null : vaults()[0]);
      if (!vault) throw new Error(`Obsidian has no vault called "${vaultName}" on this Mac.`);
      if (!file) throw new Error("That Obsidian link doesn't name a note.");
      s = join(vault.path, file);
    }
  } else if (/^file:/i.test(s)) {
    s = decodeURIComponent(new URL(s).pathname);
  } else {
    try {
      s = decodeURIComponent(s);
    } catch {
      // a stray %: as written
    }
  }
  if (s === "~" || s.startsWith("~/")) s = join(homedir(), s.slice(1));
  if (!isAbsolute(s)) throw new Error("Notes open by their full path.");
  // Obsidian links leave off ".md".
  if (!s.toLowerCase().endsWith(".md") && existsSync(`${s}.md`)) s = `${s}.md`;
  return resolve(s);
}

/** The vault a file is in, if any. */
function vaultOf(path: string): Vault | null {
  const p = real(path);
  return vaults().find((v) => inside(real(v.path), p)) ?? null;
}

function allowed(path: string): boolean {
  const p = real(path);
  const roots = [...vaults().map((v) => v.path), STATE_DIR, ...listRepos().map((r) => r.repoPath)];
  return roots.some((r) => inside(real(r), p));
}

// The vault's files, for wikilinks: kept for 30 s, as a vault can have thousands.
const indexes = new Map<string, { at: number; files: string[] }>();
function filesIn(root: string): string[] {
  const cached = indexes.get(root);
  if (cached && Date.now() - cached.at < 30_000) return cached.files;
  const files: string[] = [];
  const walk = (dir: string, depth: number) => {
    if (depth > 12 || files.length > 50_000) return;
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (e.name.startsWith(".") || e.name === "node_modules") continue;
      const p = join(dir, e.name);
      if (e.isDirectory()) walk(p, depth + 1);
      else files.push(p);
    }
  };
  walk(root, 0);
  indexes.set(root, { at: Date.now(), files });
  return files;
}

/** Where [[target]] points, as Obsidian finds it; null when there's no such file. */
function resolveWikilink(target: string, from: string, root: string): string | null {
  const name = target.split("#")[0].split("^")[0].trim();
  if (!name) return from; // [[#Heading]]: this note
  const withMd = extname(name) ? name : `${name}.md`;
  // A path from the vault's root, or next to this note.
  for (const p of [join(root, withMd), join(dirname(from), withMd)]) if (existsSync(p)) return p;
  // Else the file with that name anywhere in the vault (the one nearest the root).
  const want = basename(withMd).toLowerCase();
  const hits = filesIn(root).filter((f) => basename(f).toLowerCase() === want);
  if (!hits.length) return null;
  const tail = withMd.toLowerCase();
  return hits.find((f) => f.toLowerCase().endsWith(`/${tail}`)) ?? hits.sort((a, b) => a.split("/").length - b.split("/").length)[0];
}

export interface Doc {
  path: string;
  title: string;
  /** The vault it's in: for "Open in Obsidian". */
  vault: string | null;
  content: string;
  mtimeMs: number;
  /** Each [[wikilink]] and ![[embed]] in it: the file it points to, or null. */
  links: Record<string, string | null>;
}

/** Reads a note. With `since`, returns null if it hasn't changed since then (for the live reload). */
export function readDoc(input: string, since?: number): Doc | null {
  const path = resolveDoc(input);
  if (!path.toLowerCase().endsWith(".md")) throw new Error("Only Markdown (.md) files open here.");
  if (!existsSync(path)) throw new Error(`No note at ${path.replace(homedir(), "~")}.`);
  if (!allowed(path)) throw new Error("Only notes in an Obsidian vault, a task's folder or one of your repositories open here.");
  const st = statSync(path);
  if (since !== undefined && st.mtimeMs <= since) return null;
  if (st.size > MAX_BYTES) throw new Error("This note is too big to show here.");
  const content = readFileSync(path, "utf8");
  const vault = vaultOf(path);
  const root = vault?.path ?? dirname(path);
  const links: Record<string, string | null> = {};
  for (const m of content.matchAll(/!?\[\[([^\]|\n]+)(?:\|[^\]\n]*)?\]\]/g)) {
    const target = m[1];
    if (!(target in links)) links[target] = resolveWikilink(target, path, root);
  }
  return { path, title: basename(path, extname(path)), vault: vault?.name ?? null, content, mtimeMs: st.mtimeMs, links };
}
