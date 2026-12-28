// Agent chats: each chat tab is its own Claude session, run through the Agent
// SDK in the task folder (so it sees every repo, the task's CLAUDE.md and the
// project's). Uses the Claude login, like the `claude` CLI.
//
// While a chat is in use, one SDK process stays open for it: messages are fed
// in as a stream, so follow-ups go to the same process (cheap: no new setup,
// cached context). After a while without activity the process is closed; the
// next message resumes the session from disk.
//
// Everything the agent does is stored in chat_events, so the app can show the
// history again after a reload, and pushed to the app as it happens.

import { slimToolResult } from "./toolResult.ts";
import { randomUUID } from "node:crypto";
import { closeSync, existsSync, openSync, readSync, statSync } from "node:fs";
import { query, type PermissionResult, type PermissionUpdate, type Query, type SDKMessage, type SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";
import { claudeExecutable } from "./claudeCode.ts";
import * as db from "./db.ts";
import { errorMessage, git, tmuxHasSession, tmuxIsIdle } from "./exec.ts";
import { dirname, join, relative } from "node:path";
import { homedir } from "node:os";
import { TERMINAL_READ_TOOLS, TERMINAL_SERVER, terminalServer } from "./terminalTools.ts";
import { REPO_SERVER, REPO_TOOLS, repoServer } from "./repoTools.ts";
import { folderMcpOff, retryLogins } from "./mcp.ts";
import { generateTitle } from "./titles.ts";
import { writeHandoff } from "./handoff.ts";
import { transcript } from "./side.ts";
import { DRAFT_RULE, IMAGE_RULE } from "./prompts.ts";
import { getSettings, updateSettings } from "./settings.ts";
import { sessionMessages } from "./claudeSessions.ts";
import { trackReply, usageFromResult, type LastReply } from "./usage.ts";
import { refreshFrom as refreshLimits } from "./limits.ts";
import { refreshPortkey } from "./portkey.ts";
import { messageContent, readAttachment, saveAttachments } from "./attachments.ts";
import { CHAT_MODES, NEW_CHAT_TITLE, type BackgroundTask, type ApprovalDecision, type ChatMode, type Effort, type ApprovalRequest, type Chat, type AttachmentInput, type ChatCommand, type ChatEntry, type ChatModel, type ChatEntryKind, type ChatStatus, type ContextUsage, type McpServer, type Repo, type Task, type TaskRepo, type TaskStatus } from "./protocol.ts";

/** Close a chat's SDK process after this long without activity (resumed on the next message). */
const IDLE_CLOSE_MS = 15 * 60_000;

/** SDK messages worth keeping in the history. The rest (hooks, progress…) only matter live. */
const STORED_TYPES = new Set(["assistant", "user", "result"]);
// Subagent runs too (started, progress, finished), so their cards can show what they're doing.
const STORED_SYSTEM = new Set(["init", "compact_boundary", "api_retry", "local_command_output", "task_started", "task_progress", "task_notification"]);

/**
 * Commands that only work in Claude Code's own terminal UI (pickers, settings
 * screens, quitting): not offered in the chat box. The session also reports its
 * own list of these, which is added when known.
 */
const TERMINAL_ONLY = new Set([
  "exit", "quit", "config", "settings", "theme", "vim", "terminal-setup", "statusline", "login", "logout",
  "ide", "resume", "permissions", "allowed-tools", "agents", "mcp", "plugin", "plugins", "hooks", "doctor",
  "model", "output-style", "memory", "add-dir", "install-github-app", "bug", "feedback", "upgrade", "release-notes",
  "rename", "export", "copy", "fast", "keybindings", "privacy-settings", "rewind", "status", "tasks", "todos",
  "heapdump", "color", "focus", "auto-mode-setup",
]);

interface Listener {
  entry(chatId: string, entry: ChatEntry): void;
  stream(chatId: string, stream: unknown): void;
  /** Chats, approvals or a task's status changed: push a new snapshot. */
  changed(): void;
  /** A task's first chat got its title: name the task too if it has no real title yet. */
  nameTask(taskId: string, title: string): void;
}

let listener: Listener = { entry() {}, stream() {}, changed() {}, nameTask() {} };
export function setChatListener(l: Listener) {
  listener = l;
}

interface Pending {
  request: ApprovalRequest;
  suggestions: PermissionUpdate[] | undefined;
  input: Record<string, unknown>;
  resolve: (r: PermissionResult) => void;
}

/** A chat's open SDK process. */
interface Live {
  query: Query;
  inbox: Inbox;
  idleTimer: NodeJS.Timeout | null;
  /** Set when we closed it on purpose (idle, removed, stopped): not an error. */
  closing: boolean;
  /** The user pressed Stop: the turn's error result is expected, not a failure. */
  interrupted: boolean;
  /** Commands the session says only work in a terminal. */
  terminalCommands: Set<string>;
  /** Model and context size from Claude's last reply, for the turn's usage row. */
  lastReply: LastReply;
  /** Settings changed while it was busy: close it once the turn ends, to restart with them. */
  restartWhenIdle?: boolean;
  /** Background subagents (and other background work) still running after the turn. */
  background: Map<string, BackgroundTask>;
  /** Where each background command writes its output (from its launch result), by task id. */
  outputs: Map<string, string>;
  /** When each task started (task_started), by task id: how long it's been running. */
  started: Map<string, number>;
}

const live = new Map<string, Live>();
const pending = new Map<string, Pending>();
/** Chats and tasks whose title is being written. */
const namingNow = new Set<string>();

export function naming(): string[] {
  return [...namingNow];
}

/** Runs a title request, marking the chat (and task) as being named meanwhile. */
async function whileNaming<T>(ids: string[], fn: () => Promise<T>): Promise<T> {
  for (const id of ids) namingNow.add(id);
  listener.changed();
  try {
    return await fn();
  } finally {
    for (const id of ids) namingNow.delete(id);
    listener.changed();
  }
}

/** User messages, fed to the SDK one at a time as they're sent. */
class Inbox implements AsyncIterable<SDKUserMessage> {
  private items: SDKUserMessage[] = [];
  private waiting: ((r: IteratorResult<SDKUserMessage>) => void) | null = null;
  private done = false;

  /** A plain message, or content blocks (text plus images and documents). */
  push(content: string | unknown[]) {
    const msg = { type: "user", message: { role: "user", content }, parent_tool_use_id: null } as SDKUserMessage;
    if (this.waiting) {
      this.waiting({ value: msg, done: false });
      this.waiting = null;
    } else this.items.push(msg);
  }

  /** Messages sent but not yet picked up by Claude (queued follow-ups). */
  waitingItems(): number {
    return this.items.length;
  }

  end() {
    this.done = true;
    this.waiting?.({ value: undefined, done: true });
    this.waiting = null;
  }

  [Symbol.asyncIterator](): AsyncIterator<SDKUserMessage> {
    return {
      next: () => {
        const item = this.items.shift();
        if (item) return Promise.resolve({ value: item, done: false });
        if (this.done) return Promise.resolve({ value: undefined, done: true });
        return new Promise((resolve) => (this.waiting = resolve));
      },
    };
  }
}

// ── Public API ──────────────────────────────────────────────────────────────

export function approvals(): ApprovalRequest[] {
  return [...pending.values()].map((p) => p.request);
}

/** The chat behind a tab, created on first use. */
export function openChat(taskId: string, tabKey: string): Chat {
  if (!db.getTask(taskId)) throw new Error("Task not found");
  if (!/^[A-Za-z0-9_:-]{1,64}$/.test(tabKey)) throw new Error("invalid tab key");
  const existing = db.findChat(taskId, tabKey);
  if (existing) return existing;
  const now = new Date().toISOString();
  const chat: Chat = {
    id: randomUUID(),
    taskId,
    tabKey,
    title: null,
    titleByUser: false,
    sessionId: null,
    // Settings → Claude: what new chats start with.
    model: getSettings().defaultModel,
    permissionMode: getSettings().defaultMode,
    effort: getSettings().defaultEffort,
    status: "idle",
    error: null,
    usage: null,
    terminal: null,
    createdAt: now,
    updatedAt: now,
  };
  db.insertChat(chat);
  listener.changed();
  return chat;
}

/**
 * The chat's entries after `afterSeq`, slimmed. With `maxBytes`, only as many as fit in about
 * that much JSON (at least one): the app asks again from the last one until it gets none. One
 * large answer (a long chat, ~4 MB) froze the app's window for over a minute while it took it in.
 */
export function history(chatId: string, afterSeq = 0, maxBytes?: number): ChatEntry[] {
  requireChat(chatId);
  if (!maxBytes) return db.chatHistory(chatId, afterSeq).map(slimEntry);
  // A batch of rows at a time, not the whole chat for every piece.
  const all = db.chatHistory(chatId, afterSeq, 300).map(slimEntry);
  let size = 0;
  let n = 0;
  while (n < all.length && (n === 0 || size + JSON.stringify(all[n]).length <= maxBytes)) {
    size += JSON.stringify(all[n]).length;
    n++;
  }
  return all.slice(0, n);
}

/** The most of one tool result's text the app is sent (it shows 6,000 characters; Copy output takes this much). */
const RESULT_TEXT_MAX = 100_000;

/**
 * What the app needs of a stored entry (the database keeps it whole). A long chat's history
 * was sent in full, and the app froze reading it (a black chat, no clicks) when it ran to tens
 * of MB. Most of it the app never shows:
 * - Claude Code's start-up message ("init", one each time its process starts) lists every
 *   tool, command, skill and server, ~13 KB each; the app only reads its model.
 * - A tool's result: an image read (a screenshot, often MBs) goes without its data, which the
 *   app asks for once the step is opened (resultImage); text past RESULT_TEXT_MAX goes (the app shows 6,000 characters of it).
 * - `tool_use_result`, the tool's own copy of what it did: a Read's whole file again, an Edit's
 *   whole file before it. The app only draws an edit's patch from it.
 */
export function slimEntry(e: ChatEntry): ChatEntry {
  if (e.kind !== "sdk") return e;
  const d = e.data as {
    type?: string; subtype?: string; model?: string; session_id?: string; permissionMode?: string;
    message?: { content?: unknown }; tool_use_result?: unknown;
  };
  if (d?.type === "system" && d.subtype === "init") {
    return { ...e, data: { type: "system", subtype: "init", model: d.model, session_id: d.session_id, permissionMode: d.permissionMode } };
  }
  if (d?.type !== "user" || !Array.isArray(d.message?.content)) return e;
  const content = d.message.content.map((b: unknown) => {
    const block = b as { type?: string; content?: unknown };
    if (block?.type !== "tool_result") return b;
    return { ...block, content: slimResult(block.content) };
  });
  const patch = (d.tool_use_result as { structuredPatch?: unknown } | null | undefined)?.structuredPatch;
  const { tool_use_result: _dropped, ...rest } = d;
  return { ...e, data: { ...rest, message: { ...d.message, content }, ...(patch ? { tool_use_result: { structuredPatch: patch } } : {}) } };
}

function slimResult(content: unknown): unknown {
  const cut = (t: string) => (t.length > RESULT_TEXT_MAX ? t.slice(0, RESULT_TEXT_MAX) : t);
  if (typeof content === "string") return cut(content);
  if (!Array.isArray(content)) return content;
  return content.map((c: unknown) => {
    const part = c as { type?: string; text?: unknown };
    if (part?.type === "image") return { type: "image" };
    if (part?.type === "text" && typeof part.text === "string") return { ...part, text: cut(part.text) };
    return c;
  });
}

/** Image types drawn from a tool's result (the ones Claude itself can see). */
const RESULT_IMAGES = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);

