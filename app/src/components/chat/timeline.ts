// Turns a chat's stored entries into what the chat shows: messages, text,
// tool cards (each with its result and any approval), notices.

import type { ApprovalRequest, Attachment, ChatEntry } from "@/types";
import { patchOf, type Hunk } from "@/lib/diff";

export interface ToolResult {
  text: string;
  isError: boolean;
  /** How many images it held (a screenshot read). Fetched by the entry's `seq` once the step is open. */
  images: number;
  seq: number;
}

export type Item =
  | { kind: "user"; key: string; text: string; attachments: Attachment[] }
  | { kind: "text"; key: string; text: string }
  | { kind: "thinking"; key: string; text: string }
  | {
      kind: "tool";
      key: string;
      toolUseId: string;
      name: string;
      input: Record<string, unknown>;
      result?: ToolResult;
      /** Where an edit landed in the file, with lines around it (Edit, MultiEdit, Write, once run). */
      patch?: Hunk[];
      /** The approval asked for this tool use, and how it was answered. */
      approval?: { request: ApprovalRequest; decision?: string; message?: string | null; answers?: Record<string, string> | null };
      /** Tools a subagent used working under this tool (Agent/Task). */
      steps: number;
      /** A subagent run under this tool (Agent/Task): its steps, state and report. */
      agent?: AgentRun;
    }
  | { kind: "declined"; key: string; text: string }
  /** Output of a built-in command such as /context or /usage. */
  | { kind: "output"; key: string; text: string }
  | { kind: "notice"; key: string; text: string; tone: "info" | "error" }
  | { kind: "turn"; key: string; durationMs: number; error?: string; stopped?: boolean; at: string };

export type ToolItem = Extract<Item, { kind: "tool" }>;

/** A subagent's run, as its Agent card shows it. */
export interface AgentRun {
  /** Started in the background: the Agent tool returned at once, the work goes on. */
  background: boolean;
  /** "running" until the SDK says it ended (or, for one in the foreground, its result arrives). */
  status: "running" | "completed" | "failed" | "stopped";
  /** What it's doing (tool cards, nested subagents too) and what it says along the way. */
  steps: (ToolItem | { kind: "text"; key: string; text: string })[];
  /** A one-line "now doing" from the SDK's progress events, if any. */
  current?: string;
  /** Its final report (its last message, else the SDK's summary). */
  report?: string;
  /** Tool uses so far, as the SDK counts them (else the ones seen). */
  toolUses: number;
  durationMs?: number;
  /** When it started (ms since 1970, from its task_started), for how long it's been working. */
  startedAt?: number;
  /** The SDK reported on this run (task events): its status is known, not guessed. */
  tracked?: boolean;
  /** The SDK's id for the run (from task_started), to stop it. */
  taskId?: string;
}

type ContentBlock =
  | { type: "text"; text: string }
  | { type: "thinking"; thinking: string }
  | { type: "tool_use"; id: string; name: string; input: Record<string, unknown> }
  | { type: "tool_result"; tool_use_id: string; content?: unknown; is_error?: boolean }
  | { type: string };

interface SdkMessage {
  type: string;
  subtype?: string;
  /** Subagent run events (task_started / task_progress / task_notification). */
  tool_use_id?: string;
  task_id?: string;
  is_backgrounded?: boolean;
  /** task_started: "local_agent" (a subagent), "local_bash" (a shell command), a Monitor's… */
  task_type?: string;
  status?: string;
  summary?: string;
  last_tool_name?: string;
  usage?: { tool_uses?: number; duration_ms?: number };
  parent_tool_use_id?: string | null;
  message?: { content?: string | ContentBlock[] };
  is_error?: boolean;
  duration_ms?: number;
  errors?: string[];
  result?: string;
  content?: string;
  /** Added by the daemon to the result of a turn the user stopped. */
  ao_interrupted?: boolean;
  /** The tool's own account of its result (for an edit: its patch). */
  tool_use_result?: unknown;
}

const AGENT_TOOLS = new Set(["Agent", "Task"]);

/** The tool's subagent run, made on first use. */
function agentOf(tool: ToolItem): AgentRun {
  tool.agent ??= { background: false, status: "running", steps: [], toolUses: 0 };
  return tool.agent;
}

/** Every tool use in the timeline, subagents' included (to tell which approvals have a card). */
export function allToolIds(items: Item[]): Set<string> {
  const ids = new Set<string>();
  const walk = (list: readonly (Item | AgentRun["steps"][number])[]) => {
    for (const i of list) {
      if (i.kind !== "tool") continue;
      ids.add(i.toolUseId);
      if (i.agent) walk(i.agent.steps);
    }
  };
  walk(items);
  return ids;
}

