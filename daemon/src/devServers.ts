// Dev servers: programs listening on a local port from inside a task's folder, however they
// were started (Claude's background command, a command it ran in a terminal, or you in a
// terminal). Found with macOS's lsof every few seconds while the app is open, and shown in
// the sidebar and the chat's status line.

import { execFile } from "node:child_process";
import { realpathSync } from "node:fs";
import { promisify } from "node:util";
import { sep } from "node:path";
import * as db from "./db.ts";
import { EXTRA_SEPARATOR, isTaskSession, tmux } from "./exec.ts";
import type { DevServer, Task } from "./protocol.ts";

const run = promisify(execFile);
const LSOF = "/usr/sbin/lsof";

/** Programs that listen for their own reasons, not as a dev server. */
const NOT_SERVERS = /^(claude|tmux|ssh|gpg-agent)$/i;

let byTask = new Map<string, DevServer[]>();
/** When each listening process was first seen (by pid), for "up for 12 min". */
const firstSeen = new Map<number, number>();

export function devServers(taskId: string): DevServer[] {
  return byTask.get(taskId) ?? [];
}

/** lsof's -F output: one field per line, "p" starting each process. */
function parseFields(out: string): { pid: number; command: string; names: string[] }[] {
  const procs: { pid: number; command: string; names: string[] }[] = [];
  for (const line of out.split("\n")) {
    const tag = line[0];
    const value = line.slice(1);
    if (tag === "p") procs.push({ pid: Number(value), command: "", names: [] });
    else if (tag === "c" && procs.length) procs[procs.length - 1].command = value;
    else if (tag === "n" && procs.length) procs[procs.length - 1].names.push(value);
  }
  return procs;
}

/** "*:5173", "127.0.0.1:7936", "[::1]:3000" → the port. */
export function portOf(name: string): number | null {
  const m = /:(\d+)$/.exec(name);
  return m ? Number(m[1]) : null;
}

const realpath = (p: string) => {
  try {
    return realpathSync(p);
  } catch {
    return p;
  }
};

/** "Terminal", "Terminal 2"…: the names the app shows on the tabs. */
export function terminalName(task: Task, session: string): string {
  return session === task.tmuxSession ? "Terminal" : `Terminal ${session.slice(task.tmuxSession.length + EXTRA_SEPARATOR.length)}`;
}

let running = false;

/** Looks again; true if what's shown changed. */
export async function refresh(): Promise<boolean> {
  if (running) return false;
  running = true;
  try {
    const tasks = db.listTasks().filter((t) => !t.completedAt);
    const next = new Map<string, DevServer[]>();
    if (tasks.length) {
      const listening = parseFields((await run(LSOF, ["-nP", "-iTCP", "-sTCP:LISTEN", "-Fpcn"], { timeout: 4000 }).catch((e) => ({ stdout: (e as { stdout?: string }).stdout ?? "" }))).stdout)
        .filter((p) => p.pid && !NOT_SERVERS.test(p.command));
      if (listening.length) {
        const pids = listening.map((p) => p.pid);
        // Where each one runs from.
        const cwds = new Map(
          parseFields((await run(LSOF, ["-a", "-d", "cwd", "-Fpn", "-p", pids.join(",")], { timeout: 4000 }).catch((e) => ({ stdout: (e as { stdout?: string }).stdout ?? "" }))).stdout).map((p) => [p.pid, p.names[0] ?? ""]),
        );
        const roots = tasks.map((t) => ({ task: t, root: realpath(t.folderPath) }));
        const parents = await processParents();
        const panes = await panePids();
        for (const p of listening) {
          const cwd = cwds.get(p.pid);
          if (!cwd) continue;
          const owner = roots.find(({ root }) => cwd === root || cwd.startsWith(root + sep));
          if (!owner) continue;
          const ports = [...new Set(p.names.map(portOf).filter((n): n is number => n != null))].sort((a, b) => a - b);
          if (!ports.length) continue;
          // In one of the task's terminals if a terminal's shell is among its parents.
          let session: string | null = null;
          for (let at: number | undefined = p.pid, hops = 0; at && at > 1 && hops < 30; at = parents.get(at), hops++) {
            const s = panes.get(at);
            if (s && isTaskSession(owner.task, s)) {
              session = s;
              break;
            }
          }
          if (!firstSeen.has(p.pid)) firstSeen.set(p.pid, Date.now());
          const list = next.get(owner.task.id) ?? [];
          list.push({
            pid: p.pid,
            ports,
            command: p.command,
            terminal: session ? { session, name: terminalName(owner.task, session) } : null,
            since: new Date(firstSeen.get(p.pid)!).toISOString(),
          });
          next.set(owner.task.id, list);
        }
      }
    }
    for (const list of next.values()) list.sort((a, b) => a.ports[0] - b.ports[0]);
    const alive = new Set([...next.values()].flat().map((d) => d.pid));
    for (const pid of [...firstSeen.keys()]) if (!alive.has(pid)) firstSeen.delete(pid);
    const changed = JSON.stringify([...byTask].sort()) !== JSON.stringify([...next].sort());
    byTask = next;
    return changed;
  } finally {
    running = false;
  }
}

/** Every process's parent (pid → ppid). */
async function processParents(): Promise<Map<number, number>> {
  const { stdout } = await run("/bin/ps", ["-axo", "pid=,ppid="], { timeout: 4000 }).catch(() => ({ stdout: "" }));
  const out = new Map<number, number>();
  for (const line of stdout.split("\n")) {
    const [pid, ppid] = line.trim().split(/\s+/).map(Number);
    if (pid) out.set(pid, ppid);
  }
  return out;
}

/** Each terminal's shell process (pid → its tmux session). */
async function panePids(): Promise<Map<number, string>> {
  const out = new Map<number, string>();
  const list = await tmux("list-panes", "-a", "-F", "#{session_name}\t#{pane_pid}").catch(() => "");
  for (const line of list.split("\n")) {
    const [session, pid] = line.split("\t");
    if (session && pid) out.set(Number(pid), session);
  }
  return out;
}

/**
 * Stops a dev server Claude started in the background (SIGTERM, as Ctrl-C would). One in a
 * terminal is left to the terminal: the app shows it instead.
 */
export function stop(taskId: string, pid: number) {
  const server = devServers(taskId).find((d) => d.pid === pid);
  if (!server) throw new Error("That dev server isn't running any more.");
  if (server.terminal) throw new Error(`It's running in ${server.terminal.name}: stop it there.`);
  process.kill(pid, "SIGTERM");
}
