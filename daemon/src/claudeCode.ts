// Which Claude Code program Kuroko's chats run. The SDK ships its own copy, which only
// changes when Kuroko does; the one you installed (`claude`) updates itself. So Kuroko
// uses yours when it's at least as new as the SDK's (the SDK needs that), else its own.
// Both share ~/.claude: the login, settings and every chat's history.

import { execFile, execFileSync } from "node:child_process";
import { promisify } from "node:util";
import type { ClaudeCodeInfo } from "./protocol.ts";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { basename, delimiter, join } from "node:path";

/** The Claude Code version the SDK ships with ("2.1.332"). */
export const BUNDLED_VERSION: string = (() => {
  try {
    const pkg = JSON.parse(readFileSync(new URL("../node_modules/@anthropic-ai/claude-agent-sdk/package.json", import.meta.url), "utf8"));
    return String(pkg.claudeCodeVersion ?? "0");
  } catch {
    return "0";
  }
})();

// By the program's real path: an update installs a new one, so it's looked up again.
const versions = new Map<string, string | null>();

function versionOf(real: string): string | null {
  let v = versions.get(real);
  if (v !== undefined) return v;
  // The native install keeps each version in a file named for it (…/versions/2.1.337).
  v = /^\d+\.\d+\.\d+$/.test(basename(real)) ? basename(real) : null;
  if (!v) {
    try {
      v = execFileSync(real, ["--version"], { encoding: "utf8", timeout: 5000 }).match(/\d+\.\d+\.\d+/)?.[0] ?? null;
    } catch {
      v = null;
    }
  }
  versions.set(real, v);
  return v;
}

function newer(a: string, b: string): number {
  const [x, y] = [a, b].map((s) => s.split(".").map(Number));
  return x[0] - y[0] || x[1] - y[1] || x[2] - y[2];
}

/** Your installed Claude Code: its path and version, or null with none. */
export function installedClaude(): { path: string; link: string; version: string } | null {
  const dirs = [join(homedir(), ".local", "bin"), ...(process.env.PATH ?? "").split(delimiter), "/opt/homebrew/bin", "/usr/local/bin"];
  for (const dir of dirs) {
    const path = dir && join(dir, "claude");
    if (!path || !existsSync(path)) continue;
    let real: string;
    try {
      real = realpathSync(path);
    } catch {
      continue;
    }
    const version = versionOf(real);
    if (version) return { path: real, link: path, version };
  }
  return null;
}

/**
 * For query()'s options: your Claude Code when it's at least the SDK's version,
 * otherwise nothing (the SDK's own).
 */
export function claudeExecutable(): { pathToClaudeCodeExecutable?: string } {
  const mine = installedClaude();
  return mine && newer(mine.version, BUNDLED_VERSION) >= 0 ? { pathToClaudeCodeExecutable: mine.path } : {};
}

// ── Settings → About ────────────────────────────────────────────────────────

/** The newest Claude Code on npm (asked at most hourly; null offline). */
let latestKnown: { version: string | null; at: number } | null = null;
async function latestVersion(): Promise<string | null> {
  if (latestKnown && Date.now() - latestKnown.at < 60 * 60_000) return latestKnown.version;
  let version: string | null = null;
  try {
    const res = await fetch("https://registry.npmjs.org/@anthropic-ai/claude-code/latest", { signal: AbortSignal.timeout(5000) });
    if (res.ok) version = String(((await res.json()) as { version?: string }).version ?? "") || null;
  } catch {
    version = null;
  }
  // Offline: ask again next time rather than keep the miss for an hour.
  if (version) latestKnown = { version, at: Date.now() };
  return version;
}

/** Which Claude Code chats run, both versions, and the newest out. */
export async function claudeInfo(): Promise<ClaudeCodeInfo> {
  const mine = installedClaude();
  const usingYours = !!mine && newer(mine.version, BUNDLED_VERSION) >= 0;
  return {
    using: usingYours ? "yours" : "bundled",
    yours: mine ? { version: mine.version, path: mine.link } : null,
    bundled: BUNDLED_VERSION,
    latest: await latestVersion(),
  };
}

/** Updates your Claude Code (`claude update`); its last line of output, then the new state. */
export async function updateClaude(): Promise<{ message: string; info: ClaudeCodeInfo }> {
  const mine = installedClaude();
  if (!mine) throw new Error("Claude Code isn't installed on this Mac.");
  let message: string;
  try {
    const { stdout, stderr } = await promisify(execFile)(mine.link, ["update"], { timeout: 180_000, maxBuffer: 4 * 1024 * 1024 });
    message = lastLine(`${stdout}\n${stderr}`) || "Updated.";
  } catch (err) {
    const e = err as { stdout?: string; stderr?: string; message?: string };
    throw new Error(lastLine(`${e.stdout ?? ""}\n${e.stderr ?? ""}`) || e.message || "The update failed.");
  }
  versions.clear(); // an npm install updates in place, at the same path
  return { message, info: await claudeInfo() };
}

function lastLine(text: string): string {
  // eslint-disable-next-line no-control-regex
  const lines = text.replace(/\x1b\[[0-9;]*[a-zA-Z]/g, "").split("\n").map((l) => l.trim()).filter(Boolean);
  return lines[lines.length - 1] ?? "";
}
