// Turns a chat's stored entries into what the chat shows: messages, text,
// tool cards (each with its result and any approval), notices.

import type { ApprovalRequest, Attachment, ChatEntry } from "@/types";

export interface ToolResult {
  text: string;
  isError: boolean;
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
      /** The approval asked for this tool use, and how it was answered. */
      approval?: { request: ApprovalRequest; decision?: string; message?: string | null; answers?: Record<string, string> | null };
      /** Messages from a subagent working under this tool (Agent/Task). */
      steps: number;
    }
  | { kind: "declined"; key: string; text: string }
  /** Output of a built-in command such as /context or /usage. */
  | { kind: "output"; key: string; text: string }
  | { kind: "notice"; key: string; text: string; tone: "info" | "error" }
  | { kind: "turn"; key: string; durationMs: number; error?: string };

type ContentBlock =
  | { type: "text"; text: string }
  | { type: "thinking"; thinking: string }
  | { type: "tool_use"; id: string; name: string; input: Record<string, unknown> }
  | { type: "tool_result"; tool_use_id: string; content?: unknown; is_error?: boolean }
  | { type: string };

interface SdkMessage {
  type: string;
  subtype?: string;
  parent_tool_use_id?: string | null;
  message?: { content?: string | ContentBlock[] };
  is_error?: boolean;
  duration_ms?: number;
  errors?: string[];
  result?: string;
  content?: string;
  /** Added by the daemon to the result of a turn the user stopped. */
  ao_interrupted?: boolean;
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
      if (m.parent_tool_use_id) {
        const parent = tools.get(m.parent_tool_use_id);
        if (parent && m.type === "assistant") parent.steps++;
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
          if (tool) tool.result = { text: resultText(b.content), isError: !!b.is_error };
        }
      } else if (m.type === "result") {
        // A turn the user stopped ends in an error result: not a failure worth showing.
        const prev = items[items.length - 1];
        const stopped = m.ao_interrupted || (prev?.kind === "notice" && prev.text === "Stopped.");
        const error = m.is_error && !stopped ? (m.errors?.join("\n") || m.result || `Ended with "${m.subtype}"`) : undefined;
        items.push({ kind: "turn", key, durationMs: m.duration_ms ?? 0, error });
      } else if (m.type === "system" && m.subtype === "local_command_output") {
        items.push({ kind: "output", key, text: m.content ?? "" });
      } else if (m.type === "system" && m.subtype === "compact_boundary") {
        items.push({ kind: "notice", key, text: "Conversation compacted to free up context.", tone: "info" });
      }
    }
  }
  return items;
}

function resultText(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((c) => (c && typeof c === "object" && "text" in c ? String((c as { text: unknown }).text) : c?.type === "image" ? "[image]" : ""))
      .join("\n");
  }
  return "";
}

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
