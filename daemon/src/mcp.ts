// Settings → MCP servers: the servers Claude Code is set up with, outside any
// chat. Listing needs a Claude Code process (it reports each server's state):
// one is kept open for a minute after the last request, so the page can watch
// servers go from connecting to connected. Adding and removing go through
// `claude mcp add` / `remove`, so they land in Claude Code's own files and the
// CLI and other apps see the same list.

import { spawn } from "node:child_process";
import { homedir } from "node:os";
import { query, type Query, type SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";
import { claudeExecutable } from "./claudeCode.ts";
import type { McpServer } from "./protocol.ts";

const KEEP_MS = 60_000;

let session: { q: Query; stop: () => void; timer: NodeJS.Timeout; startedAt: number } | null = null;

/** claude.ai connectors and plugin servers are added a few seconds after start, so the list keeps growing for a while. */
const SETTLE_MS = 10_000;

/** Claude Code started from the home folder, for Settings (also used by Settings → Skills). */
export function open(): Query {
  if (session) {
    clearTimeout(session.timer);
    session.timer = setTimeout(close, KEEP_MS);
    return session.q;
  }
  let stop: () => void = () => {};
  const never = new Promise<void>((r) => (stop = r));
  async function* nothing(): AsyncGenerator<SDKUserMessage> {
    await never;
  }
  const q = query({ prompt: nothing(), options: { ...claudeExecutable(), cwd: homedir() } });
  session = { q, stop, timer: setTimeout(close, KEEP_MS), startedAt: Date.now() };
  return q;
}

/** Ends it, so the next request reads Claude Code's files afresh. */
export function close() {
  if (!session) return;
  clearTimeout(session.timer);
  session.stop();
  session.q.close();
  session = null;
}

/** The servers, and whether Claude Code may still be adding some (it started moments ago). */
export async function list(): Promise<{ servers: McpServer[]; settling: boolean }> {
  const q = open();
  const servers = await q.mcpServerStatus();
  retryLogins(q, "settings", servers);
  const settling = !!session && Date.now() - session.startedAt < SETTLE_MS;
  return { settling, servers: servers.map((s) => {
    const c = s.config as { url?: string; command?: string; args?: string[] } | undefined;
    return {
      name: s.name,
      status: s.status,
      error: s.error ?? null,
      scope: s.scope ?? s.source ?? null,
      target: c?.url ?? (c?.command ? [c.command, ...(c.args ?? [])].join(" ") : null),
      tools: s.tools?.length ?? 0,
    };
  }) };
}

/**
 * A login done elsewhere (Claude Code's /mcp in a terminal, or claude.ai for a
 * connector) only reaches a running process when the server reconnects. So
 * servers waiting for a login are retried in the background whenever their
 * state is read, at most every 10 s each; the next read shows them connected.
 */
const lastRetry = new Map<string, number>();
export function retryLogins(q: Query, key: string, servers: { name: string; status: string }[]) {
  const now = Date.now();
  for (const s of servers) {
    if (s.status !== "needs-auth") continue;
    const k = `${key}\n${s.name}`;
    if (now - (lastRetry.get(k) ?? 0) < 10_000) continue;
    lastRetry.set(k, now);
    void q.reconnectMcpServer(s.name).catch(() => {});
  }
}

export async function reconnect(name: string) {
  await open().reconnectMcpServer(name);
}

export interface NewServer {
  name: string;
  transport: "http" | "sse" | "stdio";
  /** URL, or for stdio the command line (split on spaces). */
  target: string;
  /** "Name: value" lines (http / sse). */
  headers: string[];
  /** "KEY=value" lines (stdio). */
  env: string[];
}

export async function add(s: NewServer) {
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(s.name)) throw new Error("Use letters, digits, - and _ for the name.");
  const target = s.target.trim();
  if (!target) throw new Error(s.transport === "stdio" ? "Enter the command to run." : "Enter the server's URL.");
  const args = ["mcp", "add", "--scope", "user", "--transport", s.transport];
  if (s.transport === "stdio") {
    for (const e of s.env.filter((x) => x.trim())) {
      if (!/^[A-Za-z_][A-Za-z0-9_]*=/.test(e.trim())) throw new Error(`Not KEY=value: ${e}`);
      args.push("-e", e.trim());
    }
    args.push(s.name, "--", ...target.split(/\s+/));
  } else {
    if (!/^https?:\/\//.test(target)) throw new Error("The URL should start with https://");
    for (const h of s.headers.filter((x) => x.trim())) {
      if (!/^[^:\s]+:\s*\S/.test(h.trim())) throw new Error(`Not "Name: value": ${h}`);
      args.push("--header", h.trim());
    }
    args.push(s.name, target);
  }
  await claude(args);
  close(); // the next list reads the new configuration
}

export async function remove(name: string, scope: string | null) {
  const args = ["mcp", "remove", name];
  if (scope && ["user", "project", "local"].includes(scope)) args.push("--scope", scope);
  await claude(args);
  close();
}

/**
 * Opens Claude Code's /mcp in Terminal, to log in to a server (OAuth). The SDK
 * can't start a login itself; Settings has no task terminal to use instead.
 */
export async function loginInTerminal() {
  await new Promise<void>((resolve, reject) => {
    const script = 'tell application "Terminal"\nactivate\ndo script "claude /mcp"\nend tell';
    const child = spawn("osascript", ["-e", script]);
    child.on("error", reject);
    child.on("close", (code) => (code === 0 ? resolve() : reject(new Error("Couldn't open Terminal."))));
  });
}

/** Runs the `claude` CLI through a login shell (so it's found on PATH); arguments are passed, never parsed by the shell. */
export function claude(args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.env.SHELL || "/bin/zsh", ["-lc", 'claude "$@"', "claude", ...args], { cwd: homedir() });
    let out = "";
    child.stdout.on("data", (d: Buffer) => (out += d.toString()));
    child.stderr.on("data", (d: Buffer) => (out += d.toString()));
    const timer = setTimeout(() => child.kill("SIGKILL"), 30_000);
    child.on("error", (e) => {
      clearTimeout(timer);
      reject(e);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code === 0) resolve(out);
      else reject(new Error(out.trim().split("\n").slice(-3).join("\n") || `claude exited with ${code}`));
    });
  });
}