/** An image a tool's result held: the `index`th in the result for `toolUseId`, in entry `seq`. */
export function resultImage(chatId: string, seq: number, toolUseId: string, index: number): { mediaType: string; data: string } {
  const e = db.chatEntry(chatId, seq);
  const blocks = e?.kind === "sdk" ? (e.data as { message?: { content?: unknown } } | null)?.message?.content : null;
  const block = (Array.isArray(blocks) ? blocks : []).find((b) => b?.type === "tool_result" && b.tool_use_id === toolUseId);
  const image = (Array.isArray(block?.content) ? block.content : []).filter((c: { type?: string } | null) => c?.type === "image")[index];
  const source = image?.source as { type?: string; media_type?: string; data?: unknown } | undefined;
  if (source?.type !== "base64" || typeof source.data !== "string" || !source.data) throw new Error("This image wasn't kept with the chat.");
  if (!RESULT_IMAGES.has(source.media_type ?? "")) throw new Error("Not an image the app can show.");
  return { mediaType: source.media_type!, data: source.data };
}

/** Sends a message: starts (or resumes) the agent, or queues it as a follow-up if it's busy. */
/** When each chat was last sent a message (this run only): its current turn's start, for "Working for 3m". */
const lastSent = new Map<string, string>();
export const lastMessageAt = (chatId: string): string | undefined => lastSent.get(chatId);

export function send(chatId: string, text: string, files: AttachmentInput[] = []) {
  const chat = requireChat(chatId);
  const task = db.getTask(chat.taskId);
  if (!task) throw new Error("Task not found");
  if (!existsSync(task.folderPath)) throw new Error("The task's folder is missing.");
  if (!text.trim() && !files.length) throw new Error("Message is empty");
  if (chat.terminal) throw new Error("This chat is open in a terminal. Return it to the chat first.");

  // Working in a completed task again reopens it,
  // and brings its working copies back, which the message waits for (below).
  if (task.completedAt) {
    const back = reopenTask(task.id);
    listener.changed();
    if (task.repos.length) {
      restoring.add(task.id);
      void back
        .catch((err) => console.error("[complete]", errorMessage(err))) // shown in the task's header
        .finally(() => {
          restoring.delete(task.id);
          startQueued();
        });
    }
  }
  // "/model <name>" changes the model for this session in Claude Code; saved on the chat too, so
  // it's still the model when Kuroko restarts the chat (an update, a gateway switch).
  const picked = /^\/model\s+(\S+)\s*$/.exec(text.trim());
  if (picked && !files.length) {
    db.setChatModel(chatId, /^default$/i.test(picked[1]) ? null : picked[1]);
    listener.changed();
  }
  const { saved, bytes } = files.length ? saveAttachments(task.folderPath, files) : { saved: [], bytes: [] };
  record(chatId, "user", saved.length ? { text, attachments: saved } : { text });
  lastSent.set(chatId, new Date().toISOString());
  if (!chat.title && !chat.titleByUser && !chat.sessionId) {
    void autoTitle(chat, `User: ${text.trim() || `(sent ${files.length} file${files.length === 1 ? "" : "s"})`}`);
  }
  const content = saved.length ? messageContent(text, saved, bytes) : text;
  // Over the cap on running agents (Settings → Claude): wait for a free slot.
  const held = queued.get(chatId);
  if (held) {
    held.push(content);
    return;
  }
  if (restoring.has(task.id)) {
    queued.set(chatId, [content]);
    record(chatId, "notice", { message: "Bringing this task's working copies back first." });
    setStatus(chatId, "queued");
    return;
  }
  if (!isActive(chat.status) && atCap()) {
    queued.set(chatId, [content]);
    const cap = getSettings().maxRunning!;
    record(chatId, "notice", {
      message: `Waiting for a free slot: ${cap} agent${cap === 1 ? " is" : "s are"} already working (the limit is in Settings → Claude).`,
    });
    setStatus(chatId, "queued");
    return;
  }
  deliver(chatId, chat, task, [content]);
}

