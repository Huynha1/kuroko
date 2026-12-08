// Settings → Skills: every skill Claude Code offers outside a project, and where
// each comes from. Claude Code lists them (the same list a chat's /skills shows)
// but doesn't say where they live, so the skill folders are read to match them:
//   yours      ~/.claude/skills/<name>/SKILL.md, ~/.claude/commands/**/<name>.md
//   claude.ai  ~/.claude/skills/synced/<account>/<name>/SKILL.md
//   plugin     <plugin's install folder>/skills/<name>/SKILL.md or commands/<name>.md
//   repo       <repository>/.claude/skills or .claude/commands, for each repo Kuroko has.
//              Claude Code only loads these in a chat inside the repo, so they're read
//              from disk here (the repo's own folder, not the task copies).
// Yours and a repo's can be moved to the Trash (a repo's is then a change to commit);
// a plugin's go with the plugin (uninstalling it); claude.ai's come back on the next
// sync, so they're removed on claude.ai.

import { spawn } from "node:child_process";
import { existsSync, readdirSync, readFileSync, renameSync, statSync } from "node:fs";
import { sep } from "node:path";
import { homedir } from "node:os";
import { basename, join, relative } from "node:path";
import * as settings from "./mcp.ts";
import { listRepos } from "./db.ts";
import type { SkillInfo } from "./protocol.ts";

type Found = Pick<SkillInfo, "source" | "plugin" | "pluginId" | "path">;

const claudeDir = () => join(homedir(), ".claude");

function subdirs(dir: string): string[] {
  try {
    return readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory() || d.isSymbolicLink()).map((d) => d.name);
  } catch {
    return [];
  }
}

/** A front matter field (one line, quoted or not, or a | / > block). */
function field(head: string, key: string): string {
  const m = head.match(new RegExp(`^${key}:[ \\t]*(.*)$`, "m"));
  if (!m) return "";
  let v = m[1].trim();
  if (/^[|>][-+]?$/.test(v)) {
    const rest = head.slice((m.index ?? 0) + m[0].length + 1).split("\n");
    const lines: string[] = [];
    for (const l of rest) {
      if (l.trim() && !/^\s/.test(l)) break;
      lines.push(l.trim());
    }
    return lines.join(" ").trim();
  }
  if (v.startsWith("'") && v.endsWith("'")) v = v.slice(1, -1).replace(/''/g, "'");
  else if (v.startsWith('"') && v.endsWith('"')) v = v.slice(1, -1).replace(/\\"/g, '"');
  return v;
}

/** A skill's or command's file: its front matter, and the text after it. */
function readMd(file: string): { head: string; body: string } {
  try {
    const text = readFileSync(file, "utf8");
    const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/);
    return m ? { head: m[1], body: text.slice(m[0].length) } : { head: "", body: text };
  } catch {
    return { head: "", body: "" };
  }
}

/** The skill's name from its SKILL.md front matter, else its folder's name. */
function skillName(folder: string): string {
  return field(readMd(join(folder, "SKILL.md")).head, "name") || basename(folder);
}

/** Skill folders (with a SKILL.md) directly in `dir`. */
function skillFolders(dir: string): string[] {
  return subdirs(dir)
    .map((d) => join(dir, d))
    .filter((f) => existsSync(join(f, "SKILL.md")));
}

/** Custom commands: .md files in `dir`, a subfolder's as "sub:name". */
function commandFiles(dir: string, prefix = ""): [name: string, path: string][] {
  const out: [string, string][] = [];
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const e of entries) {
    const path = join(dir, e.name);
    if (e.isDirectory()) out.push(...commandFiles(path, `${prefix}${e.name}:`));
    else if (e.name.endsWith(".md")) out.push([`${prefix}${e.name.slice(0, -3)}`, path]);
  }
  return out;
}

