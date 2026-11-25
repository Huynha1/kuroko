// Agent daemon: the long-lived background process that will own Claude agent
// sessions (via the Agent SDK) and the SQLite database, so agents keep running
// when the app window closes or reloads.
//
// Phase 1: socket server, single-instance guard, ping/status.
// Phase 2: tasks (worktree + tmux), SQLite, token-usage tracking.
// Phase 4: one long-lived SDK query() per task, canUseTool → approval events.

import { createServer, createConnection, type Socket } from "node:net";
import { mkdirSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { createInterface } from "node:readline";
import { PID_PATH, PROTOCOL_VERSION, SOCKET_PATH, STATE_DIR, type Event, type Request, type Response } from "./protocol.ts";

const startedAt = new Date();
const clients = new Set<Socket>();

mkdirSync(STATE_DIR, { recursive: true });
await ensureSingleInstance();

const server = createServer((socket) => {
  clients.add(socket);
  socket.on("close", () => clients.delete(socket));
  socket.on("error", () => clients.delete(socket));
  send(socket, { event: "hello", protocolVersion: PROTOCOL_VERSION, pid: process.pid });

  const lines = createInterface({ input: socket });
  lines.on("line", (line) => {
    let req: Request;
    try {
      req = JSON.parse(line);
    } catch {
      return send(socket, { id: -1, ok: false, error: "invalid JSON" });
    }
    send(socket, handle(req));
  });
});

server.listen(SOCKET_PATH, () => {
  writeFileSync(PID_PATH, String(process.pid));
  log(`listening on ${SOCKET_PATH} (pid ${process.pid})`);
});

function handle(req: Request): Response {
  switch (req.method) {
    case "ping":
      return { id: req.id, ok: true, result: "pong" };
    case "status":
      return {
        id: req.id,
        ok: true,
        result: {
          pid: process.pid,
          protocolVersion: PROTOCOL_VERSION,
          startedAt: startedAt.toISOString(),
          clients: clients.size,
          tasks: [],
        },
      };
    default:
      return { id: (req as { id?: number }).id ?? -1, ok: false, error: `unknown method: ${(req as { method?: string }).method}` };
  }
}

function send(socket: Socket, msg: Response | Event) {
  if (!socket.destroyed) socket.write(JSON.stringify(msg) + "\n");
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