/** Hands messages to the chat's Claude process, starting it if needed. */
function deliver(chatId: string, chat: Chat, task: Task, contents: (string | unknown[])[]) {
  // Settings changed while it had background work: that's done, so it starts again with them now.
  const open = live.get(chatId);
  if (open?.restartWhenIdle && !isActive(chat.status) && !open.background.size && !open.inbox.waitingItems()) close(chatId);
  const session = live.get(chatId) ?? start(chat, task);
  clearIdle(session);
  for (const c of contents) session.inbox.push(c);
  refreshStatus(chatId);
}

// ── The cap on running agents ───────────────────────────────────────────────

/** Chats waiting for a free slot, oldest first, with the messages they'll send. */
const queued = new Map<string, (string | unknown[])[]>();
/** Tasks just reopened by a message, whose working copies are on their way back: its chats wait. */
const restoring = new Set<string>();
/** Set by main.ts (the disk work runs in the task queue). */
let reopenTask: (taskId: string) => Promise<void> = async (taskId) => db.setTaskCompleted(taskId, null);
export function setReopenTask(fn: typeof reopenTask) {
  reopenTask = fn;
}

const isActive = (status: ChatStatus) => status === "running" || status === "needs_approval";

function atCap(): boolean {
  const cap = getSettings().maxRunning;
  return cap !== null && db.listChats().filter((c) => isActive(c.status)).length >= cap;
}

/** Starts waiting chats while there's room (after an agent finishes, or the cap changes). */
export function startQueued() {
  for (const [chatId, contents] of [...queued]) {
    if (atCap()) return;
    const chat = db.getChat(chatId);
    if (chat && restoring.has(chat.taskId)) continue;
    queued.delete(chatId);
    const task = chat && db.getTask(chat.taskId);
    if (!chat || !task || !existsSync(task.folderPath)) {
      if (chat) setStatus(chatId, "idle");
      continue;
    }
    try {
      deliver(chatId, chat, task, contents);
    } catch (err) {
      // Claude Code couldn't be started. Shown in that chat; the ones waiting after it still go.
      const message = errorMessage(err);
      record(chatId, "error", { message });
      setStatus(chatId, "error", message);
    }
  }
}

/** Takes a chat out of the queue (stopped, closed or deleted); true if it was waiting. */
function unqueue(chatId: string): boolean {
  if (!queued.delete(chatId)) return false;
  if (db.getChat(chatId)) setStatus(chatId, "idle");
  return true;
}

// ── Handing over to the terminal ("Open in terminal") ───────────────────────

/**
 * Gets a chat ready to continue in the Claude Code CLI: stops the app's own
 * process for it (two processes must never write one session) and notes how
 * far the session went, so its new messages can be brought back later.
 * The caller opens the terminal and calls `handedOff`.
 */
export async function prepareHandoff(chatId: string): Promise<{ sessionId: string; cwd: string; count: number }> {
  const chat = requireChat(chatId);
  const task = db.getTask(chat.taskId);
  if (!task) throw new Error("Task not found");
  if (!chat.sessionId) throw new Error("Send a message first: there's no Claude session to open yet.");
  if (isActive(chat.status) || chat.status === "queued") {
    throw new Error("Claude is working in this chat. Stop it (or let it finish), then open it in the terminal.");
  }
  close(chatId);
  const count = (await sessionMessages(chat.sessionId, task.folderPath).catch(() => [])).length;
  return { sessionId: chat.sessionId, cwd: task.folderPath, count };
}

/** Chats whose terminal was opened just for them (closed again on return). Lost on restart: then it's kept. */
const ownTerminal = new Set<string>();

export function handedOff(chatId: string, terminal: string, count: number, created: boolean) {
  db.setChatTerminal(chatId, terminal, count);
  if (created) ownTerminal.add(chatId);
  else ownTerminal.delete(chatId);
  watchHandoff(chatId, terminal, false);
  record(chatId, "notice", { message: "Continuing in the terminal with Claude Code. Return here when you're done." });
  listener.changed();
}

/**
 * Takes a chat back from the terminal: copies what happened there into the
 * chat's history; the next message resumes the session in the app.
 */
/**
 * Brings the chat back by itself once Claude Code exits in its terminal (/exit,
 * Ctrl-C twice, or the terminal closed). Checks once a second; only after Claude
 * has been seen running there, so a slow start isn't taken for an exit.
 */
function watchHandoff(chatId: string, terminal: string, seenRunning: boolean) {
  let seen = seenRunning;
  const tick = async () => {
    if (db.getChat(chatId)?.terminal !== terminal) return; // returned by hand, or removed
    const exists = await tmuxHasSession(terminal);
    const idle = exists && (await tmuxIsIdle(terminal));
    if (exists && !idle) seen = true;
    if (!exists || (seen && idle)) {
      if (db.getChat(chatId)?.terminal === terminal) await takeBack(chatId).catch(() => {});
      return;
    }
    setTimeout(() => void tick(), 1000);
  };
  setTimeout(() => void tick(), 1000);
}

export function ownsTerminal(chatId: string): boolean {
  return ownTerminal.has(chatId);
}

export async function takeBack(chatId: string) {
  const chat = requireChat(chatId);
  const task = db.getTask(chat.taskId);
  if (!task || !chat.terminal) return;
  const from = db.chatTerminalFrom(chatId);
  const all = chat.sessionId ? await sessionMessages(chat.sessionId, task.folderPath).catch(() => []) : [];
  const added = all.slice(from);
  db.setChatTerminal(chatId, null, null);
  ownTerminal.delete(chatId);
  record(chatId, "notice", {
    message: added.length
      ? `Back from the terminal. What happened there (${added.length} message${added.length === 1 ? "" : "s"}):`
      : "Back from the terminal (nothing new there).",
  });
  for (const m of added) {
    const msg = m.message as { content?: unknown } | null;
    if (m.type === "user") {
      const content = msg?.content;
      const text =
        typeof content === "string"
          ? content
          : Array.isArray(content)
            ? content.filter((b: { type?: string }) => b.type === "text").map((b: { text?: string }) => b.text ?? "").join("\n")
            : "";
      const hasToolResult = Array.isArray(content) && content.some((b: { type?: string }) => b.type === "tool_result");
      if (hasToolResult) record(chatId, "sdk", { type: "user", message: msg, parent_tool_use_id: m.parent_tool_use_id });
      else if (text.trim() && !text.startsWith("<")) record(chatId, "user", { text, via: "terminal" });
    } else if (m.type === "assistant") {
      record(chatId, "sdk", { type: "assistant", message: msg, parent_tool_use_id: m.parent_tool_use_id, uuid: m.uuid });
    }
  }
  listener.changed();
}

