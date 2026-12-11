// Tools that let a chat's agent use its task's terminals (the tmux sessions
// shown as terminal tabs): see what's in them, and run a command in one, for
// example to check a dev server's output or restart it.
//
// Reading is allowed without asking. Running a command or pressing Ctrl-C asks
// for approval like any other action (they're not in the allowed list).

import { createSdkMcpServer, tool } from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";
import * as db from "./db.ts";
import { EXTRA_SEPARATOR, taskSessions, tmux } from "./exec.ts";
import type { Task } from "./protocol.ts";

export const TERMINAL_SERVER = "terminals";
/** Tools that run without approval. */
export const TERMINAL_READ_TOOLS = [`mcp__${TERMINAL_SERVER}__list`, `mcp__${TERMINAL_SERVER}__read`];

/** Told when Claude runs a command in a terminal (the app marks the tab if it's out of sight). */
let onRan: (taskId: string, session: string, command: string) => void = () => {};
export function setTerminalRanListener(fn: typeof onRan) {
  onRan = fn;
}

/** "Terminal", "Terminal 2"…: the names the app shows on the tabs. */
function terminalName(task: Task, session: string): string {
  return session === task.tmuxSession ? "Terminal" : `Terminal ${session.slice(task.tmuxSession.length + EXTRA_SEPARATOR.length)}`;
}

async function resolve(taskId: string, name: string | undefined): Promise<{ task: Task; session: string }> {
  const task = db.getTask(taskId);
  if (!task) throw new Error("Task not found");
  const sessions = await taskSessions(task);
  const wanted = (name ?? "Terminal").trim().toLowerCase();
  const session = sessions.find((s) => terminalName(task, s).toLowerCase() === wanted || s === name);
  if (!session) throw new Error(`No terminal called "${name}". Use the list tool to see the terminals.`);
  return { task, session };
}

async function capture(session: string, lines: number): Promise<string> {
  // -J joins wrapped lines; trailing blank lines are dropped.
  const out = await tmux("capture-pane", "-p", "-J", "-t", `=${session}:`, "-S", `-${lines}`);
  return out.replace(/\s+$/, "");
}

const text = (t: string) => ({ content: [{ type: "text" as const, text: t }] });
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function terminalServer(taskId: string) {
  return createSdkMcpServer({
    name: TERMINAL_SERVER,
    version: "1.0.0",
    tools: [
      tool(
        "list",
        "List this task's terminals (the user's terminal tabs, each a shell in the task folder): name, the program running in it, and its working directory.",
        {},
        async () => {
          const task = db.getTask(taskId);
          if (!task) throw new Error("Task not found");
          const rows: string[] = [];
          for (const s of await taskSessions(task)) {
            const info = await tmux("display-message", "-p", "-t", `=${s}:`, "#{pane_current_command}\t#{pane_current_path}").catch(() => "");
            const [cmd, path] = info.split("\t");
            rows.push(`${terminalName(task, s)}: ${cmd ? `running ${cmd}` : "not started"}${path ? ` in ${path}` : ""}`);
          }
          return text(rows.join("\n") || "No terminals.");
        },
        { annotations: { readOnlyHint: true } },
      ),
      tool(
        "read",
        "Read what's on screen in one of this task's terminals, plus scrollback: e.g. a dev server's logs or the output of a command the user ran.",
        {
          terminal: z.string().optional().describe('Terminal name from the list tool, e.g. "Terminal 2". Defaults to "Terminal".'),
          lines: z.number().int().min(10).max(2000).optional().describe("How many lines of scrollback to include (default 200)."),
        },
        async ({ terminal, lines }) => {
          const { session } = await resolve(taskId, terminal);
          return text((await capture(session, lines ?? 200)) || "(the terminal is empty)");
        },
        { annotations: { readOnlyHint: true } },
      ),
      tool(
        "run",
        "Type a command into one of this task's terminals and press Enter, as the user would. The user sees it in their terminal tab. Use it for long-running things the user wants to watch (dev servers, watchers); prefer your own Bash tool for ordinary commands. Check with the list tool that the terminal is at a shell prompt, not inside another program. Returns the screen shortly after.",
        {
          command: z.string().min(1).describe("The command line to run."),
          terminal: z.string().optional().describe('Terminal name, default "Terminal".'),
          waitSeconds: z.number().min(0).max(30).optional().describe("How long to wait before reading the screen (default 2)."),
        },
        async ({ command, terminal, waitSeconds }) => {
          const { session } = await resolve(taskId, terminal);
          await tmux("send-keys", "-t", `=${session}:`, "-l", "--", command);
          await tmux("send-keys", "-t", `=${session}:`, "Enter");
          onRan(taskId, session, command);
          await wait((waitSeconds ?? 2) * 1000);
          return text(await capture(session, 80));
        },
      ),
      tool(
        "interrupt",
        "Press Ctrl-C in one of this task's terminals, e.g. to stop a dev server before restarting it.",
        { terminal: z.string().optional().describe('Terminal name, default "Terminal".') },
        async ({ terminal }) => {
          const { session } = await resolve(taskId, terminal);
          await tmux("send-keys", "-t", `=${session}:`, "C-c");
          await wait(500);
          return text(await capture(session, 40));
        },
      ),
    ],
  });
}
