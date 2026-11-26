// Agent daemon: the long-lived background process that owns task state
// (SQLite), worktrees and tmux sessions, and later the Claude agent sessions,
// so everything keeps running when the app window closes or reloads.
//
// Phase 2: repos + multi-repo tasks (worktree per repo + tmux), SQLite, state events.
// Phase 4: one long-lived SDK query() per task, canUseTool → approval events,
//          token-usage tracking.

import { createServer, createConnection, type Socket } from "node:net";
import { mkdirSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { createInterface } from "node:readline";
import { PID_PATH, PROTOCOL_VERSION, SOCKET_PATH, STATE_DIR, type Event, type Request, type Response, type Snapshot } from "./protocol.ts";

const startedAt = new Date();
const clients = new Set<Socket>();

mkdirSync(STATE_DIR, { recursive: true });
await ensureSingleInstance();

// Imported after the single-instance check so a second daemon never opens the DB.
const db = await import("./db.ts");
const tasks = await import("./tasks.ts");
const { tmuxAttachCommand, errorMessage } = await import("./exec.ts");

await tasks.reconcile();

const server = createServer((socket) => {
  clients.add(socket);
  socket.on("close", () => clients.delete(socket));
  socket.on("error", () => clients.delete(socket));
  send(socket, { event: "hello", protocolVersion: PROTOCOL_VERSION, pid: process.pid });

  createInterface({ input: socket }).on("line", async (line) => {
    let req: Request;
    try {
      req = JSON.parse(line);
    } catch {
      return send(socket, { id: -1, ok: false, error: "invalid JSON" });
    }
    try {
      send(socket, { id: req.id, ok: true, result: await handle(req) });
    } catch (err) {
      send(socket, { id: req.id, ok: false, error: errorMessage(err) });
    }
  });
});

server.listen(SOCKET_PATH, () => {
  writeFileSync(PID_PATH, String(process.pid));
  log(`listening on ${SOCKET_PATH} (pid ${process.pid})`);
});

async function handle(req: Request): Promise<unknown> {
  const p = req.params ?? {};
  switch (req.method) {
    case "ping":
      return "pong";

    case "status":
      return {
        pid: process.pid,
        protocolVersion: PROTOCOL_VERSION,
        startedAt: startedAt.toISOString(),
        clients: clients.size,
        ...snapshot(),
      };

    case "state":
      return snapshot();

    case "repos.add":
      return mutate(() => tasks.addRepo(str(p, "repoPath")));

    case "repos.remove":
      return mutate(async () => tasks.removeRepo(str(p, "repoId")));

    case "repos.info":
      return tasks.repoInfo(str(p, "repoId"));

    case "projects.create":
      return mutate(async () =>
        tasks.createProject({
          title: str(p, "title"),
          description: typeof p.description === "string" ? p.description : undefined,
          defaultRepoIds: optStrArray(p, "defaultRepoIds"),
        }),
      );

    case "projects.update":
      return mutate(async () =>
        tasks.updateProject({
          projectId: str(p, "projectId"),
          title: typeof p.title === "string" ? p.title : undefined,
          defaultRepoIds: optStrArray(p, "defaultRepoIds"),
        }),
      );

    case "projects.remove":
      return mutate(async () => tasks.removeProject(str(p, "projectId")));

    case "projects.getNotes":
      return tasks.getProjectNotes(str(p, "projectId"));

    case "projects.setNotes": {
      if (typeof p.content !== "string") throw new Error("missing parameter: content");
      tasks.setProjectNotes(str(p, "projectId"), p.content);
      return null;
    }

    case "tasks.create":
      return mutate(() =>
        tasks.createTask({
          title: str(p, "title"),
          repoIds: strArray(p, "repoIds"),
          projectId: typeof p.projectId === "string" && p.projectId ? p.projectId : null,
        }),
      );

    case "tasks.addRepo":
      return mutate(() => tasks.addRepoToTask({ taskId: str(p, "taskId"), repoId: str(p, "repoId") }));

    case "tasks.remove":
      return mutate(() =>
        tasks.removeTask({ taskId: str(p, "taskId"), force: p.force === true, deleteBranches: p.deleteBranches === true }),
      );

    case "tasks.attachCommand": {
      const task = db.getTask(str(p, "taskId"));
      if (!task) throw new Error("Task not found");
      return tmuxAttachCommand(task.tmuxSession);
    }

    default:
      throw new Error(`unknown method: ${req.method}`);
  }
}

/** Run a state change one at a time, then push the new state to every client. */
async function mutate<T>(fn: () => Promise<T>): Promise<T> {
  const result = await tasks.serialized(fn);
  broadcast({ event: "state", snapshot: snapshot() });
  return result;
}

function snapshot(): Snapshot {
  return { projects: db.listProjects(), repos: db.listRepos(), tasks: db.listTasks() };
}

function str(params: Record<string, unknown>, key: string): string {
  const v = params[key];
  if (typeof v !== "string" || !v) throw new Error(`missing parameter: ${key}`);
  return v;
}

function optStrArray(params: Record<string, unknown>, key: string): string[] | undefined {
  return params[key] === undefined ? undefined : strArray(params, key);
}

function strArray(params: Record<string, unknown>, key: string): string[] {
  const v = params[key];
  if (!Array.isArray(v) || !v.every((x) => typeof x === "string")) throw new Error(`missing parameter: ${key}`);
  return v;
}

function send(socket: Socket, msg: Response | Event) {
  if (!socket.destroyed) socket.write(JSON.stringify(msg) + "\n");
}

function broadcast(msg: Event) {
  for (const c of clients) send(c, msg);
}

// If a socket file exists, either another daemon is alive (exit) or it's stale
// from a crash (remove it).
async function ensureSingleInstance() {
  if (!existsSync(SOCKET_PATH)) return;
  const alive = await new Promise<boolean>((resolve) => {
    const probe = createConnection(SOCKET_PATH);
    probe.once("connect", () => { probe.destroy(); resolve(true); });
    probe.once("error", () => resolve(false));
  });
  if (alive) {
    log("another daemon is already running; exiting");
    process.exit(0);
  }
  rmSync(SOCKET_PATH, { force: true });
}

function shutdown() {
  log("shutting down");
  for (const c of clients) c.destroy();
  server.close();
  rmSync(SOCKET_PATH, { force: true });
  rmSync(PID_PATH, { force: true });
  process.exit(0);
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

function log(msg: string) {
  console.log(`[daemon ${new Date().toISOString()}] ${msg}`);
}