/** An attachment of this chat's task, to show in the app. */
export function attachment(chatId: string, relPath: string) {
  const task = db.getTask(requireChat(chatId).taskId);
  if (!task) throw new Error("Task not found");
  return readAttachment(task.folderPath, relPath);
}

/** Stops the current turn. Waiting approvals are denied; the session stays open for the next message. */
export async function interrupt(chatId: string) {
  requireChat(chatId);
  if (unqueue(chatId)) {
    record(chatId, "notice", { message: "Cancelled: the message won't be sent." });
    return;
  }
  const session = live.get(chatId);
  denyPending(chatId, "The user stopped the agent.");
  if (!session) return;
  session.interrupted = true;
  await session.query.interrupt().catch(() => {});
  record(chatId, "notice", { message: "Stopped." });
}

/**
 * Answers a waiting request. `answers` is for Claude's questions (AskUserQuestion):
 * question text → chosen option label(s) or the user's own answer.
 */
export function respond(chatId: string, requestId: string, decision: ApprovalDecision, message?: string, answers?: Record<string, string>) {
  const p = pending.get(requestId);
  if (!p || p.request.chatId !== chatId) throw new Error("That request is no longer waiting.");
  pending.delete(requestId);
  if (decision === "deny") {
    p.resolve({ behavior: "deny", message: message?.trim() || "The user declined this action." });
  } else {
    p.resolve({
      behavior: "allow",
      updatedInput: answers ? { ...p.input, answers } : p.input,
      ...(decision === "always" && p.suggestions ? { updatedPermissions: p.suggestions } : {}),
    });
  }
  record(chatId, "approval_result", { requestId, decision, message: message ?? null, answers: answers ?? null });
  refreshStatus(chatId);
}

/**
 * Names a chat after its first message, or its conversation so far (in the background).
 * A failure leaves it untitled; retryTitle tries again later.
 */
async function autoTitle(chat: Chat, conversation: string) {
  const task = db.getTask(chat.taskId);
  if (!task) return;
  // One chat per task: whichever chat an untitled task starts with names it.
  const namesTask = task.title === NEW_CHAT_TITLE;
  try {
    const title = await whileNaming(namesTask ? [chat.id, task.id] : [chat.id], () =>
      generateTitle(conversation, task.folderPath, chat.model ?? getSettings().defaultModel),
    );
    const now = db.getChat(chat.id);
    if (!title || !now || now.titleByUser) return;
    db.setChatTitle(chat.id, title, false);
    listener.changed();
    listener.nameTask(chat.taskId, title);
  } catch (err) {
    console.error("[titles]", errorMessage(err));
  }
}

/** Chats whose title was retried, and when: a failing gateway isn't asked again for 10 minutes. */
const titleRetried = new Map<string, number>();
const RETRY_TITLE_MS = 10 * 60_000;

/**
 * Names a chat that has a conversation but no title: the title asked for with its first
 * message failed (a gateway refused every model, the key was briefly refused, the daemon
 * restarted meanwhile), so it would show as "Untitled chat" for good. Tried after each
 * turn and at start-up, at most every 10 minutes per chat.
 */
async function retryTitle(chatId: string): Promise<void> {
  const chat = db.getChat(chatId);
  if (!chat || chat.title || chat.titleByUser || namingNow.has(chatId)) return;
  const last = titleRetried.get(chatId);
  if (last && Date.now() - last < RETRY_TITLE_MS) return;
  const summary = conversationSummary(chatId);
  if (!summary) return;
  titleRetried.set(chatId, Date.now());
  await autoTitle(chat, summary);
}

/** A fresh title from the conversation so far (the user's messages and Claude's latest reply). */
export async function regenerateTitle(chatId: string): Promise<string | null> {
  const chat = requireChat(chatId);
  const task = db.getTask(chat.taskId);
  if (!task) throw new Error("Task not found");
  const summary = conversationSummary(chatId);
  if (!summary) throw new Error("There's nothing in this chat to name it after yet.");
  const title = await whileNaming([chatId], () => generateTitle(summary, task.folderPath, chat.model ?? getSettings().defaultModel));
  if (title) {
    db.setChatTitle(chatId, title, false);
    listener.changed();
  }
  return title;
}

/**
 * "Continue in new chat": a handoff note from this chat's conversation (its most
 * recent part) and the task's uncommitted changes, for a new chat to start from.
 */
export async function handoff(chatId: string): Promise<string> {
  const chat = requireChat(chatId);
  const task = db.getTask(chat.taskId);
  if (!task) throw new Error("Task not found");
  const talk = transcript(chatId, 24_000);
  if (!talk.trim()) throw new Error("There's nothing in this chat to hand over yet.");
  const changes: string[] = [];
  for (const tr of task.repos) {
    if (!existsSync(tr.worktreePath)) continue;
    const name = db.getRepo(tr.repoId)?.name ?? tr.repoId;
    const status = await git(tr.worktreePath, "status", "--short").catch(() => "");
    const stat = await git(tr.worktreePath, "diff", "--stat", "HEAD").catch(() => "");
    if (status.trim()) changes.push(`### ${name}\n${status.trim()}\n${stat.trim()}`.slice(0, 3000));
  }
  const material = [
    `<conversation>\n${talk}\n</conversation>`,
    `<uncommitted_changes>\n${changes.join("\n\n") || "(none)"}\n</uncommitted_changes>`,
  ].join("\n\n");
  return writeHandoff(material, task.folderPath, chat.model ?? getSettings().defaultModel);
}

/** A task's title from its conversations: the main chat, or else the first chat with messages. */
export async function regenerateTaskTitle(taskId: string): Promise<string> {
  const task = db.getTask(taskId);
  if (!task) throw new Error("Task not found");
  const chats = db.chatsOfTask(taskId).sort((a, b) => (a.tabKey === "main" ? -1 : b.tabKey === "main" ? 1 : 0));
  const summary = chats.map((c) => conversationSummary(c.id)).find(Boolean);
  if (!summary) throw new Error("This task has no conversation to name it after yet.");
  const title = await whileNaming([taskId], () => generateTitle(summary, task.folderPath, chats[0]?.model ?? getSettings().defaultModel));
  if (!title) throw new Error("Couldn't come up with a title. Try again.");
  return title;
}

function conversationSummary(chatId: string): string {
  const parts: string[] = [];
  let lastReply = "";
  for (const e of db.chatHistory(chatId)) {
    if (e.kind === "user" && parts.length < 4) parts.push(`User: ${(e.data as { text: string }).text.slice(0, 600)}`);
    const d = e.data as { type?: string; parent_tool_use_id?: string | null; message?: { content?: unknown } };
    if (e.kind === "sdk" && d.type === "assistant" && !d.parent_tool_use_id && Array.isArray(d.message?.content)) {
      const t = (d.message.content as { type: string; text?: string }[]).filter((b) => b.type === "text").map((b) => b.text).join(" ");
      if (t.trim()) lastReply = t;
    }
  }
  if (!parts.length) return "";
  if (lastReply) parts.push(`Agent: ${lastReply.slice(0, 600)}`);
  return parts.join("\n\n");
}

/**
 * The slash commands this chat's agent understands (skills, custom commands,
 * built-ins). Starts its process if needed: that costs no tokens until a
 * message is sent, and the process is then ready for one.
 */