export function buildTimeline(entries: ChatEntry[]): Item[] {
  const items: Item[] = [];
  const tools = new Map<string, Extract<Item, { kind: "tool" }>>();
  const approvals = new Map<string, Extract<Item, { kind: "tool" }>>();

  for (const e of entries) {
    const key = String(e.seq);
    if (e.kind === "user") {
      const d = e.data as { text: string; attachments?: Attachment[] };
      items.push({ kind: "user", key, text: d.text, attachments: d.attachments ?? [] });
    } else if (e.kind === "notice" || e.kind === "error") {
      items.push({ kind: "notice", key, text: (e.data as { message: string }).message, tone: e.kind === "error" ? "error" : "info" });
    } else if (e.kind === "approval") {
      const request = e.data as ApprovalRequest;
      let tool = tools.get(request.toolUseId);
      if (!tool) {
        tool = { kind: "tool", key, toolUseId: request.toolUseId, name: request.toolName, input: request.input, steps: 0 };
        tools.set(request.toolUseId, tool);
        items.push(tool);
      }
      tool.approval = { request };
      approvals.set(request.requestId, tool);
    } else if (e.kind === "approval_result") {
      const r = e.data as { requestId: string; decision: string; message: string | null; answers?: Record<string, string> | null };
      const tool = approvals.get(r.requestId);
      if (tool?.approval) tool.approval = { ...tool.approval, decision: r.decision, message: r.message, answers: r.answers };
      if (r.decision === "deny" && r.message) items.push({ kind: "declined", key, text: r.message });
    } else if (e.kind === "sdk") {
      const m = e.data as SdkMessage;
      // A subagent's own messages: into its Agent card (a subagent's subagent nests in turn).
      if (m.parent_tool_use_id) {
        const parent = tools.get(m.parent_tool_use_id);
        if (!parent) continue;
        const run = agentOf(parent);
        const content = Array.isArray(m.message?.content) ? m.message.content : [];
        if (m.type === "assistant") {
          content.forEach((b, i) => {
            const k = `${key}.${i}`;
            if (b.type === "text" && "text" in b && b.text.trim()) {
              run.steps.push({ kind: "text", key: k, text: b.text });
              run.report = b.text;
            } else if (b.type === "tool_use" && "id" in b && !tools.has(b.id)) {
              const tool: ToolItem = { kind: "tool", key: k, toolUseId: b.id, name: b.name, input: b.input, steps: 0 };
              tools.set(b.id, tool);
              run.steps.push(tool);
              run.report = undefined; // still working: its last words aren't the report yet
              parent.steps = Math.max(parent.steps, run.steps.filter((x) => x.kind === "tool").length);
            }
          });
        } else if (m.type === "user") {
          for (const b of content) {
            if (b.type !== "tool_result" || !("tool_use_id" in b)) continue;
            const tool = tools.get(b.tool_use_id);
            if (!tool) continue;
            tool.result = { text: resultText(b.content), isError: !!b.is_error, images: imageCount(b.content), seq: e.seq };
            tool.patch = patchOf(m.tool_use_result);
          }
        }
        continue;
      }
      // The SDK's own account of a subagent run: started, progress, finished.
      if (m.type === "system" && (m.subtype === "task_started" || m.subtype === "task_progress" || m.subtype === "task_notification")) {
        const parent = m.tool_use_id ? tools.get(m.tool_use_id) : undefined;
        if (!parent) continue;
        // Background shell commands and Monitors report through the same events, but they aren't
        // subagents (no steps, no report): they stay plain tool cards. The chat's waiting line
        // and the Agents tab's "Background commands" list the ones still running.
        const agentTask = !m.task_type || m.task_type === "local_agent" || m.task_type === "local_workflow";
        if (!parent.agent && (!AGENT_TOOLS.has(parent.name) || !agentTask)) continue;
        const run = agentOf(parent);
        run.tracked = true;
        if (m.task_id) run.taskId = m.task_id;
        if (m.subtype === "task_started") {
          if (m.is_backgrounded !== undefined) run.background = m.is_backgrounded;
          const at = Date.parse(e.at);
          if (!Number.isNaN(at)) run.startedAt ??= at;
        } else if (m.subtype === "task_progress") {
          run.current = m.summary || m.last_tool_name || run.current;
          if (m.usage?.tool_uses !== undefined) run.toolUses = m.usage.tool_uses;
        } else {
          run.status = m.status === "failed" ? "failed" : m.status === "stopped" ? "stopped" : "completed";
          // A finished run's summary stands in for a report it didn't write; a stopped one has none.
          if (run.status === "completed") run.report ??= m.summary;
          else if (run.steps[run.steps.length - 1]?.kind !== "text") run.report = undefined;
          run.current = undefined;
          if (m.usage?.tool_uses !== undefined) run.toolUses = m.usage.tool_uses;
          if (m.usage?.duration_ms !== undefined) run.durationMs = m.usage.duration_ms;
        }
        parent.steps = Math.max(parent.steps, run.toolUses);
        continue;
      }
      const content = Array.isArray(m.message?.content) ? m.message.content : [];
      if (m.type === "assistant") {
        content.forEach((b, i) => {
          const k = `${key}.${i}`;
          if (b.type === "text" && "text" in b && b.text.trim()) items.push({ kind: "text", key: k, text: b.text });
          else if (b.type === "thinking" && "thinking" in b && b.thinking.trim()) items.push({ kind: "thinking", key: k, text: b.thinking });
          else if (b.type === "tool_use" && "id" in b) {
            if (tools.has(b.id)) return;
            const tool: Extract<Item, { kind: "tool" }> = { kind: "tool", key: k, toolUseId: b.id, name: b.name, input: b.input, steps: 0 };
            tools.set(b.id, tool);
            items.push(tool);
          }
        });
      } else if (m.type === "user") {
        for (const b of content) {
          if (b.type !== "tool_result" || !("tool_use_id" in b)) continue;
          const tool = tools.get(b.tool_use_id);
          if (!tool) continue;
          tool.result = { text: resultText(b.content), isError: !!b.is_error, images: imageCount(b.content), seq: e.seq };
          tool.patch = patchOf(m.tool_use_result);
          // An Agent tool: started in the background it returns at once; otherwise its result is the report.
          if (tool.agent || AGENT_TOOLS.has(tool.name)) {
            const run = agentOf(tool);
            if (/^Async agent launched/i.test(tool.result.text)) run.background = true;
            else if (!run.background && run.status === "running") {
              run.status = tool.result.isError ? "failed" : "completed";
              run.report ??= tool.result.text;
            }
          }
        }
      } else if (m.type === "result") {
        // A turn the user stopped ends in an error result: not a failure worth showing.
        const prev = items[items.length - 1];
        const stopped = m.ao_interrupted || (prev?.kind === "notice" && prev.text === "Stopped.");
        const error = m.is_error && !stopped ? (m.errors?.join("\n") || m.result || `Ended with "${m.subtype}"`) : undefined;
        items.push({ kind: "turn", key, durationMs: m.duration_ms ?? 0, error, stopped: !!stopped, at: e.at });
      } else if (m.type === "system" && m.subtype === "local_command_output") {
        items.push({ kind: "output", key, text: m.content ?? "" });
      } else if (m.type === "system" && m.subtype === "compact_boundary") {
        items.push({ kind: "notice", key, text: "Conversation compacted to free up context.", tone: "info" });
      }
    }
  }
  // Runs the SDK didn't report on (chats from before it was stored): a background
  // subagent whose last word is a message, not a tool, has finished with its report.
  for (const tool of tools.values()) {
    const run = tool.agent;
    if (run && run.background && !run.tracked && run.status === "running" && run.steps[run.steps.length - 1]?.kind === "text") run.status = "completed";
    if (run) run.toolUses = Math.max(run.toolUses, run.steps.filter((x) => x.kind === "tool").length);
  }
  return items;
}

