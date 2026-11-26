// Where Claude Code keeps a session on disk, and reading it back.
//
// Claude Code stores each session as ~/.claude/projects/<folder>/<id>.jsonl,
// where <folder> is the working directory with every character other than a
// letter or digit turned into "-". A task that moves to another project moves
// folder, so its sessions must move too, or `resume` can't find them.

import { existsSync, mkdirSync, renameSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { getSessionMessages, type SessionMessage } from "@anthropic-ai/claude-agent-sdk";

const CLAUDE_DIR = process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), ".claude");

export function sessionFolder(cwd: string): string {
  return join(CLAUDE_DIR, "projects", cwd.replace(/[^a-zA-Z0-9]/g, "-"));
}

/** Moves sessions' files from one working directory's folder to another's (skips any not found). */
export function moveSessions(sessionIds: string[], fromCwd: string, toCwd: string) {
  const from = sessionFolder(fromCwd);
  const to = sessionFolder(toCwd);
  if (from === to) return;
  for (const id of sessionIds) {
    for (const name of [`${id}.jsonl`, id]) {
      const src = join(from, name);
      if (!existsSync(src)) continue;
      mkdirSync(to, { recursive: true });
      try {
        renameSync(src, join(to, name));
      } catch (err) {
        console.error(`[sessions] couldn't move ${src}:`, err);
      }
    }
  }
}

/** The session's messages (main conversation), oldest first. */
export function sessionMessages(sessionId: string, cwd: string): Promise<SessionMessage[]> {
  return getSessionMessages(sessionId, { dir: cwd });
}