export async function commands(chatId: string): Promise<ChatCommand[]> {
  const session = ensureLive(chatId);
  const list = await session.query.supportedCommands();
  const hidden = session.terminalCommands;
  return list
    .filter((c) => !c.name.startsWith("_") && !TERMINAL_ONLY.has(c.name) && !hidden.has(c.name))
    .map((c) => ({ name: c.name, description: c.description, argumentHint: c.argumentHint, aliases: c.aliases, builtin: c.builtin }));
}

// ── MCP servers (/mcp) ──────────────────────────────────────────────────────

/** The chat's MCP servers and their state (the app's own terminal tools left out). */
export async function mcpServers(chatId: string, ifRunning = false): Promise<McpServer[] | null> {
  // The status line only asks a chat that's already running: no process is started for it.
  if (ifRunning && !live.has(chatId)) return null;
  const q = ensureLive(chatId).query;
  const list = await q.mcpServerStatus();
  retryLogins(q, chatId, list);
  return list
    .filter((s) => s.name !== TERMINAL_SERVER)
    .map((s) => {
      const c = s.config as { url?: string; command?: string; args?: string[] } | undefined;
      return {
        name: s.name,
        status: s.status,
        error: s.error ?? null,
        scope: s.scope ?? s.source ?? null,
        target: c?.url ?? (c?.command ? [c.command, ...(c.args ?? [])].join(" ") : null),
        tools: s.tools?.length ?? 0,
      };
    });
}

/** The chat's Claude Code (started if it isn't running), e.g. to log in to one of its servers. */
export function liveQuery(chatId: string) {
  return ensureLive(chatId).query;
}

export async function mcpReconnect(chatId: string, name: string) {
  await ensureLive(chatId).query.reconnectMcpServer(name);
}

export async function mcpToggle(chatId: string, name: string, enabled: boolean) {
  await ensureLive(chatId).query.toggleMcpServer(name, enabled);
  // Settings → MCP: "All tasks": the same for every task, new ones too.
  if (getSettings().mcpScope === "all") setMcpEverywhere(name, enabled, chatId);
}

/**
 * Turns a server off or on in every task ("All tasks"): kept in Kuroko's settings (each chat
 * that starts applies it to its folder), and applied now to the chats already running.
 */
export function setMcpEverywhere(name: string, enabled: boolean, except?: string) {
  const off = getSettings().mcpOff;
  updateSettings({ mcpOff: enabled ? off.filter((n) => n !== name) : [...off, name] });
  for (const [id, session] of live) if (id !== except) void session.query.toggleMcpServer(name, enabled).catch(() => {});
  console.log(`[mcp] a server turned ${enabled ? "on" : "off"} for every task (${live.size} chat(s) running)`);
}

/**
 * "All tasks": a chat starting makes its folder match Kuroko's list, changing only what differs
 * (each change writes Claude Code's config, which restarts idle chats: so none once it matches).
 * Waits for Claude Code to have its servers first (no message is sent, so no tokens).
 */
async function applyMcpEverywhere(q: Query, folder: string) {
  const s = getSettings();
  if (s.mcpScope !== "all") return;
  const want = new Set(s.mcpOff);
  const have = new Set(folderMcpOff(folder));
  const changes = [...[...want].filter((n) => !have.has(n)).map((n) => [n, false] as const), ...[...have].filter((n) => !want.has(n)).map((n) => [n, true] as const)];
  if (!changes.length) return;
  const known = new Set((await q.mcpServerStatus().catch(() => [])).map((x) => x.name));
  let done = 0;
  for (const [name, enabled] of changes) {
    if (!known.has(name)) continue; // not set up in this folder
    await q.toggleMcpServer(name, enabled).then(() => done++, () => {});
  }
  if (done) console.log(`[mcp] a chat's folder matched to the servers off in every task: ${done} change(s)`);
}

/**
 * What fills the chat's context window, as /context shows it: per kind (system prompt, tools,
 * MCP tools, memory files, skills, messages…), and the MCP servers whose tools take the most.
 * Claude Code's own estimate from the last reply ("summary"): no extra requests to the model.
 * Sizes only, never what the messages say.
 */
export async function contextUsage(chatId: string): Promise<ContextUsage> {
  const r = await ensureLive(chatId).query.getContextUsage({ detail: "summary" });
  const servers = new Map<string, number>();
  for (const t of r.mcpTools ?? []) if (t.isLoaded !== false) servers.set(t.serverName, (servers.get(t.serverName) ?? 0) + t.tokens);
  return {
    model: r.model,
    totalTokens: r.totalTokens,
    maxTokens: r.rawMaxTokens || r.maxTokens,
    categories: r.categories.flatMap((c) => (c.kind === "deferred" || c.tokens <= 0 ? [] : [{ id: c.id ?? null, name: c.name, tokens: c.tokens, kind: c.kind }])),
    mcpServers: [...servers].map(([name, tokens]) => ({ name, tokens })).sort((a, b) => b.tokens - a.tokens),
  };
}

/** The models this chat can use, as Claude Code lists them (first: its default). */
export async function models(chatId: string): Promise<ChatModel[]> {
  const list = await ensureLive(chatId).query.supportedModels();
  return list.map((m) => ({
    value: m.value,
    displayName: m.displayName,
    description: m.description,
    efforts: m.supportsEffort ? (m.supportedEffortLevels ?? []) : [],
    supportsAutoMode: m.supportsAutoMode ?? false,
  }));
}

/** Changes how tool use is approved; a running session switches straight away. */
export async function setMode(chatId: string, mode: ChatMode) {
  requireChat(chatId);
  const session = live.get(chatId);
  let now: string | undefined = mode;
  if (session) now = (await session.query.setPermissionMode(mode))?.mode ?? mode;
  db.setChatMode(chatId, isChatMode(now) ? now : mode);
  listener.changed();
}

/** Changes the reasoning effort (null: the model's default), from the next reply. */
export async function setEffort(chatId: string, effort: Effort | null) {
  requireChat(chatId);
  db.setChatEffort(chatId, effort);
  listener.changed();
  await live.get(chatId)?.query.applyFlagSettings({ effortLevel: effort });
}

const isChatMode = (m: unknown): m is ChatMode => CHAT_MODES.includes(m as ChatMode);

/** Picks the chat's model (null: Claude Code's default). A running session switches from its next reply. */
export async function setModel(chatId: string, model: string | null) {
  requireChat(chatId);
  db.setChatModel(chatId, model);
  listener.changed();
  await live.get(chatId)?.query.setModel(model ?? undefined);
}

/**
 * Settings changed. A running Claude Code process only reads them at start, so
 * idle chats close now and busy ones after their current reply; the next
 * message resumes the session with the new settings (history kept, no cost).
 */
export function applySettings() {
  for (const [chatId, session] of [...live]) {
    // Not while its background work runs (a subagent, a dev server): closing would end that too.
    if (db.getChat(chatId)?.status === "idle" && !session.inbox.waitingItems() && !session.background.size) close(chatId);
    else session.restartWhenIdle = true;
  }
}

function projectFolder(task: Task): string[] | undefined {
  const project = task.projectId ? db.getProject(task.projectId) : undefined;
  return project && existsSync(project.folderPath) ? [project.folderPath] : undefined;
}

/** The chat's process, started (without sending anything, so no tokens) if it isn't running. */
function ensureLive(chatId: string): Live {
  const chat = requireChat(chatId);
  const task = db.getTask(chat.taskId);
  if (!task) throw new Error("Task not found");
  let session = live.get(chatId);
  if (!session) {
    session = start(chat, task);
    armIdle(chatId, session);
  }
  return session;
}