/** Every skill and command on disk, by the name Claude Code gives it. */
function onDisk(): Map<string, Found> {
  const found = new Map<string, Found>();
  const put = (name: string, f: Found) => {
    if (!found.has(name)) found.set(name, f);
  };
  const base = claudeDir();

  // Yours first: a name of yours wins over the same name from elsewhere.
  for (const f of skillFolders(join(base, "skills"))) put(skillName(f), { source: "yours", plugin: null, pluginId: null, path: f });
  for (const [name, path] of commandFiles(join(base, "commands"))) put(name, { source: "yours", plugin: null, pluginId: null, path });

  for (const account of subdirs(join(base, "skills", "synced"))) {
    for (const f of skillFolders(join(base, "skills", "synced", account))) put(skillName(f), { source: "claude.ai", plugin: null, pluginId: null, path: f });
  }

  let installed: { plugins?: Record<string, { scope?: string; installPath?: string }[]> } = {};
  try {
    installed = JSON.parse(readFileSync(join(base, "plugins", "installed_plugins.json"), "utf8"));
  } catch {
    /* no plugins */
  }
  for (const [id, installs] of Object.entries(installed.plugins ?? {})) {
    const plugin = id.split("@")[0];
    for (const inst of installs) {
      // Settings runs Claude Code from the home folder, so only plugins installed for every project show.
      if (inst.scope !== "user" || !inst.installPath) continue;
      const pluginId = id;
      for (const f of skillFolders(join(inst.installPath, "skills"))) put(`${plugin}:${skillName(f)}`, { source: "plugin", plugin, pluginId, path: f });
      for (const [name, path] of commandFiles(join(inst.installPath, "commands"))) put(`${plugin}:${name}`, { source: "plugin", plugin, pluginId, path });
    }
  }
  return found;
}

/** Where a listed skill lives. A clashing name can come with a prefix ("anthropic-skills:computer-use"). */
function locate(name: string, disk: Map<string, Found>): Found {
  const exact = disk.get(name);
  if (exact) return exact;
  const short = name.slice(name.lastIndexOf(":") + 1);
  const synced = disk.get(short);
  if (synced?.source === "claude.ai") return synced;
  if (name.includes(":")) return { source: "plugin", plugin: name.split(":")[0], pluginId: null, path: null };
  return { source: "other", plugin: null, pluginId: null, path: null };
}

/** Each repository's own skills and commands, read from disk. */
function repoSkills(): SkillInfo[] {
  const out: SkillInfo[] = [];
  for (const r of listRepos()) {
    const dir = join(r.repoPath, ".claude");
    const add = (name: string, file: string, path: string) => {
      const { head, body } = readMd(file);
      // A command without a description shows its first line, as Claude Code does.
      const description = field(head, "description") || (body.split("\n").find((l) => l.trim())?.trim() ?? "");
      out.push({ name, description, argumentHint: field(head, "argument-hint"), source: "repo", plugin: null, pluginId: null, repoId: r.id, repo: r.name, path });
    };
    for (const f of skillFolders(join(dir, "skills"))) add(skillName(f), join(f, "SKILL.md"), f);
    for (const [name, path] of commandFiles(join(dir, "commands"))) add(name, path, path);
  }
  return out;
}

export async function list(): Promise<SkillInfo[]> {
  const commands = await settings.open().supportedCommands();
  const disk = onDisk();
  return commands
    .filter((c) => !c.builtin && !c.name.startsWith("_") && !/ \(MCP\)$/.test(c.name))
    .map((c) => {
      const where = locate(c.name, disk);
      // Claude Code starts a plugin skill's description with "(plugin) "; the page shows the plugin already.
      const description = where.plugin ? c.description.replace(/^\([^)]*\)\s*/, "") : c.description;
      return { name: c.name, description, argumentHint: c.argumentHint, ...where } as SkillInfo;
    })
    .concat(repoSkills());
}

/**
 * Moves one of your own skills (its folder) or commands (its file) to the Trash,
 * or with `repoId`, one of that repository's.
 */