function resultText(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((c) => (c && typeof c === "object" && "text" in c ? String((c as { text: unknown }).text) : ""))
      .filter(Boolean)
      .join("\n");
  }
  return "";
}

const imageCount = (content: unknown): number => (Array.isArray(content) ? content.filter((c) => c?.type === "image").length : 0);

/** A tool's input in a few words: the command, file, pattern or URL. */
export function toolSummary(name: string, input: Record<string, unknown>, root: string): string {
  const s = (k: string) => (typeof input[k] === "string" ? (input[k] as string) : "");
  const path = (p: string) => (p.startsWith(root + "/") ? p.slice(root.length + 1) : p);
  switch (name) {
    case "Bash":
      return s("command");
    case "Read":
    case "Write":
    case "Edit":
    case "MultiEdit":
    case "NotebookEdit":
      return path(s("file_path") || s("notebook_path"));
    case "Glob":
    case "Grep":
      return s("pattern") + (s("path") ? ` in ${path(s("path"))}` : "");
    case "WebFetch":
      return s("url");
    case "WebSearch":
      return s("query");
    case "Agent":
    case "Task":
      return s("description");
    case "TodoWrite":
    case "ExitPlanMode":
    case "AskUserQuestion":
      return "";
    default: {
      const first = Object.values(input).find((v) => typeof v === "string") as string | undefined;
      return first ?? "";
    }
  }
}

/** "mcp__server__tool" → "server: tool"; others as they are. */
export function toolLabel(name: string): string {
  // Our own terminal tools read as plain actions.
  const terminal = /^mcp__terminals__(\w+)$/.exec(name)?.[1];
  if (name === "ExitPlanMode") return "Plan";
  if (terminal) return { list: "List terminals", read: "Read terminal", run: "Run in terminal", interrupt: "Ctrl-C in terminal" }[terminal] ?? name;
  const m = /^mcp__(.+?)__(.+)$/.exec(name);
  return m ? `${m[1]}: ${m[2]}` : name;
}
