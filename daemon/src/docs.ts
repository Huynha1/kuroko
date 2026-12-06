// Markdown files shown in the side panel (a "doc" tab): an Obsidian note from an
// obsidian:// link, or a .md file by its path. Read-only: editing stays in Obsidian.
//
// Only .md files in the vault linked in Settings → Obsidian, Kuroko's data folder (task
// folders) or a repository Kuroko knows are read. Obsidian's own list of vaults (in
// Application Support) is how Settings finds the vault to offer, and how obsidian://
// links that name a vault are understood. Wikilinks
// ([[Note]], [[Folder/Note|alias]], ![[image.png]]) are resolved the way Obsidian does:
// by path from the vault's root, else by file name anywhere in the vault.

import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, extname, isAbsolute, join, relative, resolve } from "node:path";
import { STATE_DIR } from "./protocol.ts";
import { listRepos } from "./db.ts";
import { getSettings, updateSettings } from "./settings.ts";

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

/** What readDoc says for a vault note while no vault is linked: the app shows the link prompt for it. */
export const NOT_LINKED = "Link your Obsidian vault to open its notes here.";

const expand = (p: string) => (p === "~" || p.startsWith("~/") ? join(homedir(), p.slice(1)) : p);

/** The vault linked in Settings → Obsidian (null: none, or its folder is gone). */
export function linkedVault(): Vault | null {
  const p = getSettings().obsidianVault;
  if (!p) return null;
  const path = expand(p);
  return existsSync(path) ? { name: basename(path), path } : null;
}

/** For Settings and the side panel: the linked vault, and the ones Obsidian knows (to offer). */
export function vaultsInfo(): { linked: Vault | null; missing: string | null; detected: Vault[] } {
  const linked = linkedVault();
  const set = getSettings().obsidianVault;
  return { linked, missing: !linked && set ? set : null, detected: vaults() };
}

export function linkVault(input: string) {
  const path = resolve(expand(input.trim()));
  if (!existsSync(path) || !statSync(path).isDirectory()) throw new Error("That folder doesn't exist.");
  updateSettings({ obsidianVault: path });
  indexes.delete(path);
  return vaultsInfo();
}

export function unlinkVault() {
  updateSettings({ obsidianVault: null });
  return vaultsInfo();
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
      const linked = linkedVault();
      const known = [...(linked ? [linked] : []), ...vaults()];
      const vault = known.find((v) => v.name === vaultName) ?? (vaultName ? null : (linked ?? known[0]));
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

/** The vault a file is in, if any (the linked one, else one Obsidian knows). */
function vaultOf(path: string): Vault | null {
  const p = real(path);
  const linked = linkedVault();
  return [...(linked ? [linked] : []), ...vaults()].find((v) => inside(real(v.path), p)) ?? null;
}

function allowed(path: string): boolean {
  const p = real(path);
  const linked = linkedVault();
  const roots = [...(linked ? [linked.path] : []), STATE_DIR, ...listRepos().map((r) => r.repoPath)];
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
  /** The vault's folder, for the note's folders above it (null outside a vault). */
  vaultPath: string | null;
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
  if (!allowed(path)) {
    const linked = linkedVault();
    const vault = vaultOf(path);
    // A vault note (or an obsidian:// link) before any vault is linked: the app offers to link one.
    if (!linked && (vault || /^obsidian:/i.test(input.trim()))) throw new Error(NOT_LINKED);
    if (linked && vault) throw new Error(`This note is in the ${vault.name} vault; the one linked in Settings → Obsidian is ${linked.name}.`);
    throw new Error("Only notes in your linked Obsidian vault, a task's folder or one of your repositories open here.");
  }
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
  return { path, title: basename(path, extname(path)), vault: vault?.name ?? null, vaultPath: vault?.path ?? null, content, mtimeMs: st.mtimeMs, links };
}

export interface VaultEntry {
  name: string;
  path: string;
  kind: "folder" | "note";
}

function requireVault(): Vault {
  const v = linkedVault();
  if (!v) throw new Error(NOT_LINKED);
  return v;
}

/** One folder of the linked vault (its root by default): subfolders first, then notes. */
export function listVault(dir?: string): { vault: Vault; dir: string; entries: VaultEntry[] } {
  const vault = requireVault();
  const d = dir ? resolve(expand(dir)) : vault.path;
  if (!inside(real(vault.path), real(d))) throw new Error("That folder isn't in your vault.");
  const entries: VaultEntry[] = [];
  for (const e of readdirSync(d, { withFileTypes: true })) {
    if (e.name.startsWith(".")) continue;
    const path = join(d, e.name);
    if (e.isDirectory()) entries.push({ name: e.name, path, kind: "folder" });
    else if (e.isFile() && e.name.toLowerCase().endsWith(".md")) entries.push({ name: e.name.slice(0, -3), path, kind: "note" });
  }
  const order = (e: VaultEntry) => (e.kind === "folder" ? 0 : 1);
  entries.sort((a, b) => order(a) - order(b) || a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" }));
  return { vault, dir: d, entries };
}

/** Notes in the linked vault whose name has every word searched for: names starting with it first. */
export function searchVault(query: string): { name: string; path: string; folder: string }[] {
  const vault = requireVault();
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const first = words.join(" ");
  return filesIn(vault.path)
    .filter((f) => f.toLowerCase().endsWith(".md"))
    .map((f) => ({ name: basename(f, extname(f)), path: f, folder: relative(vault.path, dirname(f)) }))
    .filter((n) => words.every((w) => n.name.toLowerCase().includes(w)))
    .sort((a, b) => Number(!a.name.toLowerCase().startsWith(first)) - Number(!b.name.toLowerCase().startsWith(first)) || a.name.length - b.name.length)
    .slice(0, 50);
}