export function rename(chatId: string, title: string) {
  requireChat(chatId);
  const t = title.trim().slice(0, 120);
  db.setChatTitle(chatId, t || null, !!t);
  listener.changed();
}

/** Its tab was closed: end the agent process but keep the history (the tab can come back later). */
export function closeChat(chatId: string) {
  const chat = requireChat(chatId);
  close(chatId);
  db.touchChat(chatId); // "recently closed" is sorted by this
  listener.changed();
  if (isActive(chat.status) || chat.status === "queued") {
    record(chatId, "notice", { message: "Stopped: the chat was closed." });
    setStatus(chatId, "idle");
  }
}

/** Deletes a chat and its history (the Claude session file stays in ~/.claude). */
export function remove(chatId: string) {
  requireChat(chatId);
  close(chatId);
  db.deleteChat(chatId);
  listener.changed();
}

/** Ends every chat process of a task (before it's removed or moved: its folder changes). */
export function closeTask(taskId: string) {
  for (const chat of db.chatsOfTask(taskId)) close(chat.id);
}

/** After a daemon restart nothing is running any more: say so in the chats that were busy. */
export function recover() {
  // Chats still in a terminal: keep watching for Claude to exit there.
  for (const chat of db.listChats()) {
    if (chat.terminal) {
      const terminal = chat.terminal;
      // If Claude isn't running there now, it exited while the daemon was down: return at once.
      watchHandoff(chat.id, terminal, true);
    }
  }
  for (const chat of db.listChats()) {
    if (isActive(chat.status) || chat.status === "queued") {
      db.appendChatEntry(chat.id, "notice", { message: "Interrupted: the background process restarted." });
      db.setChatStatus(chat.id, "idle");
    }
  }
  for (const task of db.listTasks()) syncTaskStatus(task);
  // Chats left untitled by a failed title request: name them, one at a time, once started up.
  setTimeout(async () => {
    for (const chat of db.listChats()) if (chat.sessionId && !chat.title && !chat.titleByUser) await retryTitle(chat.id);
  }, 5000);
}

/** Any open chat process (for reading the plan's limits without starting one). */
export function anyOpenQuery(): Query | null {
  for (const s of live.values()) if (!s.closing) return s.query;
  return null;
}

export function shutdownAll() {
  for (const id of [...live.keys()]) close(id);
}

// ── Running the agent ───────────────────────────────────────────────────────

function start(chat: Chat, task: Task): Live {
  const inbox = new Inbox();
  const chatId = chat.id;
  const q = query({
    prompt: inbox,
    options: {
      ...claudeExecutable(),
      cwd: task.folderPath,
      // The project folder (its shared CLAUDE.md and docs/) counts as part of the
      // workspace: reading it never asks; changes follow the chat's mode, like the task's files.
      additionalDirectories: projectFolder(task),
      resume: chat.sessionId ?? undefined,
      model: chat.model ?? undefined,
      // Compact sooner than the model's full window, if set (Settings → Claude).
      ...(getSettings().compactAt ? { settings: { autoCompactWindow: getSettings().compactAt! } } : {}),
      includePartialMessages: true,
      // Show a summary of Claude's thinking: Claude Code asks for it without text by
      // default, so "Thought" opened onto nothing. Only what's shown changes, not the thinking.
      extraArgs: { "thinking-display": "summarized" },
      permissionMode: chat.permissionMode,
      effort: chat.effort ?? undefined,
      // The task's terminals: reading them is allowed, running commands asks first.
      // A line about repos on top of Claude Code's own prompt (CLAUDE.md alone wasn't enough:
      // agents went searching the disk with find). Small, and cached with the rest.
      systemPrompt: { type: "preset", preset: "claude_code", append: REPO_PROMPT },
      // The app's own tools: the task's terminals, and use_repo (a working copy of a repo for this task).
      mcpServers: { [TERMINAL_SERVER]: terminalServer(task.id), [REPO_SERVER]: repoServer(task.id) },
      allowedTools: [...TERMINAL_READ_TOOLS, ...REPO_TOOLS],
      env: { ...process.env, PORT: String(task.port) },
      canUseTool: async (toolName, input, opts) => {
        // An edit to the user's own checkout of a repo: turned back, pointing to the task's copy.
        const elsewhere = await redirectEdit(chatId, task.id, toolName, input);
        if (elsewhere) return { behavior: "deny", message: elsewhere };
        // Reading code in a repo outside the task (e.g. the user's checkout, to see how it's
        // done there): allowed without asking. Other files outside still ask (keys, dotfiles…).
        if (await readsRepoCode(toolName, input)) return { behavior: "allow", updatedInput: input };
        // Stopped or closed during the checks above: nobody is waiting for an answer any more.
        if (opts.signal.aborted || live.get(chatId) !== session) return { behavior: "deny", message: "Cancelled." };
        return new Promise<PermissionResult>((resolve) => {
          const request: ApprovalRequest = {
            requestId: randomUUID(),
            chatId,
            toolName,
            toolUseId: opts.toolUseID,
            input,
            title: opts.title ?? null,
            description: opts.description ?? null,
            canAlwaysAllow: !opts.suppressAlwaysAllowRule && !!opts.suggestions?.length,
            blockedPath: opts.blockedPath ?? null,
          };
          pending.set(request.requestId, { request, suggestions: opts.suggestions, input, resolve });
          opts.signal.addEventListener("abort", () => {
            if (pending.delete(request.requestId)) {
              record(chatId, "approval_result", { requestId: request.requestId, decision: "cancelled", message: null });
              refreshStatus(chatId);
            }
            resolve({ behavior: "deny", message: "Cancelled." });
          });
          record(chatId, "approval", request);
          setStatus(chatId, "needs_approval");
        });
      },
    },
  });

  const session: Live = { query: q, inbox, idleTimer: null, closing: false, interrupted: false, terminalCommands: new Set(), lastReply: { model: null, contextTokens: null }, background: new Map(), outputs: new Map(), started: new Map() };
  live.set(chatId, session);
  void applyMcpEverywhere(q, task.folderPath).catch(() => {});
  void pump(chatId, session);
  return session;
}

async function pump(chatId: string, session: Live) {
  try {
    for await (const msg of session.query) handle(chatId, session, msg);
    if (!session.closing && db.getChat(chatId)?.status !== "idle") setStatus(chatId, "idle");
  } catch (err) {
    if (!session.closing && db.getChat(chatId)) {
      const message = errorMessage(err);
      record(chatId, "error", { message });
      setStatus(chatId, "error", message);
    }
  } finally {
    if (live.get(chatId) === session) live.delete(chatId);
    clearIdle(session);
    // Its background subagents went with it: the task stops showing them as working.
    if (session.background.size) {
      const chat = db.getChat(chatId);
      const task = chat && db.getTask(chat.taskId);
      if (task) syncTaskStatus(task);
      listener.changed();
    }
    denyPending(chatId, "The agent stopped.");
  }
}

