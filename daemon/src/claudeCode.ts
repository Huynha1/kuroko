// Which Claude Code program Kuroko's chats run. The SDK ships its own copy, which only
// changes when Kuroko does; the one you installed (`claude`) updates itself. So Kuroko
// uses yours when it's at least as new as the SDK's (the SDK needs that), else its own.
// Both share ~/.claude: the login, settings and every chat's history.

import { execFileSync } from "node:child_process";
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
export function installedClaude(): { path: string; version: string } | null {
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
    if (version) return { path: real, version };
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
