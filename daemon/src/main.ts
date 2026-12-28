// Agent daemon: the long-lived background process that owns task state
// (SQLite), worktrees and tmux sessions, and later the Claude agent sessions,
// so everything keeps running when the app window closes or reloads.
//
// Phase 2: repos + multi-repo tasks (worktree per repo + tmux), SQLite, state events.
// Phase 4: agent chats (chats.ts): one SDK session per chat tab, approvals
//          through canUseTool, history and live output pushed to the app.

import { claudeInfo, updateClaude } from "./claudeCode.ts";
import { repoPullRequests } from "./repoPrs.ts";
import { myPullRequests } from "./myPrs.ts";
import * as prLinks from "./prLinks.ts";
import { setLeftOut } from "./leftOut.ts";
import { pullRequestByRepo, pullRequestByRepoAction, taskPrAction, taskPullRequests } from "./taskPr.ts";
import type { TaskPrAction } from "./protocol.ts";
import { gatewayModels } from "./gateway.ts";
import { checkModel, checkModelSettings, forgetModelChecks } from "./modelCheck.ts";
import { searchSuggestions, siteIcon } from "./suggest.ts";
import { createServer, createConnection, type Socket } from "node:net";
import { mkdirSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { createInterface } from "node:readline";
import { homedir } from "node:os";
import { runScript } from "./scripts.ts";
import { readImage } from "./attachments.ts";
import { suggestCommand } from "./scriptSuggest.ts";
import * as mcp from "./mcp.ts";
import * as skills from "./skills.ts";
import * as docs from "./docs.ts";
import * as side from "./side.ts";
import * as workspace from "./workspace.ts";
import * as ship from "./ship.ts";
import * as jira from "./jira.ts";
import * as gitSummary from "./gitSummary.ts";
import * as devServers from "./devServers.ts";
import { setTerminalRanListener } from "./terminalTools.ts";
import * as storage from "./storage.ts";
import * as usageStats from "./usageStats.ts";
import { setUseRepo } from "./repoTools.ts";
import { type AgentSettings, type AttachmentInput, type Chat, CHAT_MODES, EFFORTS, NEW_CHAT_TITLE, type ChatMode, type Effort, PID_PATH, PROTOCOL_VERSION, SOCKET_PATH, STATE_DIR, type Event, type Request, type Response, type Snapshot, type UsageRange } from "./protocol.ts";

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
const portkey = await import("./portkey.ts");
const gateways = await import("./portkeyGateways.ts");
const { errorMessage } = await import("./exec.ts");

await tasks.reconcile();
chats.recover();
chats.setChatListener({
  // Slimmed as the history is (a screenshot Claude read isn't sent to the app, live either).
  entry: (chatId, entry) => broadcast({ event: "chat", chatId, entry: chats.slimEntry(entry) }),
  stream: (chatId, stream) => broadcast({ event: "chatStream", chatId, stream }),
  changed: () => scheduleState(),
  nameTask: (taskId, title) => {
    // Only tasks still called "New chat" (made with ⌘N, no title given) are named this way.
    if (db.getTask(taskId)?.title !== NEW_CHAT_TITLE) return;
    void mutate(async () => tasks.renameTask(taskId, title)).catch(() => {});
  },
});

side.setSideListener((e) => broadcast(e));

// Agents get a repo to work on (use_repo, or the safety net when one edits the user's
// own checkout): attaching it changes the task, so it goes through the task queue.
{
  const useRepo = (taskId: string, spec: string) => mutate(() => tasks.useRepo(taskId, spec));
  setUseRepo(useRepo);
  chats.setUseRepoFor(useRepo);
  // A message to a completed task reopens it: as the Reopen button, its copies come back.
  chats.setReopenTask((taskId) => {
    const job = tasks.setTaskCompleted(taskId, false);
    scheduleState();
    return tasks.serialized(job).finally(scheduleState);
  });
}

// The plan's 5-hour and weekly limits, for the status line.
limits.startPolling({ changed: () => scheduleState(), hasClients: () => clients.size > 0, openQuery: chats.anyOpenQuery });
// An MCP server added outside Kuroko: open chats pick it up on their next message.
mcp.watchConfig(() => chats.applySettings());
portkey.startPortkeyPolling({ changed: () => scheduleState(), hasClients: () => clients.size > 0 });
gateways.startGatewayPolling({ changed: () => scheduleState(), hasClients: () => clients.size > 0 });

// Worktrees start without a branch: give them one as soon as they have changes.
setInterval(() => {
  void tasks
    .serialized(() => tasks.syncAllBranches())
    .then((changed) => changed && broadcast({ event: "state", snapshot: snapshot() }))
    .catch((err) => console.error("[branches]", err));
}, 10_000);

// Every task's git state for its sidebar row (pushed, behind…): a minute after start, then each minute.
const refreshGit = () =>
  void gitSummary
    .refreshAll()
    .then((changed) => changed && scheduleState())
    .catch((err) => console.error("[git summary]", err));
setTimeout(refreshGit, 20_000);
setInterval(refreshGit, 60_000);

// Dev servers in each task (anything listening on a port from its folder): every 4 s while the app is open.
setInterval(() => {
  if (!clients.size) return;
  void devServers
    .refresh()
    .then((changed) => changed && scheduleState())
    .catch((err) => console.error("[dev servers]", err));
}, 4_000);
// Claude typing a command into a terminal: the app marks that tab if it's out of sight.
setTerminalRanListener((taskId, session, command) => broadcast({ event: "terminalRan", taskId, session, command }));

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
  // `build`: the app version that started this daemon (none when started by hand), so an
  // updated app knows to replace a daemon running the old copy of its code.
  send(socket, { event: "hello", protocolVersion: PROTOCOL_VERSION, pid: process.pid, build: process.env.KUROKO_BUILD ?? null });

  createInterface({ input: socket }).on("line", async (line) => {
    let req: Request;
    try {
      req = JSON.parse(line);
    } catch {
      return send(socket, { id: -1, ok: false, error: "invalid JSON" });
    }
    const started = performance.now();
    try {
      const result = await handle(req);
      const handled = performance.now();
      send(socket, { id: req.id, ok: true, result });
      slowRequest(req.method, started, handled);
    } catch (err) {
      send(socket, { id: req.id, ok: false, error: errorMessage(err) });
      slowRequest(req.method, started, performance.now());
    }
  });
});