function handle(chatId: string, session: Live, msg: SDKMessage) {
  const sessionId = (msg as { session_id?: string }).session_id;
  if (sessionId && db.getChat(chatId)?.sessionId !== sessionId) {
    db.setChatSession(chatId, sessionId);
    listener.changed();
  }
  // Claude carrying on by itself (a background subagent finished and it's replying): working
  // again, so the task shows it and the reply's end is noticed (unread, chime) like any other.
  if ((msg.type === "assistant" || msg.type === "stream_event") && msg.parent_tool_use_id === null && !session.closing) {
    const status = db.getChat(chatId)?.status;
    if (status === "idle" || status === "error") {
      clearIdle(session);
      setStatus(chatId, "running");
    }
  }

  // Claude can change mode itself (e.g. leaving plan mode once the plan is approved).
  if (msg.type === "system" && msg.subtype === "status" && isChatMode(msg.permissionMode)) {
    if (db.getChat(chatId)?.permissionMode !== msg.permissionMode) {
      db.setChatMode(chatId, msg.permissionMode);
      listener.changed();
    }
  }
  if (msg.type === "system" && msg.subtype === "init") {
    for (const c of msg.terminal_slash_commands ?? []) session.terminalCommands.add(c);
  }
  // A command started in the background says where its output goes: kept, to show it.
  if (msg.type === "user") {
    const content = (msg.message as { content?: unknown }).content;
    for (const block of Array.isArray(content) ? content : []) {
      if ((block as { type?: string }).type !== "tool_result") continue;
      const inner = (block as { content?: unknown }).content;
      const text = typeof inner === "string" ? inner : Array.isArray(inner) ? inner.map((c) => (c as { text?: string }).text ?? "").join("\n") : "";
      const m = /in background with ID: (\S+?)\.? Output is being written to: (\S+)/.exec(text);
      if (m) {
        session.outputs.set(m[1], m[2]);
        const task = session.background.get(m[1]);
        if (task && !task.outputFile) {
          task.outputFile = m[2];
          listener.changed();
        }
      }
    }
  }
  // What's still running in the background (subagents Claude started): the full set each time.
  if (msg.type === "system" && msg.subtype === "task_started" && msg.task_id && !session.started.has(msg.task_id)) {
    session.started.set(msg.task_id, Date.now());
  }
  if (msg.type === "system" && msg.subtype === "background_tasks_changed") {
    const now = new Map(
      msg.tasks
        .filter((t) => !t.ambient)
        .map((t) => {
          const startedAt = session.background.get(t.task_id)?.startedAt ?? session.started.get(t.task_id) ?? Date.now();
          return [t.task_id, { taskId: t.task_id, type: t.task_type, description: t.description, outputFile: session.outputs.get(t.task_id), startedAt }] as const;
        }),
    );
    // Ended ones: their start times go too.
    for (const id of session.started.keys()) if (!now.has(id) && session.background.has(id)) session.started.delete(id);
    const before = session.background.size;
    const changed = now.size !== before || [...now.keys()].some((id) => !session.background.has(id));
    session.background = now;
    if (changed) {
      // The task shows as working while they run, though the chat itself is free.
      const chat = db.getChat(chatId);
      const task = chat && db.getTask(chat.taskId);
      if (task) syncTaskStatus(task);
      listener.changed();
    }
    // Not closed for being idle while they work; once they've finished, the usual timer.
    if (now.size) clearIdle(session);
    else if (before && db.getChat(chatId)?.status === "idle") armIdle(chatId, session);
  }
  if (msg.type === "stream_event") {
    // Only the main agent's output streams into the chat; subagents show up in their tool card.
    if (msg.parent_tool_use_id === null) listener.stream(chatId, msg.event);
    return;
  }
  if (STORED_TYPES.has(msg.type) || (msg.type === "system" && STORED_SYSTEM.has(msg.subtype))) {
    // Our own messages are already stored as "user" entries; keep only tool results.
    if (msg.type === "user" && !hasToolResult(msg)) return;
    // A stopped turn ends with an error result; mark it so it isn't shown as a failure.
    const stopped = msg.type === "result" && msg.is_error && session.interrupted;
    record(chatId, "sdk", stopped ? { ...msg, ao_interrupted: true } : msg.type === "user" ? slimToolResult(msg) : msg);
  }
  trackReply(session.lastReply, msg);
  if (msg.type === "result") {
    recordUsage(chatId, session, msg);
    // A turn finished. Another queued message may follow; otherwise wait for one.
    const stopped = session.interrupted;
    session.interrupted = false;
    if (msg.is_error && !stopped) {
      const message = "errors" in msg && msg.errors?.length ? msg.errors.join("\n") : `The run ended with "${msg.subtype}".`;
      setStatus(chatId, "error", message);
    } else refreshStatus(chatId, "idle");
    armIdle(chatId, session);
    if (!msg.is_error) void retryTitle(chatId);
    if (session.restartWhenIdle && !session.inbox.waitingItems() && !hasPending(chatId) && !session.background.size) close(chatId);
  }
}

/**
 * Stores the turn's tokens, cost and time for the status line. The context size
 * from Claude's last reply is then replaced by the SDK's own report (what
 * /context shows), asked for while the process is still open.
 */
function recordUsage(chatId: string, session: Live, msg: SDKMessage) {
  const chat = db.getChat(chatId);
  if (!chat) return;
  const id = db.insertUsage(chatId, chat.taskId, usageFromResult(msg, session.lastReply));
  refreshLimits(session.query);
  refreshPortkey();
  session.query
    .getContextUsage({ detail: "summary" })
    .then((c) => {
      if (!db.getChat(chatId) || !c.maxTokens) return;
      db.setUsageContext(id, c.totalTokens, c.maxTokens);
      listener.changed();
    })
    .catch(() => {}); // Closed meanwhile: the estimate from the last reply stays.
}

function hasToolResult(msg: SDKMessage): boolean {
  const content = (msg as SDKUserMessage).message?.content;
  return Array.isArray(content) && content.some((b) => (b as { type?: string }).type === "tool_result");
}

function close(chatId: string) {
  unqueue(chatId);
  denyPending(chatId, "The chat was closed.");
  const session = live.get(chatId);
  if (!session) return;
  session.closing = true;
  live.delete(chatId);
  clearIdle(session);
  session.inbox.end();
  session.query.close();
}

/**
 * Stops one subagent (or other task) the chat's agent started, by the SDK's task id.
 * The rest of the chat carries on; the SDK reports it as stopped.
 */
export async function stopTask(chatId: string, taskId: string) {
  const session = live.get(chatId);
  if (!session) throw new Error("That chat isn't running, so there's nothing to stop.");
  await session.query.stopTask(taskId);
}

/** How many background subagents (or other background tasks) a chat has running. */
export function backgroundCount(chatId: string): number {
  return live.get(chatId)?.background.size ?? 0;
}

/**
 * The end of a background command's output (at most `bytes`), while it's running. Only a
 * file a command of this chat said it writes to (never any other path).
 */
export function taskOutput(chatId: string, taskId: string, bytes = 64_000): { text: string; size: number } | null {
  const file = live.get(chatId)?.outputs.get(taskId);
  if (!file) return null;
  try {
    const size = statSync(file).size;
    const start = Math.max(0, size - bytes);
    const fd = openSync(file, "r");
    try {
      const buf = Buffer.alloc(size - start);
      readSync(fd, buf, 0, buf.length, start);
      // Starting mid-file: drop the partial first line.
      const text = buf.toString("utf8");
      return { text: start > 0 ? text.slice(text.indexOf("\n") + 1) : text, size };
    } finally {
      closeSync(fd);
    }
  } catch {
    return { text: "", size: 0 };
  }
}

/**
 * How many background subagents a chat has running: work that ends with a reply. Background
 * commands (a dev server, a watcher) and monitors can run for hours, so they don't count.
 */