export async function remove(name: string, repoId: string | null = null) {
  if (repoId) {
    const repo = listRepos().find((r) => r.id === repoId);
    const skill = repoSkills().find((s) => s.repoId === repoId && s.name === name);
    if (!repo || !skill?.path) throw new Error(`${name} isn't one of that repository's skills.`);
    const rel = relative(join(repo.repoPath, ".claude"), skill.path);
    if (rel.startsWith("..") || !/^(skills|commands)\//.test(rel)) throw new Error("That skill isn't in the repository's .claude folder.");
    await toTrash(skill.path);
    return;
  }
  const found = onDisk().get(name);
  if (!found || found.source !== "yours" || !found.path) throw new Error(`${name} isn't one of your skills, so it can't be removed here.`);
  // Only ever something inside ~/.claude/skills or ~/.claude/commands.
  const rel = relative(claudeDir(), found.path);
  if (rel.startsWith("..") || !/^(skills|commands)\//.test(rel) || rel.startsWith("skills/synced/")) throw new Error("That skill isn't in your skills folder.");
  await toTrash(found.path);
  settings.close(); // the next list reads the folders afresh
}

/** A skill's folder or command file, only if it's one of the skills found on disk (never any other path). */
function known(path: string): string {
  const paths = [...[...onDisk().values()].map((f) => f.path), ...repoSkills().map((s) => s.path)];
  if (!paths.includes(path)) throw new Error("That isn't a skill Kuroko knows about.");
  return path;
}

const SKIP = new Set([".git", "node_modules", ".DS_Store", "__pycache__"]);

/** The files in a skill: its folder's, SKILL.md first (a command is just its file). At most 200. */
export function files(path: string): { rel: string; size: number }[] {
  const root = known(path);
  if (statSync(root).isFile()) return [{ rel: basename(root), size: statSync(root).size }];
  const out: { rel: string; size: number }[] = [];
  const walk = (dir: string) => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (out.length >= 200 || SKIP.has(e.name)) continue;
      const full = join(dir, e.name);
      if (e.isDirectory()) walk(full);
      else if (e.isFile()) out.push({ rel: relative(root, full), size: statSync(full).size });
    }
  };
  walk(root);
  return out.sort((a, b) => (a.rel === "SKILL.md" ? -1 : b.rel === "SKILL.md" ? 1 : 0));
}

/** One of a skill's files as text, or null when it's binary or too big to show (over 1 MB). */
export function readFile(path: string, rel: string): string | null {
  const root = known(path);
  const file = statSync(root).isFile() ? root : join(root, rel);
  // Only inside the skill.
  if (file !== root && (relative(root, file).startsWith("..") || !file.startsWith(root + sep))) throw new Error("Not a file of that skill.");
  if (statSync(file).size > 1_000_000) return null;
  const buf = readFileSync(file);
  return buf.includes(0) ? null : buf.toString("utf8");
}

/** Uninstalls a plugin (all its skills, commands and servers), as `claude plugin uninstall` does. */
export async function uninstallPlugin(pluginId: string) {
  if (!/^[\w.-]+@[\w.-]+$/.test(pluginId)) throw new Error("Not a plugin id.");
  await settings.claude(["plugin", "uninstall", pluginId, "--scope", "user"]);
  settings.close();
}

/** macOS's `trash` (Put Back works); before macOS 15, a move into ~/.Trash. */
async function toTrash(path: string) {
  if (existsSync("/usr/bin/trash")) {
    await new Promise<void>((resolve, reject) => {
      const child = spawn("/usr/bin/trash", [path]);
      let err = "";
      child.stderr.on("data", (d: Buffer) => (err += d.toString()));
      child.on("error", reject);
      child.on("close", (code) => (code === 0 ? resolve() : reject(new Error(err.trim() || "Couldn't move it to the Trash."))));
    });
    return;
  }
  const trash = join(homedir(), ".Trash");
  let target = join(trash, basename(path));
  if (existsSync(target)) target = join(trash, `${basename(path)} ${statSync(path).mtimeMs | 0}`);
  renameSync(path, target);
}