server.listen(SOCKET_PATH, () => {
  writeFileSync(PID_PATH, String(process.pid));
  log(`listening on ${SOCKET_PATH} (pid ${process.pid})`);
  void exec.tmuxReloadConfig();
  // Settings → Usage: Claude Code's transcripts read in the background, so the page opens with them.
  setTimeout(() => void usageStats.refresh(), 15_000).unref();
});

/** A request that took over a second (answering it, then sending the answer) goes in daemon.log: to find what's slow. */
function slowRequest(method: string, started: number, handled: number) {
  const now = performance.now();
  if (now - started < 1000) return;
  log(`slow request ${method}: ${Math.round(handled - started)} ms to answer, ${Math.round(now - handled)} ms to send`);
}

// A background job failing without being caught would end the daemon, and every running agent with
// it: logged instead.
process.on("unhandledRejection", (err) => console.error("[unhandled]", err instanceof Error ? (err.stack ?? err.message) : err));

// The daemon itself stuck (busy with one thing, so every task waits): how long, in daemon.log.
{
  let cpu = process.cpuUsage();
  let last = performance.now();
  setInterval(() => {
    const now = performance.now();
    const used = process.cpuUsage(cpu);
    // A long gap with next to no work done is the Mac asleep, not the daemon stuck.
    const asleep = now - last > 10_000 && (used.user + used.system) / 1000 < (now - last) * 0.2;
    if (now - last > 2000 && !asleep) log(`busy for ${Math.round((now - last - 1000) / 1000)} s (nothing else could run)`);
    last = now;
    cpu = process.cpuUsage();
  }, 1000).unref();
}