export function backgroundAgentCount(chatId: string): number {
  let n = 0;
  for (const t of live.get(chatId)?.background.values() ?? []) if (/^(local_agent|local_workflow|remote_agent)$/.test(t.type ?? "")) n++;
  return n;
}

/** The chat's background work still running, as Claude Code last listed it. */
export function backgroundTasks(chatId: string): BackgroundTask[] {
  return [...(live.get(chatId)?.background.values() ?? [])];
}

function armIdle(chatId: string, session: Live) {
  clearIdle(session);
  if (session.background.size) return; // background subagents still working: not idle
  session.idleTimer = setTimeout(() => {
    if (live.get(chatId) === session && !hasPending(chatId)) close(chatId);
  }, IDLE_CLOSE_MS);
}

function clearIdle(session: Live) {
  if (session.idleTimer) clearTimeout(session.idleTimer);
  session.idleTimer = null;
}

function denyPending(chatId: string, message: string) {
  for (const [id, p] of pending) {
    if (p.request.chatId !== chatId) continue;
    pending.delete(id);
    p.resolve({ behavior: "deny", message, interrupt: true });
    if (db.getChat(chatId)) record(chatId, "approval_result", { requestId: id, decision: "cancelled", message });
  }
}

const hasPending = (chatId: string) => [...pending.values()].some((p) => p.request.chatId === chatId);

// ── Status ──────────────────────────────────────────────────────────────────

/** After an approval is answered: back to running (or `fallback` once the turn is over). */
function refreshStatus(chatId: string, fallback: ChatStatus = "running") {
  setStatus(chatId, hasPending(chatId) ? "needs_approval" : fallback);
}

function setStatus(chatId: string, status: ChatStatus, error: string | null = null) {
  const chat = db.getChat(chatId);
  if (!chat) return;
  if (chat.status !== status || chat.error !== error) db.setChatStatus(chatId, status, error);
  const task = db.getTask(chat.taskId);
  if (task) syncTaskStatus(task);
  listener.changed();
  // An agent stopped working: a waiting chat may take its slot.
  if (isActive(chat.status) && !isActive(status) && queued.size) startQueued();
}

/**
 * A task shows its busiest chat: needs approval, then running (or background subagents
 * still working after the turn; not background commands, which the sidebar lists on
 * their own line), then waiting for a slot, then error.
 */
function syncTaskStatus(task: Task) {
  const chats = db.chatsOfTask(task.id);
  const statuses = new Set(chats.map((c) => c.status));
  let status: TaskStatus;
  if (!existsSync(task.folderPath)) status = "error";
  else if (statuses.has("needs_approval")) status = "needs_approval";
  else if (statuses.has("running") || chats.some((c) => backgroundAgentCount(c.id) > 0)) status = "running";
  else if (statuses.has("queued")) status = "queued";
  else if (statuses.has("error")) status = "error";
  else status = task.status === "done" ? "done" : "idle";
  if (status !== task.status) db.setTaskStatus(task.id, status);
}

// ── Helpers ─────────────────────────────────────────────────────────────────

// ── The safety net: edits belong in the task's copies ───────────────────────

const EDIT_TOOLS = new Set(["Edit", "Write", "MultiEdit", "NotebookEdit"]);

const REPO_PROMPT =
  "You are running in Kuroko, where each task works on its own copies of repos. Whenever the work involves a repo " +
  "(the user names a repo, project or app, or you'd otherwise look for one on disk), call the use_repo tool first " +
  "with that name: it finds the repo (cloning it if needed), gives this task its own copy, and returns the folder to " +
  "work in. Don't search the disk for repos, and never edit the user's own checkout. " +
  DRAFT_RULE +
  IMAGE_RULE;

/**
 * An agent editing a file in a git repo outside the task (usually the user's own
 * checkout, found in ~/projects): the repo is attached to the task (its own copy,
 * registered with the app if new), and the edit is turned back with the same path in
 * that copy, so the agent redoes it there. Null: not that case (the normal approval
 * rules apply).
 */
async function redirectEdit(chatId: string, taskId: string, toolName: string, input: Record<string, unknown>): Promise<string | null> {
  if (!EDIT_TOOLS.has(toolName)) return null;
  const path = (input.file_path ?? input.notebook_path) as string | undefined;
  if (typeof path !== "string" || !path.startsWith("/")) return null;
  const task = db.getTask(taskId);
  if (!task) return null;
  const inside = (dir: string) => path === dir || path.startsWith(dir + "/");
  const project = task.projectId ? db.getProject(task.projectId) : undefined;
  if (inside(task.folderPath) || (project && inside(project.folderPath))) return null;
  // The repo the file is in (for a new file, the nearest folder that exists).
  let dir = dirname(path);
  while (dir !== "/" && !existsSync(dir)) dir = dirname(dir);
  const root = await git(dir, "rev-parse", "--show-toplevel").catch(() => "");
  if (!root || root === task.folderPath || root.startsWith(task.folderPath + "/")) return null;
  try {
    const { repo, tr, added } = await useRepoFor(taskId, root);
    const there = join(tr.worktreePath, relative(root, path));
    record(chatId, "notice", {
      message: `${added ? `Added ${repo.name} to this task` : `${repo.name} is already in this task`}: its edits go to the task's own copy, not your checkout at ${repo.repoPath}.`,
    });
    return (
      `Not there: ${root} is the user's own checkout of ${repo.name}, which agents don't edit. ` +
      `This task ${added ? "now has" : "has"} its own copy at ${tr.worktreePath}. Make the same change to ${there} instead, ` +
      `and do all your work on ${repo.name} in ${tr.worktreePath} from now on (builds and commits too).`
    );
  } catch (err) {
    console.error("[repos] couldn't attach", root, errorMessage(err));
    return null; // fall back to asking the user
  }
}

const READ_TOOLS = new Set(["Read", "Grep", "Glob", "LS"]);

/** A read-only tool looking inside a git repository (code, not the user's private files). */
async function readsRepoCode(toolName: string, input: Record<string, unknown>): Promise<boolean> {
  if (!READ_TOOLS.has(toolName)) return false;
  const path = (input.file_path ?? input.path) as string | undefined;
  if (typeof path !== "string" || !path.startsWith("/")) return false;
  // A folder is looked at itself: the repo's own root is in the repo.
  let dir = statSync(path, { throwIfNoEntry: false })?.isDirectory() ? path : dirname(path);
  while (dir !== "/" && !existsSync(dir)) dir = dirname(dir);
  const root = await git(dir, "rev-parse", "--show-toplevel").catch(() => "");
  // A repo at the home folder itself (dotfiles managed with git) doesn't count.
  return !!root && root !== homedir() && root !== "/";
}

/** Set by main.ts (attaching a repo changes the task: it runs in the task queue and refreshes the app). */
let useRepoFor: (taskId: string, spec: string) => Promise<{ repo: Repo; tr: TaskRepo; added: boolean }> = () =>
  Promise.reject(new Error("Not ready"));
export function setUseRepoFor(fn: typeof useRepoFor) {
  useRepoFor = fn;
}

function record(chatId: string, kind: ChatEntryKind, data: unknown) {
  listener.entry(chatId, db.appendChatEntry(chatId, kind, data));
}

function requireChat(chatId: string): Chat {
  const chat = db.getChat(chatId);
  if (!chat) throw new Error("Chat not found");
  return chat;
}
