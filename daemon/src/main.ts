// Agent daemon: the long-lived background process that owns task state
// (SQLite), worktrees and tmux sessions, and later the Claude agent sessions,
// so everything keeps running when the app window closes or reloads.
//
// Phase 2: repos + multi-repo tasks (worktree per repo + tmux), SQLite, state events.
// Phase 4: agent chats (chats.ts): one SDK session per chat tab, approvals
//          through canUseTool, history and live output pushed to the app.

import { createServer, createConnection, type Socket } from "node:net";
import { mkdirSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { createInterface } from "node:readline";
import { type AttachmentInput, CHAT_MODES, EFFORTS, NEW_CHAT_TITLE, type ChatMode, type Effort, PID_PATH, PROTOCOL_VERSION, SOCKET_PATH, STATE_DIR, type Event, type Request, type Response, type Snapshot } from "./protocol.ts";

const startedAt = new Date();
const clients = new Set<Socket>();

mkdirSync(STATE_DIR, { recursive: true });
await ensureSingleInstance();

// Imported after the single-instance check so a second daemon never opens the DB.
const db = await import("./db.ts");
const tasks = await import("./tasks.ts");
const chats = await import("./chats.ts");
const exec = await import("./exec.ts");
const agentSettings = await import("./settings.ts");
const limits = await import("./limits.ts");
const { errorMessage } = await import("./exec.ts");

await tasks.reconcile();
chats.recover();
chats.setChatListener({
  entry: (chatId, entry) => broadcast({ event: "chat", chatId, entry }),
  stream: (chatId, stream) => broadcast({ event: "chatStream", chatId, stream }),
  changed: () => scheduleState(),
  nameTask: (taskId, title) => {
    // Only tasks still called "New chat" (made with ⌘N, no title given) are named this way.
    if (db.getTask(taskId)?.title !== NEW_CHAT_TITLE) return;
    void mutate(async () => tasks.renameTask(taskId, title)).catch(() => {});
  },
});

// The plan's 5-hour and weekly limits, for the status line.
limits.startPolling({ changed: () => scheduleState(), hasClients: () => clients.size > 0, openQuery: chats.anyOpenQuery });

// Worktrees start without a branch: give them one as soon as they have changes.
setInterval(() => {
  void tasks
    .serialized(() => tasks.syncAllBranches())
    .then((changed) => changed && broadcast({ event: "state", snapshot: snapshot() }))
    .catch((err) => console.error("[branches]", err));
}, 10_000);

// Completed tasks delete themselves after a week (checked hourly, and at start).
const purge = () =>
  void tasks
    .serialized(() => tasks.purgeCompleted())
    .then((changed) => changed && broadcast({ event: "state", snapshot: snapshot() }))
    .catch((err) => console.error("[completed]", err));
setTimeout(purge, 30_000);
setInterval(purge, 60 * 60_000);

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

    case "tasks.createChat":
      return mutate(() => tasks.createChat());

    case "appearance.set":
      return mutate(async () =>
        tasks.setAppearance({
          kind: str(p, "kind"),
          id: str(p, "id"),
          icon: typeof p.icon === "string" ? p.icon : null,
          color: typeof p.color === "string" ? p.color : null,
        }),
      );

    case "tasks.setLabel":
      return mutate(async () =>
        tasks.setTaskLabel(str(p, "taskId"), typeof p.label === "string" && p.label ? p.label : null),
      );

    case "tasks.syncBranches": {
      const changed = await tasks.serialized(() => tasks.syncTaskBranches(str(p, "taskId")));
      if (changed) broadcast({ event: "state", snapshot: snapshot() });
      return changed;
    }

    case "tasks.setCompleted":
      return mutate(async () => tasks.setTaskCompleted(str(p, "taskId"), p.completed === true));

    case "tasks.setUrgent":
      return mutate(async () => tasks.setTaskUrgent(str(p, "taskId"), p.urgent === true));

    case "tasks.rename":
      return mutate(async () => tasks.renameTask(str(p, "taskId"), str(p, "title")));

    case "tasks.setProject":
      return mutate(() =>
        tasks.setTaskProject(str(p, "taskId"), typeof p.projectId === "string" && p.projectId ? p.projectId : null),
      );

    case "tasks.addRepo":
      return mutate(() => tasks.addRepoToTask({ taskId: str(p, "taskId"), repoId: str(p, "repoId") }));

    case "tasks.remove":
      return mutate(() =>
        tasks.removeTask({ taskId: str(p, "taskId"), force: p.force === true, deleteBranches: p.deleteBranches === true }),
      );

    case "chats.open":
      return chats.openChat(str(p, "taskId"), str(p, "tabKey"));

    case "chats.history":
      return chats.history(str(p, "chatId"), typeof p.afterSeq === "number" ? p.afterSeq : 0);

    case "chats.send": {
      const files = Array.isArray(p.attachments) ? (p.attachments as AttachmentInput[]) : [];
      chats.send(str(p, "chatId"), typeof p.text === "string" ? p.text : "", files);
      return null;
    }

    case "chats.attachment":
      return chats.attachment(str(p, "chatId"), str(p, "relPath"));

    case "chats.interrupt":
      await chats.interrupt(str(p, "chatId"));
      return null;

    case "chats.respond": {
      const decision = str(p, "decision");
      if (decision !== "allow" && decision !== "always" && decision !== "deny") throw new Error("invalid decision");
      const answers =
        p.answers && typeof p.answers === "object" && Object.values(p.answers).every((v) => typeof v === "string")
          ? (p.answers as Record<string, string>)
          : undefined;
      chats.respond(str(p, "chatId"), str(p, "requestId"), decision, typeof p.message === "string" ? p.message : undefined, answers);
      return null;
    }

    case "chats.rename":
      chats.rename(str(p, "chatId"), typeof p.title === "string" ? p.title : "");
      return null;

    case "chats.commands":
      return chats.commands(str(p, "chatId"));

    case "chats.models":
      return chats.models(str(p, "chatId"));

    case "chats.setModel":
      await chats.setModel(str(p, "chatId"), typeof p.model === "string" && p.model ? p.model : null);
      return null;

    case "chats.setMode": {
      const mode = str(p, "mode");
      if (!(CHAT_MODES as readonly string[]).includes(mode)) throw new Error("invalid mode");
      await chats.setMode(str(p, "chatId"), mode as ChatMode);
      return null;
    }

    case "chats.setEffort": {
      const effort = typeof p.effort === "string" && p.effort ? p.effort : null;
      if (effort && !(EFFORTS as readonly string[]).includes(effort)) throw new Error("invalid effort");
      await chats.setEffort(str(p, "chatId"), effort as Effort | null);
      return null;
    }

    case "settings.set": {
      const compactAt = p.compactAt === null ? null : typeof p.compactAt === "number" ? p.compactAt : undefined;
      const updated = agentSettings.updateSettings(compactAt === undefined ? {} : { compactAt });
      chats.applySettings();
      broadcast({ event: "state", snapshot: snapshot() });
      return updated;
    }

    case "chats.openInTerminal": {
      // Continue the chat's session in the Claude Code CLI, in a new terminal tab.
      const chatId = str(p, "chatId");
      const chat = db.getChat(chatId);
      if (!chat) throw new Error("Chat not found");
      if (chat.terminal && (await exec.tmuxHasSession(chat.terminal))) return chat.terminal;
      const prep = await chats.prepareHandoff(chatId);
      const session = await tasks.serialized(() => tasks.createTerminal(chat.taskId));
      await exec.tmux("send-keys", "-t", `=${session}:`, "-l", "--", `claude --resume ${prep.sessionId}`);
      await exec.tmux("send-keys", "-t", `=${session}:`, "Enter");
      chats.handedOff(chatId, session, prep.count);
      return session;
    }

    case "chats.returnFromTerminal": {
      // Refuse while Claude still runs there (two processes on one session), unless forced.
      const chat = db.getChat(str(p, "chatId"));
      if (!chat) throw new Error("Chat not found");
      if (chat.terminal && p.force !== true && (await exec.tmuxHasSession(chat.terminal))) {
        const cmd = await exec
          .tmux("display-message", "-p", "-t", `=${chat.terminal}:`, "#{pane_current_command}")
          .catch(() => "");
        if (cmd && !/^-?(zsh|bash|fish|sh|dash|tmux)$/.test(cmd)) throw new Error("CLAUDE_RUNNING");
      }
      await chats.takeBack(chat.id);
      return null;
    }

    case "chats.regenerateTitle":
      return chats.regenerateTitle(str(p, "chatId"));

    case "tasks.regenerateTitle": {
      const title = await chats.regenerateTaskTitle(str(p, "taskId"));
      return mutate(async () => tasks.renameTask(str(p, "taskId"), title));
    }


    case "chats.close":
      chats.closeChat(str(p, "chatId"));
      return null;

    case "chats.remove":
      chats.remove(str(p, "chatId"));
      return null;

    case "terminals.create":
      return tasks.serialized(() => tasks.createTerminal(str(p, "taskId")));

    case "terminals.attach":
      return tasks.terminalAttachCommand(str(p, "taskId"), str(p, "session"));

    case "terminals.close":
      return tasks.closeTerminal(str(p, "taskId"), str(p, "session")).then(() => null);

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
  return {
    projects: db.listProjects(),
    repos: db.listRepos(),
    tasks: db.listTasks(),
    chats: db.listChats(),
    approvals: chats.approvals(),
    naming: chats.naming(),
    planLimits: limits.planLimits(),
    settings: agentSettings.getSettings(),
  };
}

/** Chat changes come in bursts (status, session id, approvals): send one snapshot for them. */
let stateTimer: NodeJS.Timeout | null = null;
function scheduleState() {
  if (stateTimer) return;
  stateTimer = setTimeout(() => {
    stateTimer = null;
    broadcast({ event: "state", snapshot: snapshot() });
  }, 16);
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
  chats.shutdownAll();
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