async function handle(req: Request): Promise<unknown> {
  const p = req.params ?? {};
  switch (req.method) {
    case "app.log":
      // The app's own timings (opening a chat, the window stalling), into daemon.log beside ours. Numbers only.
      log(`app: ${str(p, "line").slice(0, 300)}`);
      return null;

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

    case "claude.info":
      return claudeInfo();

    case "claude.update":
      return updateClaude();

    case "repos.pullRequests":
      return repoPullRequests(str(p, "repoId"));

    case "github.myPullRequests":
      return myPullRequests();
    case "github.pullRequest":
      return pullRequestByRepo(str(p, "repo"), Number(p.number));
    case "github.pullRequestAction":
      return pullRequestByRepoAction(str(p, "repo"), Number(p.number), prActionOf(p.action));
    case "github.prLinks":
      return prLinks.prLinks();
    case "github.linkPr": {
      const taskId = typeof p.taskId === "string" && p.taskId ? p.taskId : null;
      if (taskId && !db.getTask(taskId)) throw new Error("Task not found");
      prLinks.linkPr(str(p, "url"), taskId);
      return null;
    }

    case "tasks.pullRequests":
      return taskPullRequests(str(p, "taskId"));

    case "tasks.pullRequestAction":
      return taskPrAction(str(p, "taskId"), str(p, "repoId"), Number(p.number), prActionOf(p.action));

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
          branchTemplate: typeof p.branchTemplate === "string" ? p.branchTemplate : undefined,
        }),
      );

    case "projects.remove":
      return mutate(async () => {
        const projectId = str(p, "projectId");
        const how = p.tasks === "keep" || p.tasks === "delete" ? p.tasks : undefined;
        return tasks.removeProject(projectId, { tasks: how, force: p.force === true });
      });

    case "projects.getNotes":
      return tasks.getProjectNotes(str(p, "projectId"));

    case "projects.setNotes": {
      if (typeof p.content !== "string") throw new Error("missing parameter: content");
      tasks.setProjectNotes(str(p, "projectId"), p.content);
      return null;
    }

    case "tasks.create": {
      const task = await mutate(() =>
        tasks.createTask({
          // May be empty: the task is then named from its first chat.
          title: typeof p.title === "string" ? p.title : "",
          repoIds: strArray(p, "repoIds"),
          projectId: typeof p.projectId === "string" && p.projectId ? p.projectId : null,
          ticketKey: typeof p.ticketKey === "string" && p.ticketKey ? p.ticketKey : null,
        }),
      );
      // A task for a ticket: the ticket moves to "started", if Settings → Jira says where.
      void jira.taskStep(task.id, task.ticketKey, "start");
      return task;
    }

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

    case "tasks.setCompleted": {
      // Marked at once (the app updates straight away); the disk work follows in the queue.
      const job = tasks.setTaskCompleted(str(p, "taskId"), p.completed === true);
      broadcast({ event: "state", snapshot: snapshot() });
      void tasks
        .serialized(job)
        .catch((err) => console.error("[complete]", errorMessage(err)))
        .finally(() => broadcast({ event: "state", snapshot: snapshot() }));
      return null;
    }

    case "tasks.setUrgent":
      return mutate(async () => tasks.setTaskUrgent(str(p, "taskId"), p.urgent === true));

    case "tasks.rename":
      return mutate(async () => tasks.renameTask(str(p, "taskId"), str(p, "title")));

    case "tasks.setTicket": {
      const task = await mutate(async () => tasks.setTaskTicket(str(p, "taskId"), typeof p.ticketKey === "string" && p.ticketKey ? p.ticketKey : null));
      void jira.taskStep(task.id, task.ticketKey, "start");
      return task;
    }

    case "tasks.setProject":
      return mutate(() =>
        tasks.setTaskProject(str(p, "taskId"), typeof p.projectId === "string" && p.projectId ? p.projectId : null),
      );

    case "tasks.addRepo":
      return mutate(() => tasks.addRepoToTask({ taskId: str(p, "taskId"), repoId: str(p, "repoId") }));

    case "tasks.remove":
      return mutate(() =>
        // Deleting a task deletes its branches (the dialog warns first about unpushed commits).
        tasks.removeTask({ taskId: str(p, "taskId"), force: p.force === true, deleteBranches: p.deleteBranches !== false }),
      );

    // ── Side panel ──
    case "side.ask": {
      const chatIds = Array.isArray(p.chatIds) ? p.chatIds.filter((x): x is string => typeof x === "string") : [];
      const model = typeof p.model === "string" && p.model ? p.model : null;
      const images = (Array.isArray(p.images) ? p.images : []).flatMap((x) => {
        const o = x as Record<string, unknown>;
        return typeof o?.mediaType === "string" && typeof o?.data === "string" ? [{ mediaType: o.mediaType, data: o.data }] : [];
      });
      await side.ask(str(p, "sideId"), str(p, "taskId"), typeof p.text === "string" ? p.text : "", chatIds, model, images);
      return null;
    }
    case "side.stop":
      await side.stop(str(p, "sideId"));
      return null;
    case "side.close":
      side.close(str(p, "sideId"));
      return null;
    case "tasks.removeCheck": {
      // What deleting a task would lose: per repo, its branch's commits that aren't pushed.
      const task = db.getTask(str(p, "taskId"));
      if (!task) throw new Error("Task not found");
      const out: { repo: string; branch: string; unpushed: number }[] = [];
      for (const tr of task.repos) {
        const repo = db.getRepo(tr.repoId);
        if (!repo || !tr.branched) continue;
        for (const branch of task.branches) {
          if (branch === tr.baseBranch || !(await tasks.branchExists(repo.repoPath, branch))) continue;
          const unpushed = await tasks.unpushedCommits(repo.repoPath, branch);
          if (unpushed) out.push({ repo: repo.name, branch, unpushed });
        }
      }
      return out;
    }
    case "tasks.leaveOut": {
      const repoId = str(p, "repoId");
      if (!db.getTask(str(p, "taskId"))?.repos.some((r) => r.repoId === repoId)) throw new Error("That repo isn't part of this task.");
      setLeftOut(repoId, Array.isArray(p.paths) ? p.paths.filter((x): x is string => typeof x === "string") : [], p.out === true);
      return null;
    }
    case "tasks.changes":
      return workspace.changes(str(p, "taskId"));
    case "files.list":
      return workspace.list(str(p, "taskId"), typeof p.path === "string" ? p.path : "");
    case "tasks.notes.get":
      return tasks.getTaskNotes(str(p, "taskId"));
    case "tasks.notes.set":
      tasks.setTaskNotes(str(p, "taskId"), typeof p.content === "string" ? p.content : "");
      return null;
    case "files.read":
      return workspace.read(str(p, "taskId"), str(p, "path"));
    case "files.readLinked":
      return workspace.readLinked(str(p, "taskId"), str(p, "path"));
    case "files.image": {
      // An image a reply shows by its path; relative paths are in the task's folder.
      const task = typeof p.taskId === "string" ? db.getTask(p.taskId) : undefined;
      return readImage(task?.folderPath ?? homedir(), str(p, "path"));
    }
    // ── Ship ──
    case "dev.stop": {
      devServers.stop(str(p, "taskId"), Number(p.pid));
      // Gone in a moment: look again soon, so the figure goes.
      setTimeout(() => void devServers.refresh().then((c) => c && scheduleState()), 800);
      return null;
    }
    case "ship.status": {
      // The open task, read often by the app: its sidebar row follows along.
      const taskId = str(p, "taskId");
      const full = p.prs !== false;
      const status = await ship.status(taskId, full);
      if (gitSummary.record(taskId, status, full)) scheduleState();
      return status;
    }
    case "jira.status":
      return jira.status();
    case "jira.connect":
      return jira.connect(String(p.site ?? ""), String(p.email ?? ""), String(p.token ?? ""));
    case "jira.signIn":
      return jira.connectAtlassian(typeof p.site === "string" ? p.site : undefined);
    case "jira.cancelSignIn":
      return jira.cancelSignIn(), null;
    case "jira.setSite":
      return jira.setSite(str(p, "id"));
    case "jira.disconnect":
      return jira.disconnect().then(() => null);
    case "jira.issues":
      return jira.myIssues();
    case "jira.issue":
      return jira.issue(str(p, "key"));
    case "jira.comment":
      return jira.addComment(str(p, "key"), String(p.text ?? ""));
    case "jira.transitions":
      return jira.transitions(str(p, "key"));
    case "jira.transition":
      return jira.transition(str(p, "key"), str(p, "id"));
    case "jira.statuses":
      return jira.statusNames();
    case "jira.setMoves":
      return jira.setMoves(p.moves);

    case "ship.incoming":
      return ship.incoming(str(p, "taskId"));
    case "editor.open":
      await workspace.openInEditor(
        typeof p.repoId === "string" && p.repoId
          ? { repoId: p.repoId }
          : { taskId: str(p, "taskId"), path: typeof p.path === "string" ? p.path : "", line: typeof p.line === "number" ? p.line : undefined },
      );
      return null;

    case "chats.open":
      return chats.openChat(str(p, "taskId"), str(p, "tabKey"));

    case "chats.history":
      return chats.history(str(p, "chatId"), typeof p.afterSeq === "number" ? p.afterSeq : 0, typeof p.maxBytes === "number" ? p.maxBytes : undefined);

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

    case "claude.models":
      return limits.models(chats.anyOpenQuery);

    case "browser.suggest":
      return searchSuggestions(str(p, "q"));

    case "browser.icon":
      return siteIcon(str(p, "url"), optStrArray(p, "hrefs"));

    case "claude.gatewayModels":
      return gatewayModels();
    case "claude.checkModelSettings":
      return checkModelSettings(p.force === true);
    case "claude.checkModel":
      return checkModel(str(p, "model"));

    case "mcp.list":
      return mcp.list();

    case "mcp.reconnect":
      await mcp.reconnect(str(p, "name"));
      return null;

    case "mcp.add": {
      const transport = p.transport === "http" || p.transport === "sse" || p.transport === "stdio" ? p.transport : null;
      if (!transport) throw new Error("invalid transport");
      const lines = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
      await mcp.add({ name: str(p, "name"), transport, target: typeof p.target === "string" ? p.target : "", headers: lines(p.headers), env: lines(p.env) });
      return null;
    }

    case "mcp.signIn": {
      const step = p.step === "again" || p.step === "callback" ? p.step : "start";
      const chatId = typeof p.chatId === "string" ? p.chatId : null;
      // A chat logs in through its own Claude Code; Settings through its own (kept open meanwhile).
      const q = chatId ? chats.liveQuery(chatId) : mcp.open();
      return mcp.signIn(q, str(p, "name"), step, typeof p.callbackUrl === "string" ? p.callbackUrl : undefined);
    }

    case "mcp.loginInTerminal":
      await mcp.loginInTerminal();
      return null;

    case "mcp.remove":
      await mcp.remove(str(p, "name"), typeof p.scope === "string" ? p.scope : null);
      return null;

    case "docs.vaults":
      return docs.vaultsInfo();
    case "docs.link": {
      const info = docs.linkVault(str(p, "path"));
      broadcast({ event: "state", snapshot: snapshot() });
      return info;
    }
    case "docs.unlink": {
      const info = docs.unlinkVault();
      broadcast({ event: "state", snapshot: snapshot() });
      return info;
    }
    case "docs.list":
      return docs.listVault(typeof p.dir === "string" ? p.dir : undefined);
    case "docs.search":
      return docs.searchVault(str(p, "query"));
    case "docs.read":
      // A Markdown note for the side panel; with `since`, null when unchanged.
      return docs.readDoc(str(p, "path"), typeof p.since === "number" ? p.since : undefined);

    case "skills.list":
      return skills.list();

    case "skills.files":
      return skills.files(str(p, "path"));

    case "skills.readFile":
      return skills.readFile(str(p, "path"), str(p, "rel"));

    case "skills.remove":
      await skills.remove(str(p, "name"), typeof p.repoId === "string" ? p.repoId : null);
      return null;

    case "skills.uninstallPlugin":
      await skills.uninstallPlugin(str(p, "pluginId"));
      return null;

    case "chats.mcp":
      return chats.mcpServers(str(p, "chatId"), p.ifRunning === true);

    case "chats.mcpReconnect":
      await chats.mcpReconnect(str(p, "chatId"), str(p, "name"));
      return null;

    case "chats.mcpToggle":
      await chats.mcpToggle(str(p, "chatId"), str(p, "name"), p.enabled === true);
      // "All tasks": the list in the settings changed too.
      if (agentSettings.getSettings().mcpScope === "all") broadcast({ event: "state", snapshot: snapshot() });
      return null;
    case "mcp.setEverywhere":
      chats.setMcpEverywhere(str(p, "name"), p.enabled === true);
      // The list is part of the settings the app shows.
      broadcast({ event: "state", snapshot: snapshot() });
      return null;

    case "chats.resultImage":
      return chats.resultImage(str(p, "chatId"), Number(p.seq), str(p, "toolUseId"), Number(p.index));
    case "chats.contextUsage":
      return chats.contextUsage(str(p, "chatId"));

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

    case "chats.taskOutput":
      return chats.taskOutput(str(p, "chatId"), str(p, "taskId"));

    case "chats.stopTask":
      await chats.stopTask(str(p, "chatId"), str(p, "taskId"));
      return null;
    case "storage.usage":
      return storage.usage();
    case "usage.stats":
      return usageStats.stats(usageRange(p.range));
    case "usage.setPrice": {
      const model = str(p, "model");
      const mapTo = typeof p.mapTo === "string" ? p.mapTo : null;
      const price = p.price && typeof p.price === "object" ? (p.price as { input: number; output: number; cacheRead?: number | null; cacheWrite?: number | null }) : null;
      usageStats.setPrice(model, mapTo ? { mapTo } : price ? { price } : null);
      return null;
    }
    case "settings.cloneDir": {
      const path = agentSettings.cloneDir();
      return { path, exists: existsSync(path) };
    }
    case "settings.set": {
      // Only the fields sent change; their values are checked in updateSettings.
      const change: Partial<AgentSettings> = {};
      for (const key of ["compactAt", "defaultModel", "defaultEffort", "defaultMode", "maxRunning", "sideModel", "cloneDir", "mcpScope"] as const) {
        if (key in p) (change as Record<string, unknown>)[key] = p[key];
      }
      const before = agentSettings.getSettings().compactAt;
      const updated = agentSettings.updateSettings(change);
      // Only the compacting point changes how a running process works; defaults apply to new chats.
      if (updated.compactAt !== before) chats.applySettings();
      // A higher (or no) cap may let waiting chats start.
      chats.startQueued();
      broadcast({ event: "state", snapshot: snapshot() });
      return updated;
    }

    // Portkey gateways (Settings → Claude & chats → Gateway). A key comes in only to be checked
    // and saved; it never goes back to the app.
    case "gateways.saveKey": {
      const { settingsChanged } = await gateways.saveKey(String(p.id), String(p.key ?? ""));
      if (settingsChanged) afterGatewayChange();
      return null;
    }
    case "gateways.use":
      await gateways.useGateway(String(p.id));
      afterGatewayChange();
      return null;
    case "gateways.importActive":
      await gateways.importActiveKey();
      return null;
    case "gateways.restoreKey": {
      const { settingsChanged } = await gateways.restoreSavedKey();
      if (settingsChanged) afterGatewayChange();
      return null;
    }
    case "gateways.removeKey":
      await gateways.removeKey(String(p.id));
      return null;
    case "gateways.add":
      await gateways.addGateway(p.gateway);
      return null;
    case "gateways.remove":
      await gateways.removeGateway(String(p.id));
      return null;

    case "chats.openInTerminal": {
      // Continue the chat's session in the Claude Code CLI, in a new terminal tab.
      const chatId = str(p, "chatId");
      const chat = db.getChat(chatId);
      if (!chat) throw new Error("Chat not found");
      if (chat.terminal && (await exec.tmuxHasSession(chat.terminal))) return chat.terminal;
      const prep = await chats.prepareHandoff(chatId);
      // An idle terminal of the task if there is one, else a new one.
      const { session, created } = await tasks.serialized(() => tasks.terminalForHandoff(chat.taskId));
      chats.handedOff(chatId, session, prep.count, created);
      // Typed once the tab has attached, so Claude Code draws at the tab's width.
      void exec.runWhenAttached(session, `claude --resume ${prep.sessionId}`).catch(() => {});
      return session;
    }

    case "chats.returnFromTerminal": {
      // Ends Claude Code there first (two processes must not write one session),
      // then imports what happened. A terminal opened just for the chat is closed.
      const chat = db.getChat(str(p, "chatId"));
      if (!chat) throw new Error("Chat not found");
      let closeTerminal: string | null = null;
      if (chat.terminal && (await exec.tmuxHasSession(chat.terminal))) {
        await exec.tmuxEndForeground(chat.terminal);
        if (chats.ownsTerminal(chat.id)) closeTerminal = chat.terminal;
      }
      await chats.takeBack(chat.id);
      return { closeTerminal };
    }

    case "chats.regenerateTitle":
      return chats.regenerateTitle(str(p, "chatId"));

    case "chats.handoff":
      return chats.handoff(str(p, "chatId"));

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

    case "script.run": {
      // The status line's custom command (Settings → Status line), in the task's folder;
      // with no task (Settings trying it out), in the home folder.
      const taskId = typeof p.taskId === "string" ? p.taskId : null;
      const task = taskId ? db.getTask(taskId) : null;
      if (taskId && !task) throw new Error("Task not found");
      return runScript(str(p, "command"), task && existsSync(task.folderPath) ? task.folderPath : homedir(), p.input);
    }

    case "script.suggest":
      // Settings → Status line → "Describe it": Claude writes a command from what you ask.
      return suggestCommand(str(p, "request"), p.current ?? null);

    case "terminals.run": {
      // Runs a command in one of the task's terminals (an idle one, else a new one), e.g. renewing a key.
      const taskId = str(p, "taskId");
      const { session } = await tasks.serialized(() => tasks.terminalForHandoff(taskId));
      void exec.runWhenAttached(session, str(p, "command")).catch(() => {});
      return session;
    }

    case "terminals.create":
      return tasks.serialized(() => tasks.createTerminal(str(p, "taskId")));

    case "terminals.attach":
      return tasks.terminalAttachCommand(str(p, "taskId"), str(p, "session"));

    case "terminals.openExternal":
      return tasks.openInTerminalApp(str(p, "taskId"), str(p, "session")).then(() => null);

    case "terminals.find": {
      const action = str(p, "action");
      if (!["find", "next", "prev", "end"].includes(action)) throw new Error("invalid find action");
      return tasks
        .findInTerminal(str(p, "taskId"), str(p, "session"), action as "find" | "next" | "prev" | "end", typeof p.query === "string" ? p.query : "")
        .then(() => null);
    }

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

/**
 * Claude Code's gateway (or its key) changed: chats move onto it (idle ones restart now,
 * working ones once their reply ends, as when "Compact chats at" changes), and the budget is
 * read again from the new gateway.
 */
function afterGatewayChange() {
  forgetModelChecks();
  chats.applySettings();
  portkey.refreshPortkeyNow();
  scheduleState();
}

function snapshot(): Snapshot {
  return {
    projects: db.listProjects(),
    repos: db.listRepos(),
    tasks: db.listTasks().map((t) => ({ ...t, ...tasks.copyState(t.id), git: gitSummary.gitSummary(t.id), devServers: devServers.devServers(t.id) })),
    chats: db.listChats().map((c) => {
      const background = chats.backgroundCount(c.id);
      const sent = chats.lastMessageAt(c.id);
      let chat: Chat = c.terminal && chats.ownsTerminal(c.id) ? { ...c, terminalOwned: true } : c;
      if (sent) chat = { ...chat, lastMessageAt: sent };
      return background ? { ...chat, backgroundTasks: background, background: chats.backgroundTasks(c.id) } : chat;
    }),
    approvals: chats.approvals(),
    naming: chats.naming(),
    planLimits: limits.planLimits(),
    portkey: portkey.portkeyBudget(),
    portkeyGateways: gateways.portkeyGateways(),
    gatewayToAdd: gateways.gatewayToAdd(),
    account: limits.account(),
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

/** Settings → Usage's range; the last 7 days unless it's one of the others. */
function usageRange(v: unknown): UsageRange {
  return v === "day" || v === "month" || v === "quarter" || v === "all" ? v : "week";
}

/** A pull request action from the app, checked field by field. */
function prActionOf(v: unknown): TaskPrAction {
  const a = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
  switch (a.kind) {
    case "ready":
    case "draft":
    case "rerun":
    case "updateBranch":
    case "cancelAutoMerge":
    case "close":
    case "reopen":
      return { kind: a.kind };
    case "comment":
      return { kind: "comment", body: typeof a.body === "string" ? a.body : "" };
    case "reviewers":
      return { kind: "reviewers", reviewers: Array.isArray(a.reviewers) ? a.reviewers.filter((r): r is string => typeof r === "string") : [] };
    case "merge":
      return { kind: "merge", method: a.method === "merge" || a.method === "rebase" ? a.method : "squash", auto: a.auto === true };
    default:
      throw new Error("Unknown pull request action");
  }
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
  side.closeAll();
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
